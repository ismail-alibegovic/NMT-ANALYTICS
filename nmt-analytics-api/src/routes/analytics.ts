import { requireMinimumRole } from '../middleware/requireRole';
import { Router, Request, Response, NextFunction } from 'express';
import { authenticateToken } from '../middleware/authenticateToken';
import { requireOrgContext } from '../middleware/requireOrgContext';
import { requireModule } from '../middleware/requireModule';
// We use a custom composed check or rely on getTenantScope after auth
// But existing requireOrgContext is strict. For now we use authenticateToken and let getTenantScope handle the rest if we want flexibility,
// OR we keep requireOrgContext and accept it enforces org_id.
// The user requirement says "if super_admin => no org filter". Existing requireOrgContext breaks this if super_admin has no org.
// To satisfy the requirement "Add a helper... if super_admin => no org filter", we should probably relaxed the middleware or just use authenticateToken + helper.
// I will use authenticateToken and then manual scope check to fully support the requirement.
import { getTenantScope } from '../analytics/scope';
import { AnalyticsQuerySchema, sendAnalyticsResponse } from '../analytics/utils';
import { supabaseAdmin } from '../lib/supabase';
import { apiError } from '../lib/errors';
import { z } from 'zod';
import { buildCurrencyBreakdown, normalizeCurrency, scalarForCurrencyBreakdown, toMoneyCents, fromMoneyCents } from '../lib/currency';

const router = Router();

import { schema } from '../analytics/schema';

type DashboardStats = {
  revenue: number | null;
  bookings_count: number;
  average_booking_value: number | null;
  revenue_by_month: { month: string; amount: number | null; currency?: string | null }[];
  bookings_by_month: { month: string; count: number }[];
  top_packages: { name: string; revenue: number | null; bookings: number; currency?: string | null }[];
  currency: string | null;
  availableCurrencies: string[];
  multiCurrency: boolean;
  currencyBreakdown: Array<{ currency: string; revenue: number; bookings: number }>;
};

function normalizeDashboardDateRange(from: unknown, to: unknown) {
  let dateTo = to ? new Date(String(to)) : new Date();
  let dateFrom = from ? new Date(String(from)) : new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

  if (isNaN(dateFrom.getTime())) dateFrom = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  if (isNaN(dateTo.getTime())) dateTo = new Date();

  dateFrom.setUTCHours(0, 0, 0, 0);
  dateTo.setUTCHours(23, 59, 59, 999);

  return { dateFrom, dateTo };
}

async function calculateDashboardStats(orgId: string, dateFrom: Date, dateTo: Date, requestedCurrency?: string): Promise<DashboardStats> {
  const { data: reservations, error } = await supabaseAdmin
    .from('reservations')
    .select(`
      id,
      total_amount,
      paid_amount,
      currency,
      status,
      reservation_at,
      departures (
        id,
        packages (id, name, destination)
      )
    `)
    .eq('org_id', orgId)
    .gte('reservation_at', dateFrom.toISOString())
    .lte('reservation_at', dateTo.toISOString());

  if (error) throw error;

  const selectedCurrency = requestedCurrency ? normalizeCurrency(requestedCurrency) : undefined;
  const rows = (reservations || []) as any[];
  const validRowsAll = rows.filter((r) => r.status !== 'cancelled');
  const validRows = selectedCurrency
    ? validRowsAll.filter((r) => normalizeCurrency(r.currency) === selectedCurrency)
    : validRowsAll;
  const confirmedRevenueRows = validRows.filter((r) => ['confirmed', 'completed'].includes(r.status));
  const allCurrencies = new Set(validRowsAll.map((r) => normalizeCurrency(r.currency)).filter(Boolean));
  const activeCurrency = selectedCurrency || (allCurrencies.size === 1 ? Array.from(allCurrencies)[0] : null);
  const mixedCurrency = !selectedCurrency && allCurrencies.size > 1;

  const revenueCents = confirmedRevenueRows.reduce((sum, r) => sum + toMoneyCents(r.total_amount), 0);
  const revenue = fromMoneyCents(revenueCents);
  const bookingsCount = validRowsAll.length;
  const moneyBookingCount = selectedCurrency ? validRows.length : bookingsCount;

  const currencyBreakdownMap = new Map<string, { currency: string; revenueCents: number; bookings: number }>();
  for (const reservation of validRowsAll) {
    const currency = normalizeCurrency(reservation.currency);
    const current = currencyBreakdownMap.get(currency) || { currency, revenueCents: 0, bookings: 0 };
    current.bookings += 1;
    if (['confirmed', 'completed'].includes(reservation.status)) {
      current.revenueCents += toMoneyCents(reservation.total_amount);
    }
    currencyBreakdownMap.set(currency, current);
  }

  const revenueByMonthMap = new Map<string, { cents: number; currencies: Set<string> }>();
  const bookingsByMonthMap = new Map<string, number>();
  const topPackageMap = new Map<string, { name: string; cents: number; bookings: number; currencies: Set<string> }>();

  for (const reservation of confirmedRevenueRows) {
    const month = new Date(reservation.reservation_at).toISOString().slice(0, 7);
    const currency = normalizeCurrency(reservation.currency);
    const existing = revenueByMonthMap.get(month) || { cents: 0, currencies: new Set<string>() };
    existing.cents += toMoneyCents(reservation.total_amount);
    existing.currencies.add(currency);
    revenueByMonthMap.set(month, existing);
  }

  for (const reservation of validRowsAll) {
    const month = new Date(reservation.reservation_at).toISOString().slice(0, 7);
    bookingsByMonthMap.set(month, (bookingsByMonthMap.get(month) || 0) + 1);
  }

  for (const reservation of validRows) {
    const packageName = reservation.departures?.packages?.name || 'Unknown Package';
    const currency = normalizeCurrency(reservation.currency);
    const existing = topPackageMap.get(packageName) || { name: packageName, cents: 0, bookings: 0, currencies: new Set<string>() };
    existing.cents += toMoneyCents(reservation.total_amount);
    existing.bookings += 1;
    existing.currencies.add(currency);
    topPackageMap.set(packageName, existing);
  }

  return {
    revenue: mixedCurrency ? null : revenue,
    bookings_count: bookingsCount,
    average_booking_value: mixedCurrency ? null : (moneyBookingCount > 0 ? fromMoneyCents(Math.round(revenueCents / moneyBookingCount)) : 0),
    revenue_by_month: Array.from(revenueByMonthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, entry]) => ({ month, amount: entry.currencies.size > 1 ? null : fromMoneyCents(entry.cents), currency: entry.currencies.size === 1 ? Array.from(entry.currencies)[0] : null })),
    bookings_by_month: Array.from(bookingsByMonthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, count]) => ({ month, count })),
    top_packages: Array.from(topPackageMap.values())
      .sort((a, b) => mixedCurrency ? b.bookings - a.bookings : b.cents - a.cents)
      .slice(0, 5)
      .map((pkg) => ({ name: pkg.name, bookings: pkg.bookings, revenue: pkg.currencies.size > 1 ? null : fromMoneyCents(pkg.cents), currency: pkg.currencies.size === 1 ? Array.from(pkg.currencies)[0] : null })),
    currency: activeCurrency,
    availableCurrencies: Array.from(allCurrencies).sort(),
    multiCurrency: mixedCurrency,
    currencyBreakdown: Array.from(currencyBreakdownMap.values()).map((row) => ({ currency: row.currency, revenue: fromMoneyCents(row.revenueCents), bookings: row.bookings })).sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}

/**
 * GET /api/analytics/overview
 * Returns analytics overview using standardized foundation and schema mapping.
 */
router.get('/analytics/overview', authenticateToken, requireOrgContext, requireModule('analytics'), async (req, res: Response, next) => {
  try {
    const { from, to, granularity } = req.query;
    const selectedCurrency = typeof req.query.currency === 'string' ? normalizeCurrency(req.query.currency) : null;

    const dateFrom = from
      ? new Date(from as string)
      : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const dateTo = to ? new Date(to as string) : new Date();

    if (isNaN(dateFrom.getTime()) || isNaN(dateTo.getTime())) {
      return apiError(res, 400, "INVALID_DATE_RANGE", "Invalid date range");
    }

    // normalize granularity for PostgreSQL
    const pgGranularity =
      granularity === "daily" || granularity === "day"
        ? "day"
        : granularity === "weekly" || granularity === "week"
          ? "week"
          : granularity === "monthly" || granularity === "month"
            ? "month"
            : "day";

    // orgId is now set by authenticateToken + requireOrgContext middleware
    const orgId = req.orgId!;

    const currentFrom = dateFrom;
    const currentTo = dateTo;
    const format = (d: Date) => d.toISOString();
    currentTo.setUTCHours(23, 59, 59, 999);
    currentFrom.setUTCHours(0, 0, 0, 0);

    // 1. Revenue Query (payments)
    const { data: revenueData, error: revError } = await supabaseAdmin
      .from(schema.revenue.table)
      .select('amount, currency')
      .eq(schema.revenue.orgId, orgId)
      .in(schema.revenue.status, schema.revenue.filters.paid)
      .gte(schema.revenue.createdAt, format(currentFrom))
      .lte(schema.revenue.createdAt, format(currentTo));

    if (revError) throw revError;

    // 2. Bookings Query (Valid)
    const { data: bookData, error: bookError } = await supabaseAdmin
      .from(schema.bookings.table)
      .select(schema.bookings.status)
      .eq(schema.bookings.orgId, orgId)
      .in(schema.bookings.status, schema.bookings.filters.valid)
      .gte(schema.bookings.date, format(currentFrom))
      .lte(schema.bookings.date, format(currentTo));

    if (bookError) throw bookError;

    // 3. Customers Query
    const { count: customersCount, error: custError } = await supabaseAdmin
      .from(schema.customers.table)
      .select(schema.customers.id, { count: 'exact', head: true })
      .eq(schema.customers.orgId, orgId);

    if (custError) throw custError;

    // 4. All Bookings for Cancellation Rate Calculation
    const { data: allBookingsData, error: allBookError } = await supabaseAdmin
      .from(schema.bookings.table)
      .select(schema.bookings.status)
      .eq(schema.bookings.orgId, orgId)
      .gte(schema.bookings.date, format(currentFrom))
      .lte(schema.bookings.date, format(currentTo));

    if (allBookError) throw allBookError;

    const revenueRows = selectedCurrency
      ? (revenueData || []).filter((row: any) => normalizeCurrency(row.currency) === selectedCurrency)
      : (revenueData || []);
    const revenueBreakdown = buildCurrencyBreakdown((revenueRows || []) as Record<string, unknown>[], { totalRevenue: schema.revenue.amount as any });
    const totalRevenue = scalarForCurrencyBreakdown(revenueBreakdown, 'totalRevenue', selectedCurrency);
    const totalBookings = bookData?.length || 0;
    const totalCustomers = customersCount || 0;

    const allBookings = allBookingsData || [];
    const cancelledCount = allBookings.filter((b: any) => b.status === 'cancelled').length;
    const validCount = allBookings.filter((b: any) => schema.bookings.filters.valid.includes(b.status)).length;
    const cancellationRate = (validCount + cancelledCount) > 0
      ? Number(((cancelledCount / (validCount + cancelledCount)) * 100).toFixed(2))
      : 0;

    return res.json({
      totalRevenue,
      totalBookings: Number(totalBookings),
      totalCustomers: Number(totalCustomers),
      cancellationRate: Number(cancellationRate),
      currency: selectedCurrency || (revenueBreakdown.multiCurrency ? null : revenueBreakdown.availableCurrencies[0] || null),
      availableCurrencies: revenueBreakdown.availableCurrencies,
      multiCurrency: revenueBreakdown.multiCurrency,
      currencyBreakdown: revenueBreakdown.currencyBreakdown,
    });

  } catch (error) {
    console.error('ANALYTICS ERROR (Overview):', error);
    const statusCode = (error as any).status === 403 ? 403 : 500;
    return apiError(res, statusCode, statusCode === 403 ? 'FORBIDDEN' : 'INTERNAL_ERROR', statusCode === 403 ? 'Forbidden' : 'Internal server error', error instanceof Error ? error.message : String(error));
  }
});

/**
 * GET /api/analytics/trends
 * Returns time series data using standardized foundation.
 */
router.get('/analytics/trends', authenticateToken, requireOrgContext, requireModule('analytics'), async (req, res: Response, next) => {
  try {
    const validationResult = AnalyticsQuerySchema.safeParse(req.query);

    if (!validationResult.success) {
      return apiError(res, 400, "VALIDATION_ERROR", "Validation error", validationResult.error.issues);
    }

    const { from, to, granularity } = validationResult.data;
    const selectedCurrency = typeof req.query.currency === 'string' ? normalizeCurrency(req.query.currency) : null;
    // orgId is now set by authenticateToken + requireOrgContext middleware
    const orgId = req.orgId!;

    const endDate = to ? new Date(`${to}T23:59:59Z`) : new Date();
    const startDate = from ? new Date(`${from}T00:00:00Z`) : new Date(endDate.getTime() - 30 * 24 * 60 * 60 * 1000);

    // Generate Dates
    const dateSeries: string[] = [];
    const currentDate = new Date(startDate);

    // Safety break for infinite loops with max iterations
    let loops = 0;
    while (currentDate <= endDate && loops < 1000) {
      if (granularity === 'week') {
        const dayOfWeek = currentDate.getDay();
        const monday = new Date(currentDate);
        monday.setDate(currentDate.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
        const mondayStr = monday.toISOString().split('T')[0];
        if (dateSeries.length === 0 || dateSeries[dateSeries.length - 1] !== mondayStr) {
          dateSeries.push(mondayStr);
        }
        currentDate.setDate(currentDate.getDate() + 7);
      } else if (granularity === 'month') {
        const monthStr = currentDate.toISOString().slice(0, 7) + '-01';
        if (dateSeries.length === 0 || dateSeries[dateSeries.length - 1] !== monthStr) {
          dateSeries.push(monthStr);
        }
        currentDate.setMonth(currentDate.getMonth() + 1);
      } else {
        dateSeries.push(currentDate.toISOString().split('T')[0]);
        currentDate.setDate(currentDate.getDate() + 1);
      }
      loops++;
    }

    // Revenue Query (Standardized to transactions)
    const { data: revData, error: revErr } = await supabaseAdmin
      .from(schema.revenue.table)
      .select(`${schema.revenue.amount}, ${schema.revenue.createdAt}, currency`)
      .eq(schema.revenue.orgId, orgId)
      .in(schema.revenue.status, schema.revenue.filters.paid)
      .gte(schema.revenue.createdAt, startDate.toISOString())
      .lte(schema.revenue.createdAt, endDate.toISOString());

    if (revErr) throw revErr;

    // Bookings Query (Standardized to reservation_at)
    const { data: bookData, error: bookErr } = await supabaseAdmin
      .from(schema.bookings.table)
      .select(`${schema.bookings.status}, ${schema.bookings.date}`)
      .eq(schema.bookings.orgId, orgId)
      .gte(schema.bookings.date, startDate.toISOString())
      .lte(schema.bookings.date, endDate.toISOString());

    if (bookErr) throw bookErr;

    // Helper to group by granularity
    const getGroupKey = (dateStr: string) => {
      const d = new Date(dateStr);
      if (granularity === 'week') {
        const day = d.getDay();
        const diff = d.getDate() - day + (day === 0 ? -6 : 1); // adjust when day is sunday
        const monday = new Date(d.setDate(diff));
        return monday.toISOString().split('T')[0];
      } else if (granularity === 'month') {
        return d.toISOString().slice(0, 7) + '-01';
      }
      return d.toISOString().split('T')[0];
    };

    const revenueMap = new Map<string, Map<string, number>>();
    const revenueCurrencies = new Set<string>();
    (revData || []).forEach((t: any) => {
      const rowCurrency = normalizeCurrency(t.currency);
      if (selectedCurrency && rowCurrency !== selectedCurrency) return;
      const key = getGroupKey(t[schema.revenue.createdAt]);
      revenueCurrencies.add(rowCurrency);
      const byCurrency = revenueMap.get(key) || new Map<string, number>();
      byCurrency.set(rowCurrency, (byCurrency.get(rowCurrency) || 0) + toMoneyCents(t[schema.revenue.amount]));
      revenueMap.set(key, byCurrency);
    });

    const bookingsMap = new Map<string, number>();
    const cancellationsMap = new Map<string, number>();
    (bookData || []).forEach((r: any) => {
      const key = getGroupKey(r[schema.bookings.date]);
      bookingsMap.set(key, (bookingsMap.get(key) || 0) + 1);
      if (r[schema.bookings.status] === 'cancelled') {
        cancellationsMap.set(key, (cancellationsMap.get(key) || 0) + 1);
      }
    });

    const revenue = dateSeries.flatMap(date => {
      const currencies = selectedCurrency ? [selectedCurrency] : Array.from(revenueCurrencies).sort();
      return currencies.map((currency) => ({
        date,
        currency,
        value: fromMoneyCents(revenueMap.get(date)?.get(currency) || 0),
      }));
    });
    const bookings = dateSeries.map(date => ({ date, value: bookingsMap.get(date) || 0 }));
    const cancellations = dateSeries.map(date => ({ date, value: cancellationsMap.get(date) || 0 }));

    return sendAnalyticsResponse(
      res,
      {
        revenue,
        bookings,
        cancellations,
        currency: selectedCurrency || (revenueCurrencies.size === 1 ? Array.from(revenueCurrencies)[0] : null),
        availableCurrencies: Array.from(revenueCurrencies).sort(),
        multiCurrency: revenueCurrencies.size > 1,
      },
      validationResult.data,
      { orgId } as any,
    );

  } catch (error) {
    console.error('ANALYTICS ERROR (Trends):', error);
    const statusCode = (error as any).status === 403 ? 403 : 500;
    return apiError(res, statusCode, statusCode === 403 ? 'FORBIDDEN' : 'INTERNAL_ERROR', statusCode === 403 ? 'Forbidden' : 'Internal server error', error instanceof Error ? error.message : String(error));
  }
});

/**
 * GET /api/analytics/dashboard
 * Returns dashboard statistics calculated directly from application tables.
 */
router.get('/analytics/dashboard', authenticateToken, requireOrgContext, requireModule('analytics'), async (req: Request, res: Response) => {
  try {
    const { dateFrom, dateTo } = normalizeDashboardDateRange(req.query.from, req.query.to);
    const stats = await calculateDashboardStats(req.orgId!, dateFrom, dateTo, typeof req.query.currency === 'string' ? req.query.currency : undefined);
    return res.json(stats);
  } catch (error) {
    console.error('ANALYTICS ERROR (Dashboard):', error);
    return apiError(res, 500, 'QUERY_ERROR', 'Failed to fetch dashboard statistics', error instanceof Error ? error.message : String(error));
  }
});

/**
 * GET /api/dashboard
 * Main analytics dashboard endpoint
 */
router.get('/dashboard', authenticateToken, requireOrgContext, async (req: Request, res: Response) => {
  try {
    const { dateFrom, dateTo } = normalizeDashboardDateRange(req.query.from, req.query.to);
    const stats = await calculateDashboardStats(req.orgId!, dateFrom, dateTo, typeof req.query.currency === 'string' ? req.query.currency : undefined);
    return res.json(stats);
  } catch (error) {
    console.error('ANALYTICS ERROR (Dashboard):', error);
    return apiError(res, 500, 'QUERY_ERROR', 'Failed to fetch dashboard statistics', error instanceof Error ? error.message : String(error));
  }
});

// ============================================================================
// PHASE 2: ANALYTICS MVP
// ============================================================================

// Validation schema for Phase 2 endpoints
const phase2QuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)').optional(),
  currency: z.string().min(3).max(3).optional(),
});

// DTOs for Phase 2
export interface OverviewAnalyticsV2 {
  // Reservation metrics
  reservations_count: number;
  total_amount_sum: number | null;
  total_paid_sum: number | null;
  total_balance_sum: number | null;

  // Payment status breakdown
  unpaid_count: number;
  partially_paid_count: number;
  paid_count: number;

  // Calculated metrics
  avg_reservation_value: number | null;

  // Payment metrics
  payments_count: number;
  payments_sum: number | null;
  currency?: string | null;
  availableCurrencies?: string[];
  multiCurrency?: boolean;
  currencyBreakdown?: any[];

  // Date range
  date_from: string | null;
  date_to: string | null;
}

export interface PackageAnalyticsV2 {
  package_id: string;
  package_name: string;
  reservations_count: number;
  total_amount_sum: number;
  total_paid_sum: number;
  total_balance_sum: number;
  currency?: string | null;
}

/**
 * GET /api/analytics/overview-v2?from=YYYY-MM-DD&to=YYYY-MM-DD
 * 
 * Phase 2: Returns comprehensive analytics overview
 * 
 * Query params:
 * - from (optional): Start date (YYYY-MM-DD) - filters reservations.reservation_at
 * - to (optional): End date (YYYY-MM-DD) - filters reservations.reservation_at
 * 
 * Returns:
 * - Reservation counts and totals
 * - Payment status breakdown
 * - Average reservation value
 * - Payment metrics in date range
 */
router.get('/analytics/overview-v2', authenticateToken, requireOrgContext, requireMinimumRole('manager'), async (req: Request, res: Response) => {
  const orgId = req.orgId;
  const requestId = (req as any).requestId || 'unknown';

  try {
    console.log(`[GET /api/analytics/overview-v2] [Req:${requestId}] Query:`, req.query);

    // Validate query parameters
    const validationResult = phase2QuerySchema.safeParse(req.query);
    if (!validationResult.success) {
      return apiError(res, 400, "VALIDATION_ERROR", "Invalid query parameters", validationResult.error.issues);
    }

    const { from, to, currency } = validationResult.data;
    const selectedCurrency = currency ? normalizeCurrency(currency) : null;

    if (!orgId) {
      return apiError(res, 403, "ORG_REQUIRED", "Organization context required");
    }

    // Build reservation metrics query
    let reservationQuery = supabaseAdmin
      .from('reservations')
      .select('total_amount, paid_amount, balance_due, payment_status, currency, status')
      .eq('org_id', orgId);

    if (from) reservationQuery = reservationQuery.gte('reservation_at', from);
    if (to) reservationQuery = reservationQuery.lte('reservation_at', `${to}T23:59:59.999Z`);

    console.log(`[GET /api/analytics/overview-v2] [Req:${requestId}] Executing reservation metrics query`);
    const { data: allReservations, error: reservationError } = await reservationQuery;

    if (reservationError) {
      console.error(`[GET /api/analytics/overview-v2] [Req:${requestId}] Reservation error:`, reservationError);
      return apiError(res, 500, "QUERY_ERROR", "Failed to fetch reservation metrics", reservationError.message);
    }

    const nonCancelledReservations = (allReservations || []).filter((row: any) => row.status !== 'cancelled');
    const reservations = selectedCurrency
      ? nonCancelledReservations.filter(row => normalizeCurrency(row.currency) === selectedCurrency)
      : nonCancelledReservations;

    // Calculate reservation metrics
    const reservationBreakdown = buildCurrencyBreakdown(reservations || [], {
      total_amount_sum: 'total_amount',
      total_paid_sum: 'paid_amount',
      total_balance_sum: 'balance_due',
    });
    const metrics = {
      reservations_count: reservations?.length || 0,
      total_amount_sum: scalarForCurrencyBreakdown(reservationBreakdown, 'total_amount_sum', selectedCurrency),
      total_paid_sum: scalarForCurrencyBreakdown(reservationBreakdown, 'total_paid_sum', selectedCurrency),
      total_balance_sum: scalarForCurrencyBreakdown(reservationBreakdown, 'total_balance_sum', selectedCurrency),
      unpaid_count: reservations?.filter(r => r.payment_status === 'unpaid').length || 0,
      partially_paid_count: reservations?.filter(r => r.payment_status === 'partially_paid').length || 0,
      paid_count: reservations?.filter(r => r.payment_status === 'paid').length || 0,
    };

    // Build payment metrics query
    // Use payment_date if available, otherwise fall back to created_at
    let paymentQuery = supabaseAdmin
      .from('payments')
      .select('amount, currency, payment_date, created_at')
      .eq('org_id', orgId)
      .eq('status', 'succeeded');

    // Note: We need to filter by payment_date OR created_at in application code
    // since we can't do COALESCE in Supabase query builder
    const { data: payments, error: paymentError } = await paymentQuery;

    if (paymentError) {
      console.error(`[GET /api/analytics/overview-v2] [Req:${requestId}] Payment error:`, paymentError);
      return apiError(res, 500, "QUERY_ERROR", "Failed to fetch payment metrics");
    }

    // Filter payments by date range (using payment_date or created_at)
    const datePayments = payments?.filter(p => {
      const paymentDate = p.payment_date || p.created_at?.split('T')[0];
      if (!paymentDate) return false;
      if (from && paymentDate < from) return false;
      if (to && paymentDate > to) return false;
      return true;
    }) || [];

    const filteredPayments = selectedCurrency
      ? datePayments.filter(row => normalizeCurrency(row.currency) === selectedCurrency)
      : datePayments;
    const availableCurrencies = Array.from(new Set([
      ...nonCancelledReservations.map(row => normalizeCurrency(row.currency)),
      ...datePayments.map(row => normalizeCurrency(row.currency)),
    ])).sort();

    const paymentBreakdown = buildCurrencyBreakdown(filteredPayments, { payments_sum: 'amount' });
    const combinedCurrencyMap = new Map<string, any>();
    for (const rowBase of reservationBreakdown.currencyBreakdown) {
      const row = rowBase as any;
      combinedCurrencyMap.set(row.currency, {
        currency: row.currency,
        total_amount_sum: row.total_amount_sum || 0,
        total_paid_sum: row.total_paid_sum || 0,
        total_balance_sum: row.total_balance_sum || 0,
        payments_sum: 0,
      });
    }
    for (const rowBase of paymentBreakdown.currencyBreakdown) {
      const row = rowBase as any;
      const current: any = combinedCurrencyMap.get(row.currency) || {
        currency: row.currency,
        total_amount_sum: 0,
        total_paid_sum: 0,
        total_balance_sum: 0,
        payments_sum: 0,
      };
      current.payments_sum = row.payments_sum || 0;
      combinedCurrencyMap.set(row.currency, current);
    }
    const combinedCurrencyBreakdown = Array.from(combinedCurrencyMap.values())
      .sort((a, b) => a.currency.localeCompare(b.currency));
    const combinedCurrencies = combinedCurrencyBreakdown.map((row) => row.currency);
    const combinedBreakdown = {
      currencyBreakdown: combinedCurrencyBreakdown,
      availableCurrencies,
      multiCurrency: !selectedCurrency && combinedCurrencies.length > 1,
    };
    const totalAmountSum = scalarForCurrencyBreakdown(combinedBreakdown, 'total_amount_sum', selectedCurrency);
    const totalPaidSum = scalarForCurrencyBreakdown(combinedBreakdown, 'total_paid_sum', selectedCurrency);
    const totalBalanceSum = scalarForCurrencyBreakdown(combinedBreakdown, 'total_balance_sum', selectedCurrency);
    const paymentsSum = scalarForCurrencyBreakdown(combinedBreakdown, 'payments_sum', selectedCurrency);
    const paymentMetrics = {
      payments_count: filteredPayments.length,
      payments_sum: paymentsSum,
    };

    const response: OverviewAnalyticsV2 = {
      ...metrics,
      total_amount_sum: totalAmountSum,
      total_paid_sum: totalPaidSum,
      total_balance_sum: totalBalanceSum,
      avg_reservation_value: metrics.reservations_count > 0 && totalAmountSum !== null
        ? totalAmountSum / metrics.reservations_count
        : metrics.reservations_count === 0 ? 0 : null,
      ...paymentMetrics,
      currency: selectedCurrency || (combinedCurrencies.length === 1 ? combinedCurrencies[0] : null),
      availableCurrencies,
      multiCurrency: combinedBreakdown.multiCurrency,
      currencyBreakdown: combinedCurrencyBreakdown,
      date_from: from || null,
      date_to: to || null,
    };

    console.log(`[GET /api/analytics/overview-v2] [Req:${requestId}] Success:`, response);
    return res.status(200).json(response);

  } catch (error) {
    console.error(`[GET /api/analytics/overview-v2] [Req:${requestId}] Error:`, error);
    return apiError(res, 500, "INTERNAL_ERROR", "Failed to fetch analytics", error instanceof Error ? error.message : String(error));
  }
});

/**
 * GET /api/analytics/by-package?from=YYYY-MM-DD&to=YYYY-MM-DD
 * 
 * Phase 2: Returns analytics grouped by package
 * 
 * Query params:
 * - from (optional): Start date (YYYY-MM-DD) - filters reservations.reservation_at
 * - to (optional): End date (YYYY-MM-DD) - filters reservations.reservation_at
 * 
 * Returns array of:
 * - package_id
 * - package_name
 * - reservations_count
 * - total_amount_sum
 * - total_paid_sum
 * - total_balance_sum
 */
router.get('/analytics/by-package', authenticateToken, requireOrgContext, requireMinimumRole('manager'), async (req: Request, res: Response) => {
  const orgId = req.orgId;
  const requestId = (req as any).requestId || 'unknown';

  try {
    console.log(`[GET /api/analytics/by-package] [Req:${requestId}] Query:`, req.query);

    // Validate query parameters
    const validationResult = phase2QuerySchema.safeParse(req.query);
    if (!validationResult.success) {
      return apiError(res, 400, "VALIDATION_ERROR", "Invalid query parameters", validationResult.error.issues);
    }

    const { from, to, currency } = validationResult.data;
    const selectedCurrency = currency ? normalizeCurrency(currency) : null;

    if (!orgId) {
      return apiError(res, 403, "ORG_REQUIRED", "Organization context required");
    }

    // Build query - get reservations with package info
    let query = supabaseAdmin
      .from('reservations')
      .select(`
                total_amount,
                paid_amount,
                balance_due,
                currency,
                departures!inner (
                  package_id,
                  packages!inner ( id, name, currency )
                )
            `)
      .eq('org_id', orgId);

    if (from) query = query.gte('reservation_at', from);
    if (to) query = query.lte('reservation_at', `${to}T23:59:59.999Z`);
    if (selectedCurrency) query = query.eq('currency', selectedCurrency);

    console.log(`[GET /api/analytics/by-package] [Req:${requestId}] Executing query`);
    const { data: reservations, error } = await query;

    if (error) {
      console.error(`[GET /api/analytics/by-package] [Req:${requestId}] Error:`, error);
      return apiError(res, 500, "QUERY_ERROR", "Failed to fetch package analytics", error.message);
    }

    // Group by package and aggregate
    const packageMap = new Map<string, PackageAnalyticsV2>();

    reservations?.forEach((reservation: any) => {
      const departure = reservation.departures;
      if (!departure?.packages) return;
      const pkg = departure.packages;
      const packageId = pkg.id;
      const packageName = pkg.name || 'Unknown Package';
      const rowCurrency = normalizeCurrency(reservation.currency || pkg.currency);

      const groupKey = `${packageId}:${rowCurrency}`;
      if (!packageMap.has(groupKey)) {
        packageMap.set(groupKey, {
          package_id: packageId,
          package_name: packageName,
          reservations_count: 0,
          total_amount_sum: 0,
          total_paid_sum: 0,
          total_balance_sum: 0,
          currency: rowCurrency,
        });
      }

      const pkgData = packageMap.get(groupKey)!;
      pkgData.reservations_count++;
      pkgData.total_amount_sum = fromMoneyCents(toMoneyCents(pkgData.total_amount_sum) + toMoneyCents(reservation.total_amount));
      pkgData.total_paid_sum = fromMoneyCents(toMoneyCents(pkgData.total_paid_sum) + toMoneyCents(reservation.paid_amount));
      pkgData.total_balance_sum = fromMoneyCents(toMoneyCents(pkgData.total_balance_sum) + toMoneyCents(reservation.balance_due));
    });

    const rows = Array.from(packageMap.values());
    const currencies = Array.from(new Set(rows.map((row) => row.currency).filter(Boolean)));
    const response = rows
      .sort((a, b) => currencies.length === 1 || selectedCurrency ? b.total_amount_sum - a.total_amount_sum : b.reservations_count - a.reservations_count);

    console.log(`[GET /api/analytics/by-package] [Req:${requestId}] Success: ${response.length} packages`);
    return res.status(200).json({
      currency: selectedCurrency || (currencies.length === 1 ? currencies[0] : null),
      availableCurrencies: currencies.sort(),
      multiCurrency: currencies.length > 1,
      data: response,
    });

  } catch (error) {
    console.error(`[GET /api/analytics/by-package] [Req:${requestId}] Error:`, error);
    return apiError(res, 500, "INTERNAL_ERROR", "Failed to fetch package analytics", error instanceof Error ? error.message : String(error));
  }
});

/**
 * GET /api/analytics/revenue-series?from=YYYY-MM-DD&to=YYYY-MM-DD&bucket=daily|weekly
 * 
 * Returns revenue time series data
 */
router.get('/analytics/revenue-series', authenticateToken, requireOrgContext, requireMinimumRole('manager'), async (req: Request, res: Response) => {
  const orgId = req.orgId;
  const requestId = (req as any).requestId || 'unknown';

  try {
    console.log(`[GET /api/analytics/revenue-series] [Req:${requestId}] Query:`, req.query);

    // Validate query parameters
    const querySchema = z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)').optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)').optional(),
      bucket: z.enum(['daily', 'weekly']).optional().default('daily'),
      currency: z.string().min(3).max(3).optional(),
    });

    const validationResult = querySchema.safeParse(req.query);
    if (!validationResult.success) {
      return apiError(res, 400, "VALIDATION_ERROR", "Invalid query parameters", validationResult.error.issues);
    }

    const { from, to, bucket, currency } = validationResult.data;
    const selectedCurrency = currency ? normalizeCurrency(currency) : null;

    if (!orgId) {
      return apiError(res, 403, "ORG_REQUIRED", "Organization context required");
    }

    // Build reservation revenue query
    let reservationQuery = supabaseAdmin
      .from('reservations')
      .select('reservation_at, total_amount, currency')
      .eq('org_id', orgId);

    if (from) reservationQuery = reservationQuery.gte('reservation_at', from);
    if (to) reservationQuery = reservationQuery.lte('reservation_at', `${to}T23:59:59.999Z`);
    if (selectedCurrency) reservationQuery = reservationQuery.eq('currency', selectedCurrency);

    const { data: reservations, error: reservationError } = await reservationQuery;

    if (reservationError) {
      console.error(`[GET /api/analytics/revenue-series] [Req:${requestId}] Reservation error:`, reservationError);
      return apiError(res, 500, "QUERY_ERROR", "Failed to fetch reservation data", reservationError.message);
    }

    // Build payment revenue query
    let paymentQuery = supabaseAdmin
      .from('payments')
      .select('payment_date, created_at, amount, currency')
      .eq('org_id', orgId)
      .eq('status', 'succeeded');
    if (selectedCurrency) paymentQuery = paymentQuery.eq('currency', selectedCurrency);

    const { data: payments, error: paymentError } = await paymentQuery;

    if (paymentError) {
      console.error(`[GET /api/analytics/revenue-series] [Req:${requestId}] Payment error:`, paymentError);
      return apiError(res, 500, "QUERY_ERROR", "Failed to fetch payment metrics");
    }

    // Group reservations by date bucket
    const reservationMap = new Map<string, Map<string, number>>();
    reservations?.forEach((reservation: any) => {
      const date = new Date(reservation.reservation_at);
      let bucketKey: string;

      if (bucket === 'weekly') {
        const day = date.getDay();
        const diff = date.getDate() - day + (day === 0 ? -6 : 1);
        const monday = new Date(date.setDate(diff));
        bucketKey = monday.toISOString().split('T')[0];
      } else {
        bucketKey = reservation.reservation_at.split('T')[0];
      }

      if (from && bucketKey < from) return;
      if (to && bucketKey > to) return;

      const rowCurrency = normalizeCurrency(reservation.currency);
      const byCurrency = reservationMap.get(bucketKey) || new Map<string, number>();
      byCurrency.set(rowCurrency, (byCurrency.get(rowCurrency) || 0) + toMoneyCents(reservation.total_amount));
      reservationMap.set(bucketKey, byCurrency);
    });

    // Group payments by date bucket
    const paymentMap = new Map<string, Map<string, number>>();
    payments?.forEach((payment: any) => {
      const paymentDate = payment.payment_date || payment.created_at?.split('T')[0];
      if (!paymentDate) return;

      const date = new Date(paymentDate);
      let bucketKey: string;

      if (bucket === 'weekly') {
        const day = date.getDay();
        const diff = date.getDate() - day + (day === 0 ? -6 : 1);
        const monday = new Date(date.setDate(diff));
        bucketKey = monday.toISOString().split('T')[0];
      } else {
        bucketKey = paymentDate.split('T')[0];
      }

      if (from && bucketKey < from) return;
      if (to && bucketKey > to) return;

      const rowCurrency = normalizeCurrency(payment.currency);
      const byCurrency = paymentMap.get(bucketKey) || new Map<string, number>();
      byCurrency.set(rowCurrency, (byCurrency.get(rowCurrency) || 0) + toMoneyCents(payment.amount));
      paymentMap.set(bucketKey, byCurrency);
    });

    // Merge data and create time series
    const allDates = new Set([...reservationMap.keys(), ...paymentMap.keys()]);
    const allCurrencies = new Set<string>();
    reservationMap.forEach((map) => map.forEach((_value, key) => allCurrencies.add(key)));
    paymentMap.forEach((map) => map.forEach((_value, key) => allCurrencies.add(key)));
    const series = Array.from(allDates)
      .sort()
      .flatMap(date => {
        const currencies = selectedCurrency ? [selectedCurrency] : Array.from(allCurrencies).sort();
        return currencies.map((rowCurrency) => ({
          date,
          currency: rowCurrency,
          total_amount_sum: fromMoneyCents(reservationMap.get(date)?.get(rowCurrency) || 0),
          total_paid_sum: fromMoneyCents(paymentMap.get(date)?.get(rowCurrency) || 0),
        })).filter((row) => row.total_amount_sum !== 0 || row.total_paid_sum !== 0);
      });

    console.log(`[GET /api/analytics/revenue-series] [Req:${requestId}] Success: ${series.length} data points`);
    return res.status(200).json({
      currency: selectedCurrency || (allCurrencies.size === 1 ? Array.from(allCurrencies)[0] : null),
      availableCurrencies: Array.from(allCurrencies).sort(),
      multiCurrency: allCurrencies.size > 1,
      data: series,
    });

  } catch (error) {
    console.error(`[GET /api/analytics/revenue-series] [Req:${requestId}] Error:`, error);
    return apiError(res, 500, "INTERNAL_ERROR", "Failed to fetch revenue series", error instanceof Error ? error.message : String(error));
  }
});

// ============================================================================
// CSV EXPORT ENDPOINTS
// ============================================================================

/**
 * GET /api/analytics/overview.csv?from=YYYY-MM-DD&to=YYYY-MM-DD
 * 
 * Exports overview analytics as CSV
 */
router.get('/analytics/overview.csv', authenticateToken, requireOrgContext, requireMinimumRole('manager'), async (req: Request, res: Response) => {
  const orgId = req.orgId;
  const requestId = (req as any).requestId || 'unknown';

  try {
    console.log(`[GET /api/analytics/overview.csv] [Req:${requestId}] Query:`, req.query);

    const validationResult = phase2QuerySchema.safeParse(req.query);
    if (!validationResult.success) {
      return apiError(res, 400, "VALIDATION_ERROR", "Invalid query parameters", validationResult.error.issues);
    }

    const { from, to, currency } = validationResult.data;
    const selectedCurrency = currency ? normalizeCurrency(currency) : null;

    if (!orgId) {
      return apiError(res, 403, "ORG_REQUIRED", "Organization context required");
    }

    // Fetch overview data (reuse logic from overview-v2)
    let reservationQuery = supabaseAdmin
      .from('reservations')
      .select('total_amount, paid_amount, balance_due, payment_status, currency')
      .eq('org_id', orgId);

    if (from) reservationQuery = reservationQuery.gte('reservation_at', from);
    if (to) reservationQuery = reservationQuery.lte('reservation_at', `${to}T23:59:59.999Z`);
    if (selectedCurrency) reservationQuery = reservationQuery.eq('currency', selectedCurrency);

    const { data: reservations, error: reservationError } = await reservationQuery;

    if (reservationError) {
      console.error(`[GET /api/analytics/overview.csv] [Req:${requestId}] Error:`, reservationError);
      return apiError(res, 500, "QUERY_ERROR", "Failed to fetch data", reservationError.message);
    }

    // Build per-currency metrics — reservations in different currencies are
    // never summed together (mirrors overview-v2 currencyBreakdown behavior).
    const currencyMetrics = new Map<string, {
      reservations_count: number;
      total_amount_sum: number;
      total_paid_sum: number;
      total_balance_sum: number;
      unpaid_count: number;
      partially_paid_count: number;
      paid_count: number;
    }>();

    reservations?.forEach((reservation) => {
      const rowCurrency = normalizeCurrency(reservation.currency);

      if (!currencyMetrics.has(rowCurrency)) {
        currencyMetrics.set(rowCurrency, {
          reservations_count: 0,
          total_amount_sum: 0,
          total_paid_sum: 0,
          total_balance_sum: 0,
          unpaid_count: 0,
          partially_paid_count: 0,
          paid_count: 0,
        });
      }

      const metrics = currencyMetrics.get(rowCurrency)!;
      metrics.reservations_count++;
      metrics.total_amount_sum = fromMoneyCents(toMoneyCents(metrics.total_amount_sum) + toMoneyCents(reservation.total_amount));
      metrics.total_paid_sum = fromMoneyCents(toMoneyCents(metrics.total_paid_sum) + toMoneyCents(reservation.paid_amount));
      metrics.total_balance_sum = fromMoneyCents(toMoneyCents(metrics.total_balance_sum) + toMoneyCents(reservation.balance_due));
      if (reservation.payment_status === 'unpaid') metrics.unpaid_count++;
      else if (reservation.payment_status === 'partially_paid') metrics.partially_paid_count++;
      else if (reservation.payment_status === 'paid') metrics.paid_count++;
    });

    const blocks = Array.from(currencyMetrics.entries())
      .sort(([a], [b]) => a.localeCompare(b));

    // Generate CSV — one metrics block per currency, never a cross-currency total
    const csv = [
      // UTF-8 BOM for Excel compatibility
      '\ufeff',
      // Headers
      'Metric,Value,Currency',
      ...blocks.flatMap(([currencyCode, metrics]) => {
        const avg_reservation_value = metrics.reservations_count > 0
          ? metrics.total_amount_sum / metrics.reservations_count
          : 0;

        return [
          `Reservations Count,${metrics.reservations_count},${currencyCode}`,
          `Total Amount Sum,${metrics.total_amount_sum.toFixed(2)},${currencyCode}`,
          `Total Paid Sum,${metrics.total_paid_sum.toFixed(2)},${currencyCode}`,
          `Total Balance Sum,${metrics.total_balance_sum.toFixed(2)},${currencyCode}`,
          `Average Reservation Value,${avg_reservation_value.toFixed(2)},${currencyCode}`,
          `Unpaid Count,${metrics.unpaid_count},${currencyCode}`,
          `Partially Paid Count,${metrics.partially_paid_count},${currencyCode}`,
          `Paid Count,${metrics.paid_count},${currencyCode}`,
        ];
      }),
      `Date From,${from || 'All Time'},`,
      `Date To,${to || 'All Time'},`,
    ].join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="overview-${from || 'all'}-to-${to || 'all'}.csv"`);
    return res.send(csv);

  } catch (error) {
    console.error(`[GET /api/analytics/overview.csv] [Req:${requestId}] Error:`, error);
    return apiError(res, 500, "INTERNAL_ERROR", "Failed to export CSV", error instanceof Error ? error.message : String(error));
  }
});

/**
 * GET /api/analytics/by-package.csv?from=YYYY-MM-DD&to=YYYY-MM-DD
 * 
 * Exports package analytics as CSV
 */
router.get('/analytics/by-package.csv', authenticateToken, requireOrgContext, requireMinimumRole('manager'), async (req: Request, res: Response) => {
  const orgId = req.orgId;
  const requestId = (req as any).requestId || 'unknown';

  try {
    console.log(`[GET /api/analytics/by-package.csv] [Req:${requestId}] Query:`, req.query);

    const validationResult = phase2QuerySchema.safeParse(req.query);
    if (!validationResult.success) {
      return apiError(res, 400, "VALIDATION_ERROR", "Invalid query parameters", validationResult.error.issues);
    }

    const { from, to, currency } = validationResult.data;
    const selectedCurrency = currency ? normalizeCurrency(currency) : null;

    if (!orgId) {
      return apiError(res, 403, "ORG_REQUIRED", "Organization context required");
    }

    // Fetch package data (reuse logic from by-package)
    let query = supabaseAdmin
      .from('reservations')
      .select(`
                total_amount,
                paid_amount,
                balance_due,
                currency,
                departures!inner (
                  package_id,
                  packages!inner ( id, name, currency )
                )
            `)
      .eq('org_id', orgId);

    if (from) query = query.gte('reservation_at', from);
    if (to) query = query.lte('reservation_at', `${to}T23:59:59.999Z`);
    if (selectedCurrency) query = query.eq('currency', selectedCurrency);

    const { data: reservations, error } = await query;

    if (error) {
      console.error(`[GET /api/analytics/by-package.csv] [Req:${requestId}] Error:`, error);
      return apiError(res, 500, "QUERY_ERROR", "Failed to fetch data", error.message);
    }

    // Group by package AND currency — historical reservations of the same
    // package may carry different currencies and must never be summed together.
    const packageMap = new Map<string, {
      package_name: string;
      currency: string;
      reservations_count: number;
      total_amount_sum: number;
      total_paid_sum: number;
      total_balance_sum: number;
    }>();

    reservations?.forEach((reservation: any) => {
      const departure = reservation.departures;
      if (!departure?.packages) return;
      const pkg = departure.packages;
      const packageId = pkg.id;
      const packageName = pkg.name || 'Unknown Package';
      const rowCurrency = normalizeCurrency(reservation.currency || pkg.currency);
      const groupKey = `${packageId}:${rowCurrency}`;

      if (!packageMap.has(groupKey)) {
        packageMap.set(groupKey, {
          package_name: packageName,
          currency: rowCurrency,
          reservations_count: 0,
          total_amount_sum: 0,
          total_paid_sum: 0,
          total_balance_sum: 0,
        });
      }

      const pkgData = packageMap.get(groupKey)!;
      pkgData.reservations_count++;
      pkgData.total_amount_sum = fromMoneyCents(toMoneyCents(pkgData.total_amount_sum) + toMoneyCents(reservation.total_amount));
      pkgData.total_paid_sum = fromMoneyCents(toMoneyCents(pkgData.total_paid_sum) + toMoneyCents(reservation.paid_amount));
      pkgData.total_balance_sum = fromMoneyCents(toMoneyCents(pkgData.total_balance_sum) + toMoneyCents(reservation.balance_due));
    });

    const packages = Array.from(packageMap.values())
      .sort((a, b) => b.total_amount_sum - a.total_amount_sum);

    // Generate CSV
    const csvRows = [
      // UTF-8 BOM for Excel compatibility
      '\ufeff',
      // Headers
      'Package Name,Currency,Reservations Count,Total Amount Sum,Total Paid Sum,Total Balance Sum',
      // Data rows
      ...packages.map(pkg =>
        `"${pkg.package_name}",${pkg.currency},${pkg.reservations_count},${pkg.total_amount_sum.toFixed(2)},${pkg.total_paid_sum.toFixed(2)},${pkg.total_balance_sum.toFixed(2)}`
      )
    ];

    const csv = csvRows.join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="by-package-${from || 'all'}-to-${to || 'all'}.csv"`);
    return res.send(csv);

  } catch (error) {
    console.error(`[GET /api/analytics/by-package.csv] [Req:${requestId}] Error:`, error);
    return apiError(res, 500, "INTERNAL_ERROR", "Failed to export CSV", error instanceof Error ? error.message : String(error));
  }
});

// ============================================================================
// GET /api/analytics/payment-status
// Returns payment count and amount grouped by status
// ============================================================================
router.get('/analytics/payment-status', authenticateToken, requireOrgContext, requireMinimumRole('manager'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = req.orgId!;
    const selectedCurrency =
      typeof req.query.currency === 'string' && req.query.currency.trim()
        ? normalizeCurrency(req.query.currency)
        : null;

    const { data, error } = await supabaseAdmin
      .from('payments')
      .select('status, amount, currency')
      .eq('org_id', orgId);

    if (error) {
      console.error('[analytics/payment-status] Query error:', error);
      return apiError(res, 500, "INTERNAL_ERROR", "Failed to fetch payment status data");
    }

    const allPayments = (data || []) as Array<{ status?: string | null; amount?: number | string | null; currency?: string | null }>;
    const availableCurrencies = Array.from(
      new Set(allPayments.map((p) => normalizeCurrency(p.currency)))
    ).sort();
    const multiCurrency = !selectedCurrency && availableCurrencies.length > 1;
    const effectiveCurrency = selectedCurrency || (availableCurrencies.length === 1 ? availableCurrencies[0] : null);

    const payments = selectedCurrency
      ? allPayments.filter((p) => normalizeCurrency(p.currency) === selectedCurrency)
      : allPayments;

    const breakdownCents: Record<string, { count: number; totalCents: number }> = {};
    let grandTotalCents = 0;

    for (const p of payments) {
      const status = p.status || 'unknown';
      if (!breakdownCents[status]) breakdownCents[status] = { count: 0, totalCents: 0 };
      const cents = toMoneyCents(p.amount);
      breakdownCents[status].count += 1;
      breakdownCents[status].totalCents += cents;
      grandTotalCents += cents;
    }

    const breakdown: Record<string, { count: number; total: number | null }> = {};
    for (const [status, entry] of Object.entries(breakdownCents)) {
      breakdown[status] = {
        count: entry.count,
        total: multiCurrency ? null : fromMoneyCents(entry.totalCents),
      };
    }

    const currenciesToBreakDown = selectedCurrency ? [selectedCurrency] : availableCurrencies;
    const byCurrency = currenciesToBreakDown.map((cur) => {
      const curRows = allPayments.filter((p) => normalizeCurrency(p.currency) === cur);
      const curBreakdown: Record<string, { count: number; total: number }> = {};
      let curTotalCents = 0;
      for (const p of curRows) {
        const status = p.status || 'unknown';
        if (!curBreakdown[status]) curBreakdown[status] = { count: 0, total: 0 };
        const cents = toMoneyCents(p.amount);
        curBreakdown[status].count += 1;
        curBreakdown[status].total = fromMoneyCents(toMoneyCents(curBreakdown[status].total) + cents);
        curTotalCents += cents;
      }
      return {
        currency: cur,
        breakdown: curBreakdown,
        totalPayments: curRows.length,
        totalAmount: fromMoneyCents(curTotalCents),
      };
    });

    res.json({
      currency: effectiveCurrency,
      multiCurrency,
      availableCurrencies,
      byCurrency,
      breakdown,
      totalPayments: payments.length,
      totalAmount: multiCurrency ? null : fromMoneyCents(grandTotalCents),
    });
  } catch (err) {
    console.error('[analytics/payment-status] Error:', err);
    return apiError(res, 500, "INTERNAL_ERROR", "Internal server error");
  }
});

export default router;
