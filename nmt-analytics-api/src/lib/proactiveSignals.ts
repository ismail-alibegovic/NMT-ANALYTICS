import { supabaseAdmin } from './supabase';
import {
  TRAVEL_TIMEZONE,
  computePassengerDocumentReadiness,
  toTravelDateKey,
} from './documentReadiness';
import { fromMoneyCents, normalizeCurrency, toMoneyCents } from './currency';
import { calculateRemainingAmount, resolveDepartureCapabilities } from '../utils/business';
import { hasAccess } from '../types/roles';

export type SignalSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type SignalCategory =
  | 'requires_attention'
  | 'financial'
  | 'operational_readiness'
  | 'commercial'
  | 'upcoming_deadlines';
export type SignalModuleScope =
  | 'dashboard'
  | 'reservations'
  | 'departures'
  | 'hotels'
  | 'payments'
  | 'inquiries'
  | 'quotations';
export type SignalResolutionStatus = 'open' | 'acknowledged' | 'snoozed' | 'dismissed';

export interface SignalEntityRef {
  type: 'reservation' | 'departure' | 'package' | 'inquiry' | 'quotation' | 'hotel' | 'payment';
  id: string;
  label: string;
  route: string;
}

export interface SignalRecommendedAction {
  kind: 'open_entity' | 'ask_ai' | 'prepare_action' | 'start_workflow';
  labelKey: string;
  route?: string;
  promptEn?: string;
  promptBs?: string;
  actionType?: string;
  workflowTemplate?:
    | 'departure_preparation'
    | 'package_builder'
    | 'inquiry_to_quotation'
    | 'reservation_processing'
    | 'payment_followup'
    | 'management_report';
  entityType?: string;
  entityId?: string;
  signalKey?: string;
}

export interface ProactiveSignal {
  id: string;
  signalType: string;
  orgId: string;
  severity: SignalSeverity;
  category: SignalCategory;
  moduleScope: SignalModuleScope;
  moduleScopes: SignalModuleScope[];
  title: string;
  summary: string;
  count: number;
  entityRefs: SignalEntityRef[];
  evidence: Record<string, any>;
  detectedAt: string;
  recommendedActions: SignalRecommendedAction[];
  resolutionStatus: SignalResolutionStatus;
  snoozedUntil: string | null;
  conditionActive: true;
  visibilityScope: 'manager' | 'agent';
}

export interface SignalThresholds {
  approachingDepartureDays: number;
  preDeparturePaymentDays: number;
  upcomingDeadlineDays: number;
  staleInquiryDays: number;
  expiringQuotationDays: number;
  lowOccupancyWindowDays: number;
  lowOccupancyThresholdPct: number;
}

export const DEFAULT_SIGNAL_THRESHOLDS: SignalThresholds = {
  approachingDepartureDays: 14,
  preDeparturePaymentDays: 14,
  upcomingDeadlineDays: 7,
  staleInquiryDays: 3,
  expiringQuotationDays: 5,
  lowOccupancyWindowDays: 30,
  lowOccupancyThresholdPct: 50,
};

export function normalizeSignalThresholds(raw?: Partial<SignalThresholds> | null): SignalThresholds {
  const clamp = (val: unknown, def: number, min: number, max: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
  };
  return {
    approachingDepartureDays: clamp(raw?.approachingDepartureDays, DEFAULT_SIGNAL_THRESHOLDS.approachingDepartureDays, 1, 90),
    preDeparturePaymentDays: clamp(raw?.preDeparturePaymentDays, DEFAULT_SIGNAL_THRESHOLDS.preDeparturePaymentDays, 1, 90),
    upcomingDeadlineDays: clamp(raw?.upcomingDeadlineDays, DEFAULT_SIGNAL_THRESHOLDS.upcomingDeadlineDays, 1, 60),
    staleInquiryDays: clamp(raw?.staleInquiryDays, DEFAULT_SIGNAL_THRESHOLDS.staleInquiryDays, 1, 30),
    expiringQuotationDays: clamp(raw?.expiringQuotationDays, DEFAULT_SIGNAL_THRESHOLDS.expiringQuotationDays, 1, 30),
    lowOccupancyWindowDays: clamp(raw?.lowOccupancyWindowDays, DEFAULT_SIGNAL_THRESHOLDS.lowOccupancyWindowDays, 7, 180),
    lowOccupancyThresholdPct: clamp(raw?.lowOccupancyThresholdPct, DEFAULT_SIGNAL_THRESHOLDS.lowOccupancyThresholdPct, 10, 90),
  };
}

/** Add `days` to a YYYY-MM-DD calendar date key in pure UTC arithmetic. */
export function addCalendarDays(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addCurrencyCents(target: Record<string, number>, currency: string | null | undefined, cents: number): void {
  if (cents <= 0) return;
  const code = normalizeCurrency(currency);
  target[code] = (target[code] || 0) + cents;
}

function centsMapToAmounts(centsMap: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [cur, cents] of Object.entries(centsMap)) {
    if (cents > 0) out[cur] = fromMoneyCents(cents);
  }
  return out;
}

function formatByCurrency(amounts: Record<string, number>): string {
  const parts = Object.entries(amounts)
    .filter(([, amt]) => amt > 0)
    .map(([cur, amt]) => `${amt.toFixed(2)} ${cur}`);
  return parts.join(' + ');
}

export interface ProactiveSignalDataset {
  orgId: string;
  departures: any[];
  reservations: any[];
  payments: any[];
  passengers: any[];
  buildings: any[];
  allocations: any[];
  packageHotels: any[];
  flightSegments: any[];
  slotAssignments: any[];
  roomAssignments: any[];
  passengerGroups: any[];
  waivers: any[];
  costItems: any[];
  inquiries: any[];
  quotations: any[];
  overduePayables?: { count: number; byCurrency: Record<string, number>; items: any[] } | null;
  signalStates?: Array<{ signal_key: string; status: string; snoozed_until: string | null }>;
  thresholds?: Partial<SignalThresholds> | null;
  now?: Date;
}

const SEVERITY_RANK: Record<SignalSeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

/**
 * Pure deterministic evaluator over org-scoped domain records.
 * Guaranteed: zero currency mixing, strict RBAC filtering, status/date boundary respect,
 * deduplicated signal IDs, and clear distinction between acknowledged/snoozed vs resolved conditions.
 */
export function evaluateProactiveSignalsFromData(
  data: ProactiveSignalDataset,
  userRole: string,
): {
  generatedAt: string;
  todayKey: string;
  thresholds: SignalThresholds;
  signals: ProactiveSignal[];
  legacyMetrics: {
    lowOccupancyItems: Array<{ id: string; packageName: string; departAt: string; booked: number; capacity: number; occupancyPct: number }>;
    openBalanceItems: Array<{ id: string; customerName: string; balanceDue: number; currency: string }>;
    staleInquiries: Array<{ id: string; contactName: string; stage: string }>;
    missingSeatPax: Array<{ id: string; fullName: string; departureId: string }>;
    missingRoomPax: Array<{ id: string; fullName: string; departureId: string }>;
  };
} {
  const now = data.now ?? new Date();
  const nowIso = now.toISOString();
  const todayKey = toTravelDateKey(nowIso, TRAVEL_TIMEZONE) || nowIso.slice(0, 10);
  const thresholds = normalizeSignalThresholds(data.thresholds);
  const isManager = hasAccess('manager', userRole);
  const signalsById = new Map<string, ProactiveSignal>();

  const registerSignal = (sig: Omit<ProactiveSignal, 'resolutionStatus' | 'snoozedUntil' | 'conditionActive'>) => {
    if (!isManager && sig.visibilityScope === 'manager') return;
    if (sig.count <= 0) return;
    if (signalsById.has(sig.id)) return;
    signalsById.set(sig.id, {
      ...sig,
      resolutionStatus: 'open',
      snoozedUntil: null,
      conditionActive: true,
    });
  };

  // Pre-index departures (only active & upcoming for operational/commercial warnings)
  const allDepartures = data.departures || [];
  const departureById = new Map<string, any>();
  const activeUpcomingDepartures: any[] = [];
  for (const dep of allDepartures) {
    departureById.set(dep.id, dep);
    const depKey = toTravelDateKey(dep.depart_at, TRAVEL_TIMEZONE);
    if (dep.status === 'active' && depKey && depKey >= todayKey) {
      activeUpcomingDepartures.push({ ...dep, _departDateKey: depKey });
    }
  }
  const activeUpcomingDepIds = new Set(activeUpcomingDepartures.map((d) => d.id));

  // Pre-index reservations
  const allReservations = data.reservations || [];
  const reservationById = new Map<string, any>();
  const nonCancelledReservations: any[] = [];
  const bookedCountByDep = new Map<string, number>();
  const passengersByRes = new Map<string, any[]>();
  const passengersByDep = new Map<string, any[]>();

  for (const r of allReservations) {
    reservationById.set(r.id, r);
    if (r.status !== 'cancelled') {
      nonCancelledReservations.push(r);
    }
  }

  const nonCancelledResIds = new Set(nonCancelledReservations.map((r) => r.id));
  for (const p of data.passengers || []) {
    if (p.reservation_id && !nonCancelledResIds.has(p.reservation_id)) continue;
    if (p.reservation_id) {
      const list = passengersByRes.get(p.reservation_id) || [];
      list.push(p);
      passengersByRes.set(p.reservation_id, list);
    }
    if (p.departure_id) {
      const list = passengersByDep.get(p.departure_id) || [];
      list.push(p);
      passengersByDep.set(p.departure_id, list);
    }
  }

  for (const r of nonCancelledReservations) {
    if (!r.departure_id) continue;
    const paxCount = passengersByRes.get(r.id)?.length || 0;
    const headcount = paxCount > 0 ? paxCount : Math.max(0, Number(r.party_size || 0));
    bookedCountByDep.set(r.departure_id, (bookedCountByDep.get(r.departure_id) || 0) + headcount);
  }

  // Capability maps for upcoming active departures
  const buildingsDeps = new Set((data.buildings || []).map((b: any) => b.departure_id));
  const allocDeps = new Set((data.allocations || []).map((a: any) => a.departure_id));
  const pkgHotels = new Set((data.packageHotels || []).map((ph: any) => ph.package_id));
  const flightDeps = new Set((data.flightSegments || []).map((f: any) => f.departure_id));
  const assignedRoomPaxIds = new Set<string>();
  for (const s of data.slotAssignments || []) {
    if (s.passenger_id) assignedRoomPaxIds.add(s.passenger_id);
  }
  for (const r of data.roomAssignments || []) {
    if (r.passenger_id) assignedRoomPaxIds.add(r.passenger_id);
  }

  const capabilitiesByDep = new Map<string, ReturnType<typeof resolveDepartureCapabilities>>();
  for (const dep of activeUpcomingDepartures) {
    const pkg = dep.packages || null;
    const hasAcc =
      buildingsDeps.has(dep.id) ||
      allocDeps.has(dep.id) ||
      (dep.package_id ? pkgHotels.has(dep.package_id) : false);
    const caps = resolveDepartureCapabilities(dep, pkg, hasAcc, flightDeps.has(dep.id) ? [true] : []);
    capabilitiesByDep.set(dep.id, caps);
  }

  // ── 1. FINANCIAL SIGNALS (Manager+ only, strict currency separation) ────────────────────────
  const openBalanceItems: Array<{ id: string; customerName: string; balanceDue: number; currency: string }> = [];
  if (isManager) {
    const preDepartureEndKey = addCalendarDays(todayKey, thresholds.preDeparturePaymentDays);
    const upcomingDeadlineEndKey = addCalendarDays(todayKey, thresholds.upcomingDeadlineDays);

    const payments = data.payments || [];
    const overdueInstallments: any[] = [];
    const overdueInstCents: Record<string, number> = {};
    const upcomingDeadlines: any[] = [];
    const upcomingDeadlineCents: Record<string, number> = {};
    const failedPayments: any[] = [];
    const failedCents: Record<string, number> = {};
    const refundExceptions: any[] = [];
    const refundExceptionCents: Record<string, number> = {};
    const succeededCentsByRes = new Map<string, Map<string, number>>();
    const paymentCountByRes = new Map<string, number>();

    for (const p of payments) {
      const res = p.reservation_id ? reservationById.get(p.reservation_id) : null;
      const cur = normalizeCurrency(p.currency || res?.currency);
      const amtCents = toMoneyCents(p.amount);

      if (p.reservation_id) {
        paymentCountByRes.set(p.reservation_id, (paymentCountByRes.get(p.reservation_id) || 0) + 1);
      }
      if (p.status === 'succeeded' && p.reservation_id) {
        let curMap = succeededCentsByRes.get(p.reservation_id);
        if (!curMap) {
          curMap = new Map();
          succeededCentsByRes.set(p.reservation_id, curMap);
        }
        curMap.set(cur, (curMap.get(cur) || 0) + amtCents);
      }

      if (!res || res.status === 'cancelled') {
        continue;
      }

      if (p.status === 'pending' && p.due_date) {
        const dueKey = toTravelDateKey(p.due_date, TRAVEL_TIMEZONE);
        if (dueKey && dueKey < todayKey) {
          overdueInstallments.push({ ...p, _customerName: res.customer_name || 'Guest', _cur: cur });
          addCurrencyCents(overdueInstCents, cur, amtCents);
        } else if (dueKey && dueKey >= todayKey && dueKey <= upcomingDeadlineEndKey) {
          upcomingDeadlines.push({ ...p, _customerName: res.customer_name || 'Guest', _cur: cur, _dueKey: dueKey });
          addCurrencyCents(upcomingDeadlineCents, cur, amtCents);
        }
      }

      if (p.status === 'failed') {
        failedPayments.push({ ...p, _customerName: res.customer_name || 'Guest', _cur: cur });
        addCurrencyCents(failedCents, cur, amtCents);
      }

      if (p.status === 'refunded' && (res.status === 'confirmed' || res.status === 'pending')) {
        refundExceptions.push({
          reservationId: res.id,
          customerName: res.customer_name || 'Guest',
          reason: 'refunded_payment_on_active_reservation',
          amount: fromMoneyCents(amtCents),
          currency: cur,
        });
        addCurrencyCents(refundExceptionCents, cur, amtCents);
      }
    }

    // Cancelled reservations retaining positive paid_amount without refund
    for (const r of allReservations) {
      if (r.status === 'cancelled') {
        const paidCents = toMoneyCents(r.paid_amount);
        if (paidCents > 0) {
          const cur = normalizeCurrency(r.currency);
          refundExceptions.push({
            reservationId: r.id,
            customerName: r.customer_name || 'Guest',
            reason: 'cancelled_reservation_retains_paid_amount',
            amount: fromMoneyCents(paidCents),
            currency: cur,
          });
          addCurrencyCents(refundExceptionCents, cur, paidCents);
        }
      }
    }

    // Deterministic reservation paid_amount vs succeeded payment ledger check + open pre-departure balances
    const unpaidBeforeDeparture: any[] = [];
    const unpaidBeforeDepCents: Record<string, number> = {};
    const ledgerDiscrepancies: any[] = [];

    for (const r of nonCancelledReservations) {
      const cur = normalizeCurrency(r.currency);
      const balanceDue = Math.max(
        calculateRemainingAmount(Number(r.total_amount ?? 0), Number(r.paid_amount ?? 0)),
        Number(r.balance_due || 0),
      );
      const balanceCents = toMoneyCents(balanceDue);
      if (balanceCents > 0) {
        openBalanceItems.push({
          id: r.id,
          customerName: r.customer_name || 'Guest',
          balanceDue: fromMoneyCents(balanceCents),
          currency: cur,
        });
        const dep = r.departure_id ? departureById.get(r.departure_id) : null;
        const depKey = dep ? toTravelDateKey(dep.depart_at, TRAVEL_TIMEZONE) : null;
        if (dep && dep.status === 'active' && depKey && depKey >= todayKey && depKey <= preDepartureEndKey) {
          unpaidBeforeDeparture.push({
            id: r.id,
            customerName: r.customer_name || 'Guest',
            departDate: depKey,
            balanceDue: fromMoneyCents(balanceCents),
            currency: cur,
          });
          addCurrencyCents(unpaidBeforeDepCents, cur, balanceCents);
        }
      }

      if ((paymentCountByRes.get(r.id) || 0) > 0) {
        const curMap = succeededCentsByRes.get(r.id);
        const sameCurrencySucceededCents = curMap?.get(cur) || 0;
        const multiCurrency = (curMap?.size || 0) > 1 || Array.from(curMap?.keys() || []).some((c) => c !== cur);
        const resPaidCents = toMoneyCents(r.paid_amount);
        if (multiCurrency || Math.abs(resPaidCents - sameCurrencySucceededCents) >= 1) {
          ledgerDiscrepancies.push({
            reservationId: r.id,
            customerName: r.customer_name || 'Guest',
            currency: cur,
            reservationPaid: fromMoneyCents(resPaidCents),
            ledgerSucceeded: fromMoneyCents(sameCurrencySucceededCents),
            multiCurrency,
          });
        }
      }
    }

    if (overdueInstallments.length > 0) {
      const byCurrency = centsMapToAmounts(overdueInstCents);
      registerSignal({
        id: 'financial:overdue_installments:org',
        signalType: 'overdue_installments',
        orgId: data.orgId,
        severity: 'high',
        category: 'financial',
        moduleScope: 'payments',
        moduleScopes: ['payments', 'reservations', 'dashboard'],
        title: 'Overdue reservation installments',
        summary: `${overdueInstallments.length} installment(s) past due (${formatByCurrency(byCurrency)})`,
        count: overdueInstallments.length,
        entityRefs: overdueInstallments.slice(0, 5).map((p) => ({
          type: 'reservation',
          id: p.reservation_id,
          label: `${p._customerName} (${Number(p.amount).toFixed(2)} ${p._cur})`,
          route: `/reservations/${p.reservation_id}`,
        })),
        evidence: {
          byCurrency,
          items: overdueInstallments.slice(0, 8).map((p) => ({
            paymentId: p.id,
            reservationId: p.reservation_id,
            customerName: p._customerName,
            amount: Number(p.amount),
            currency: p._cur,
            dueDate: p.due_date,
          })),
        },
        detectedAt: nowIso,
        recommendedActions: [
          {
            kind: 'open_entity',
            labelKey: 'openPayments',
            route: '/payments',
          },
          {
            kind: 'ask_ai',
            labelKey: 'investigateAi',
            promptEn: 'Review all overdue installments grouped by currency and prioritize payment follow-ups.',
            promptBs: 'Pregledaj sve dospjele rate grupisane po valuti i predloži prioritete naplate.',
          },
          {
            kind: 'start_workflow',
            labelKey: 'startPaymentWorkflow',
            workflowTemplate: 'payment_followup',
            signalKey: 'financial:overdue_installments:org',
          },
        ],
        visibilityScope: 'manager',
      });
    }

    if (upcomingDeadlines.length > 0) {
      const byCurrency = centsMapToAmounts(upcomingDeadlineCents);
      registerSignal({
        id: 'financial:upcoming_payment_deadlines:org',
        signalType: 'upcoming_payment_deadlines',
        orgId: data.orgId,
        severity: 'medium',
        category: 'upcoming_deadlines',
        moduleScope: 'payments',
        moduleScopes: ['payments', 'reservations', 'dashboard'],
        title: `Payment deadlines within ${thresholds.upcomingDeadlineDays} days`,
        summary: `${upcomingDeadlines.length} upcoming installment deadline(s) (${formatByCurrency(byCurrency)})`,
        count: upcomingDeadlines.length,
        entityRefs: upcomingDeadlines.slice(0, 5).map((p) => ({
          type: 'reservation',
          id: p.reservation_id,
          label: `${p._customerName} (${p._dueKey})`,
          route: `/reservations/${p.reservation_id}`,
        })),
        evidence: {
          windowDays: thresholds.upcomingDeadlineDays,
          byCurrency,
          items: upcomingDeadlines.slice(0, 8).map((p) => ({
            reservationId: p.reservation_id,
            customerName: p._customerName,
            amount: Number(p.amount),
            currency: p._cur,
            dueDate: p._dueKey,
          })),
        },
        detectedAt: nowIso,
        recommendedActions: [
          { kind: 'open_entity', labelKey: 'openPayments', route: '/payments' },
          {
            kind: 'ask_ai',
            labelKey: 'investigateAi',
            promptEn: 'List installment deadlines due in the next 7 days grouped by currency.',
            promptBs: 'Prikaži rokove rata koje dospijevaju u narednih 7 dana po valutama.',
          },
        ],
        visibilityScope: 'manager',
      });
    }

    if (unpaidBeforeDeparture.length > 0) {
      const byCurrency = centsMapToAmounts(unpaidBeforeDepCents);
      registerSignal({
        id: 'financial:unpaid_before_departure:org',
        signalType: 'unpaid_before_departure',
        orgId: data.orgId,
        severity: 'high',
        category: 'financial',
        moduleScope: 'payments',
        moduleScopes: ['payments', 'reservations', 'departures', 'dashboard'],
        title: `Outstanding balances before departure (${thresholds.preDeparturePaymentDays}d)`,
        summary: `${unpaidBeforeDeparture.length} reservation(s) departing soon still owe ${formatByCurrency(byCurrency)}`,
        count: unpaidBeforeDeparture.length,
        entityRefs: unpaidBeforeDeparture.slice(0, 5).map((r) => ({
          type: 'reservation',
          id: r.id,
          label: `${r.customerName} (${r.balanceDue.toFixed(2)} ${r.currency})`,
          route: `/reservations/${r.id}`,
        })),
        evidence: {
          windowDays: thresholds.preDeparturePaymentDays,
          byCurrency,
          items: unpaidBeforeDeparture.slice(0, 8),
        },
        detectedAt: nowIso,
        recommendedActions: [
          { kind: 'open_entity', labelKey: 'openPayments', route: '/payments' },
          {
            kind: 'ask_ai',
            labelKey: 'investigateAi',
            promptEn: 'Summarize reservations departing within 14 days that still have unpaid balances.',
            promptBs: 'Sažmi rezervacije sa polaskom u narednih 14 dana koje imaju neplaćen bilans.',
          },
          {
            kind: 'start_workflow',
            labelKey: 'startPaymentWorkflow',
            workflowTemplate: 'payment_followup',
            signalKey: 'financial:unpaid_before_departure:org',
          },
        ],
        visibilityScope: 'manager',
      });
    }

    if (failedPayments.length > 0) {
      const byCurrency = centsMapToAmounts(failedCents);
      registerSignal({
        id: 'financial:failed_payments:org',
        signalType: 'failed_payments',
        orgId: data.orgId,
        severity: 'high',
        category: 'financial',
        moduleScope: 'payments',
        moduleScopes: ['payments', 'reservations', 'dashboard'],
        title: 'Failed payments requiring follow-up',
        summary: `${failedPayments.length} failed payment attempt(s) (${formatByCurrency(byCurrency)})`,
        count: failedPayments.length,
        entityRefs: failedPayments.slice(0, 5).map((p) => ({
          type: 'reservation',
          id: p.reservation_id,
          label: `${p._customerName} (${Number(p.amount).toFixed(2)} ${p._cur})`,
          route: `/reservations/${p.reservation_id}`,
        })),
        evidence: {
          byCurrency,
          items: failedPayments.slice(0, 8).map((p) => ({
            paymentId: p.id,
            reservationId: p.reservation_id,
            customerName: p._customerName,
            amount: Number(p.amount),
            currency: p._cur,
          })),
        },
        detectedAt: nowIso,
        recommendedActions: [
          { kind: 'open_entity', labelKey: 'openPayments', route: '/payments' },
          {
            kind: 'ask_ai',
            labelKey: 'investigateAi',
            promptEn: 'Inspect failed payment records and identify which reservations need payment links.',
            promptBs: 'Provjeri neuspjele uplate i rezervacije kojima je potrebno ponovo poslati link za plaćanje.',
          },
        ],
        visibilityScope: 'manager',
      });
    }

    if (refundExceptions.length > 0) {
      const byCurrency = centsMapToAmounts(refundExceptionCents);
      registerSignal({
        id: 'financial:refund_exceptions:org',
        signalType: 'refund_exceptions',
        orgId: data.orgId,
        severity: 'medium',
        category: 'financial',
        moduleScope: 'payments',
        moduleScopes: ['payments', 'reservations', 'dashboard'],
        title: 'Refund exceptions to review',
        summary: `${refundExceptions.length} reservation(s) with refund/cancellation balance exception (${formatByCurrency(byCurrency)})`,
        count: refundExceptions.length,
        entityRefs: refundExceptions.slice(0, 5).map((item) => ({
          type: 'reservation',
          id: item.reservationId,
          label: `${item.customerName} (${item.amount.toFixed(2)} ${item.currency})`,
          route: `/reservations/${item.reservationId}`,
        })),
        evidence: { byCurrency, items: refundExceptions.slice(0, 8) },
        detectedAt: nowIso,
        recommendedActions: [
          { kind: 'open_entity', labelKey: 'openPayments', route: '/payments' },
          {
            kind: 'ask_ai',
            labelKey: 'investigateAi',
            promptEn: 'Review cancelled reservations that still retain paid amounts or refunded active reservations.',
            promptBs: 'Pregledaj otkazane rezervacije sa uplaćenim iznosima ili aktivne rezervacije sa refundacijom.',
          },
        ],
        visibilityScope: 'manager',
      });
    }

    if (ledgerDiscrepancies.length > 0) {
      registerSignal({
        id: 'financial:payment_ledger_discrepancy:org',
        signalType: 'payment_ledger_discrepancy',
        orgId: data.orgId,
        severity: 'critical',
        category: 'requires_attention',
        moduleScope: 'payments',
        moduleScopes: ['payments', 'reservations', 'dashboard'],
        title: 'Payment reconciliation discrepancies detected',
        summary: `${ledgerDiscrepancies.length} reservation(s) show a mismatch between paid total and succeeded ledger entries`,
        count: ledgerDiscrepancies.length,
        entityRefs: ledgerDiscrepancies.slice(0, 5).map((item) => ({
          type: 'reservation',
          id: item.reservationId,
          label: item.customerName,
          route: `/reservations/${item.reservationId}`,
        })),
        evidence: { items: ledgerDiscrepancies.slice(0, 8) },
        detectedAt: nowIso,
        recommendedActions: [
          { kind: 'open_entity', labelKey: 'openPayments', route: '/payments' },
          {
            kind: 'ask_ai',
            labelKey: 'investigateAi',
            promptEn: 'Explain the detected reservation vs payment ledger discrepancies.',
            promptBs: 'Objasni otkrivena odstupanja između salda rezervacije i evidencije uplata.',
          },
        ],
        visibilityScope: 'manager',
      });
    }

    if (data.overduePayables && data.overduePayables.count > 0) {
      registerSignal({
        id: 'financial:overdue_supplier_payables:org',
        signalType: 'overdue_supplier_payables',
        orgId: data.orgId,
        severity: 'high',
        category: 'financial',
        moduleScope: 'payments',
        moduleScopes: ['payments', 'dashboard'],
        title: 'Overdue supplier payables',
        summary: `${data.overduePayables.count} overdue supplier obligation(s) (${formatByCurrency(data.overduePayables.byCurrency)})`,
        count: data.overduePayables.count,
        entityRefs: [],
        evidence: {
          byCurrency: data.overduePayables.byCurrency,
          items: (data.overduePayables.items || []).slice(0, 8),
        },
        detectedAt: nowIso,
        recommendedActions: [
          { kind: 'open_entity', labelKey: 'openPayments', route: '/payments' },
          {
            kind: 'ask_ai',
            labelKey: 'investigateAi',
            promptEn: 'Summarize overdue supplier payables grouped by currency.',
            promptBs: 'Sažmi dospjele obaveze prema dobavljačima po valutama.',
          },
        ],
        visibilityScope: 'manager',
      });
    }
  }

  // ── 2. OPERATIONAL SIGNALS (Strict capabilities + active future departure check) ──────────
  const approachingCutoff = addCalendarDays(todayKey, thresholds.approachingDepartureDays);
  const missingSeatPax: Array<{ id: string; fullName: string; departureId: string }> = [];
  const missingRoomPax: Array<{ id: string; fullName: string; departureId: string }> = [];
  const missingDocIssues: Array<{ departureId: string; passengerId: string; fullName: string; status: string }> = [];
  const flightConfigMissingDeps: Array<{ id: string; label: string; departDate: string }> = [];
  const missingPaxRes: Array<{ id: string; departureId: string; customerName: string; missingCount: number }> = [];
  const splitGroupDeps: Array<{ departureId: string; groupId: string; packageName: string }> = [];
  const capacityConflicts: Array<{ id: string; label: string; booked: number; capacity: number }> = [];
  const approachingBlockerDeps: Array<{ id: string; label: string; departDate: string; reasons: string[] }> = [];
  const unconfirmedSupplierDeps: Array<{ departureId: string; label: string; outstandingCount: number }> = [];

  for (const dep of activeUpcomingDepartures) {
    const pkg = dep.packages || null;
    const depLabel = pkg?.name || pkg?.destination || 'Departure';
    const caps = capabilitiesByDep.get(dep.id)!;
    const depPax = passengersByDep.get(dep.id) || [];
    const booked = Math.max(bookedCountByDep.get(dep.id) || 0, Number(dep.booked || 0));
    const capacity = Number(dep.capacity || 0);
    const depBlockers: string[] = [];

    if (capacity > 0 && booked > capacity) {
      capacityConflicts.push({ id: dep.id, label: depLabel, booked, capacity });
      depBlockers.push('capacity_conflict');
    }

    if (caps.hasFlight && caps.flightConfigured === false) {
      flightConfigMissingDeps.push({ id: dep.id, label: depLabel, departDate: dep._departDateKey });
      depBlockers.push('missing_flight_configuration');
    }

    if (caps.hasBusTransport) {
      const depUnseated = depPax.filter((p) => p.seat_number === null || p.seat_number === undefined || Number(p.seat_number) <= 0);
      for (const p of depUnseated) {
        missingSeatPax.push({ id: p.id, fullName: p.full_name || 'Guest', departureId: dep.id });
      }
      if (depUnseated.length > 0) depBlockers.push('missing_seats');
    }

    if (caps.hasAccommodation) {
      const depUnroomed = depPax.filter((p) => !assignedRoomPaxIds.has(p.id));
      for (const p of depUnroomed) {
        missingRoomPax.push({ id: p.id, fullName: p.full_name || 'Guest', departureId: dep.id });
      }
      if (depUnroomed.length > 0) depBlockers.push('missing_rooms');
    }

    if (caps.needTravelDocuments && depPax.length > 0) {
      const readinessCtx = {
        needTravelDocuments: true,
        travelerRequirements: caps.travelerRequirements,
        departDateKey: dep._departDateKey,
        returnDateKey: toTravelDateKey(dep.return_at || null, TRAVEL_TIMEZONE),
      };
      for (const p of depPax) {
        const status = computePassengerDocumentReadiness(p, readinessCtx);
        if (status !== 'ready' && status !== 'not_required') {
          missingDocIssues.push({
            departureId: dep.id,
            passengerId: p.id,
            fullName: p.full_name || 'Guest',
            status,
          });
        }
      }
      if (missingDocIssues.some((m) => m.departureId === dep.id)) {
        depBlockers.push('missing_documents');
      }
    }

    if (dep._departDateKey <= approachingCutoff && depBlockers.length > 0) {
      approachingBlockerDeps.push({
        id: dep.id,
        label: depLabel,
        departDate: dep._departDateKey,
        reasons: depBlockers,
      });
    }
  }

  for (const r of nonCancelledReservations) {
    if (!r.departure_id || !activeUpcomingDepIds.has(r.departure_id)) continue;
    const expected = Math.max(1, Number(r.party_size || 1));
    const registered = passengersByRes.get(r.id)?.length || 0;
    if (registered < expected) {
      missingPaxRes.push({
        id: r.id,
        departureId: r.departure_id,
        customerName: r.customer_name || 'Guest',
        missingCount: expected - registered,
      });
    }
  }

  for (const g of data.passengerGroups || []) {
    if (!activeUpcomingDepIds.has(g.departure_id)) continue;
    const caps = capabilitiesByDep.get(g.departure_id);
    if (!caps?.hasAccommodation) continue;
    const memberIds = (g.members || []).map((m: any) => m.passenger_id).filter(Boolean);
    if (memberIds.length < 2) continue;
    const assigned = memberIds.filter((id: string) => assignedRoomPaxIds.has(id)).length;
    if (assigned > 0 && assigned < memberIds.length) {
      const dep = departureById.get(g.departure_id);
      splitGroupDeps.push({
        departureId: g.departure_id,
        groupId: g.id,
        packageName: dep?.packages?.name || 'Departure',
      });
    }
  }

  const unsignedWaivers = (data.waivers || []).filter(
    (w) => activeUpcomingDepIds.has(w.departure_id) && !w.consumed_at && !w.revoked_at,
  );

  if (isManager) {
    const outstandingByDep = new Map<string, number>();
    for (const item of data.costItems || []) {
      const dep = departureById.get(item.departure_id);
      const depKey = dep ? toTravelDateKey(dep.depart_at, TRAVEL_TIMEZONE) : null;
      if (!dep || dep.status !== 'active' || !depKey || depKey < todayKey || depKey > approachingCutoff) continue;
      if (item.confirmation_status !== 'confirmed' && item.confirmation_status !== 'cancelled') {
        outstandingByDep.set(dep.id, (outstandingByDep.get(dep.id) || 0) + 1);
      }
    }
    for (const [depId, count] of outstandingByDep.entries()) {
      const dep = departureById.get(depId);
      unconfirmedSupplierDeps.push({
        departureId: depId,
        label: dep?.packages?.name || dep?.packages?.destination || 'Departure',
        outstandingCount: count,
      });
    }
  }

  if (capacityConflicts.length > 0) {
    registerSignal({
      id: 'operational:capacity_conflict:org',
      signalType: 'departure_capacity_conflict',
      orgId: data.orgId,
      severity: 'critical',
      category: 'requires_attention',
      moduleScope: 'departures',
      moduleScopes: ['departures', 'dashboard'],
      title: 'Departure capacity conflicts',
      summary: `${capacityConflicts.length} active departure(s) exceed configured capacity`,
      count: capacityConflicts.length,
      entityRefs: capacityConflicts.slice(0, 5).map((d) => ({
        type: 'departure',
        id: d.id,
        label: `${d.label} (${d.booked}/${d.capacity})`,
        route: `/departures/${d.id}`,
      })),
      evidence: { items: capacityConflicts.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${capacityConflicts[0].id}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Investigate departures where booked headcount exceeds capacity.',
          promptBs: 'Analiziraj polaske na kojima broj putnika prelazi raspoloživi kapacitet.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (approachingBlockerDeps.length > 0) {
    registerSignal({
      id: 'operational:approaching_departure_blockers:org',
      signalType: 'approaching_departure_blockers',
      orgId: data.orgId,
      severity: 'high',
      category: 'upcoming_deadlines',
      moduleScope: 'departures',
      moduleScopes: ['departures', 'dashboard'],
      title: `Departures within ${thresholds.approachingDepartureDays}d with readiness blockers`,
      summary: `${approachingBlockerDeps.length} approaching departure(s) still have unresolved operational checks`,
      count: approachingBlockerDeps.length,
      entityRefs: approachingBlockerDeps.slice(0, 5).map((d) => ({
        type: 'departure',
        id: d.id,
        label: `${d.label} (${d.departDate})`,
        route: `/departures/${d.id}`,
      })),
      evidence: { windowDays: thresholds.approachingDepartureDays, items: approachingBlockerDeps.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${approachingBlockerDeps[0].id}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Summarize unresolved operational readiness blockers for departures in the next 14 days.',
          promptBs: 'Sažmi neriješene operativne blokere za polaske u narednih 14 dana.',
        },
        {
          kind: 'start_workflow',
          labelKey: 'startDepartureWorkflow',
          workflowTemplate: 'departure_preparation',
          entityType: 'departure',
          entityId: approachingBlockerDeps[0].id,
          signalKey: 'operational:approaching_departure_blockers:org',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (missingPaxRes.length > 0) {
    registerSignal({
      id: 'operational:missing_passenger_records:org',
      signalType: 'missing_passenger_records',
      orgId: data.orgId,
      severity: 'medium',
      category: 'operational_readiness',
      moduleScope: 'reservations',
      moduleScopes: ['reservations', 'departures', 'dashboard'],
      title: 'Reservations missing passenger details',
      summary: `${missingPaxRes.length} active reservation(s) have fewer passenger records than party size`,
      count: missingPaxRes.length,
      entityRefs: missingPaxRes.slice(0, 5).map((r) => ({
        type: 'reservation',
        id: r.id,
        label: `${r.customerName} (-${r.missingCount})`,
        route: `/reservations/${r.id}`,
      })),
      evidence: { items: missingPaxRes.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openReservation', route: `/reservations/${missingPaxRes[0].id}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'List active reservations missing required passenger roster entries.',
          promptBs: 'Prikaži aktivne rezervacije kojima nedostaju uneseni putnici.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (missingSeatPax.length > 0) {
    registerSignal({
      id: 'operational:missing_seat_assignments:org',
      signalType: 'missing_seat_assignments',
      orgId: data.orgId,
      severity: 'medium',
      category: 'operational_readiness',
      moduleScope: 'departures',
      moduleScopes: ['departures', 'dashboard'],
      title: 'Passengers missing bus seat assignments',
      summary: `${missingSeatPax.length} passenger(s) on bus departures need a seat assignment`,
      count: missingSeatPax.length,
      entityRefs: Array.from(new Set(missingSeatPax.map((p) => p.departureId)))
        .slice(0, 5)
        .map((depId) => {
          const dep = departureById.get(depId);
          return {
            type: 'departure' as const,
            id: depId,
            label: dep?.packages?.name || 'Departure',
            route: `/departures/${depId}?tab=seats`,
          };
        }),
      evidence: { items: missingSeatPax.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${missingSeatPax[0].departureId}?tab=seats` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Identify passengers missing bus seat assignments on upcoming departures.',
          promptBs: 'Prikaži putnike kojima nedostaje dodijeljeno sjedište na narednim autobuskim polascima.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (missingRoomPax.length > 0) {
    registerSignal({
      id: 'operational:missing_room_assignments:org',
      signalType: 'missing_room_assignments',
      orgId: data.orgId,
      severity: 'medium',
      category: 'operational_readiness',
      moduleScope: 'hotels',
      moduleScopes: ['hotels', 'departures', 'dashboard'],
      title: 'Passengers missing room assignments',
      summary: `${missingRoomPax.length} passenger(s) on accommodation trips are unassigned to a hotel room`,
      count: missingRoomPax.length,
      entityRefs: Array.from(new Set(missingRoomPax.map((p) => p.departureId)))
        .slice(0, 5)
        .map((depId) => {
          const dep = departureById.get(depId);
          return {
            type: 'departure' as const,
            id: depId,
            label: dep?.packages?.name || 'Departure',
            route: `/departures/${depId}?tab=rooming`,
          };
        }),
      evidence: { items: missingRoomPax.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${missingRoomPax[0].departureId}?tab=rooming` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Identify passengers missing hotel room assignments on upcoming departures.',
          promptBs: 'Prikaži putnike kojima nedostaje dodijeljena hotelska soba na narednim polascima.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (splitGroupDeps.length > 0) {
    registerSignal({
      id: 'operational:accommodation_group_split:org',
      signalType: 'accommodation_group_split',
      orgId: data.orgId,
      severity: 'medium',
      category: 'operational_readiness',
      moduleScope: 'hotels',
      moduleScopes: ['hotels', 'departures', 'dashboard'],
      title: 'Partially roomed passenger groups',
      summary: `${splitGroupDeps.length} passenger group(s) have incomplete rooming assignments`,
      count: splitGroupDeps.length,
      entityRefs: splitGroupDeps.slice(0, 5).map((g) => ({
        type: 'departure',
        id: g.departureId,
        label: g.packageName,
        route: `/departures/${g.departureId}?tab=rooming`,
      })),
      evidence: { items: splitGroupDeps.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${splitGroupDeps[0].departureId}?tab=rooming` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Review passenger groups with partial hotel rooming assignments.',
          promptBs: 'Pregledaj grupe putnika sa djelimično dodijeljenim hotelskim sobama.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (missingDocIssues.length > 0) {
    registerSignal({
      id: 'operational:missing_travel_documents:org',
      signalType: 'missing_travel_documents',
      orgId: data.orgId,
      severity: 'high',
      category: 'operational_readiness',
      moduleScope: 'departures',
      moduleScopes: ['departures', 'reservations', 'dashboard'],
      title: 'Missing or expiring travel documents',
      summary: `${missingDocIssues.length} passenger(s) have missing or expiring documents for upcoming required trips`,
      count: missingDocIssues.length,
      entityRefs: Array.from(new Set(missingDocIssues.map((m) => m.departureId)))
        .slice(0, 5)
        .map((depId) => {
          const dep = departureById.get(depId);
          return {
            type: 'departure' as const,
            id: depId,
            label: dep?.packages?.name || 'Departure',
            route: `/departures/${depId}?tab=passengers`,
          };
        }),
      evidence: { items: missingDocIssues.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${missingDocIssues[0].departureId}?tab=passengers` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'List passengers whose travel documents are missing or expire before return.',
          promptBs: 'Prikaži putnike kojima nedostaju putni dokumenti ili ističu prije povratka.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (flightConfigMissingDeps.length > 0) {
    registerSignal({
      id: 'operational:missing_flight_configuration:org',
      signalType: 'missing_flight_configuration',
      orgId: data.orgId,
      severity: 'high',
      category: 'operational_readiness',
      moduleScope: 'departures',
      moduleScopes: ['departures', 'dashboard'],
      title: 'Flight departures missing flight segments',
      summary: `${flightConfigMissingDeps.length} upcoming flight departure(s) have no flight segments linked`,
      count: flightConfigMissingDeps.length,
      entityRefs: flightConfigMissingDeps.slice(0, 5).map((d) => ({
        type: 'departure',
        id: d.id,
        label: `${d.label} (${d.departDate})`,
        route: `/departures/${d.id}?tab=flights`,
      })),
      evidence: { items: flightConfigMissingDeps.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${flightConfigMissingDeps[0].id}?tab=flights` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Review upcoming flight departures missing configured flight segments.',
          promptBs: 'Pregledaj naredne avionske polaske bez konfigurisanih segmenata leta.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (unsignedWaivers.length > 0) {
    registerSignal({
      id: 'operational:unsigned_waivers:org',
      signalType: 'unsigned_waivers',
      orgId: data.orgId,
      severity: 'medium',
      category: 'operational_readiness',
      moduleScope: 'departures',
      moduleScopes: ['departures', 'dashboard'],
      title: 'Unsigned passenger waivers',
      summary: `${unsignedWaivers.length} issued waiver(s) on upcoming departures remain unsigned`,
      count: unsignedWaivers.length,
      entityRefs: Array.from(new Set(unsignedWaivers.map((w) => w.departure_id)))
        .slice(0, 5)
        .map((depId) => {
          const dep = departureById.get(depId);
          return {
            type: 'departure' as const,
            id: depId,
            label: dep?.packages?.name || 'Departure',
            route: `/departures/${depId}`,
          };
        }),
      evidence: {
        items: unsignedWaivers.slice(0, 8).map((w) => ({
          id: w.id,
          departureId: w.departure_id,
          passengerName: w.passenger_name_snapshot || 'Guest',
        })),
      },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${unsignedWaivers[0].departure_id}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Identify issued passenger waivers that are still unsigned for upcoming departures.',
          promptBs: 'Prikaži izdate izjave putnika koje još nisu potpisane za naredne polaske.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (unconfirmedSupplierDeps.length > 0) {
    registerSignal({
      id: 'operational:unconfirmed_supplier_services:org',
      signalType: 'unconfirmed_supplier_services',
      orgId: data.orgId,
      severity: 'high',
      category: 'operational_readiness',
      moduleScope: 'departures',
      moduleScopes: ['departures', 'dashboard'],
      title: 'Unconfirmed supplier services before departure',
      summary: `${unconfirmedSupplierDeps.length} approaching departure(s) have unconfirmed supplier items`,
      count: unconfirmedSupplierDeps.length,
      entityRefs: unconfirmedSupplierDeps.slice(0, 5).map((d) => ({
        type: 'departure',
        id: d.departureId,
        label: `${d.label} (${d.outstandingCount})`,
        route: `/departures/${d.departureId}`,
      })),
      evidence: { items: unconfirmedSupplierDeps.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${unconfirmedSupplierDeps[0].departureId}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'List unconfirmed supplier cost items for departures in the next 14 days.',
          promptBs: 'Prikaži nepotvrđene stavke dobavljača za polaske u narednih 14 dana.',
        },
      ],
      visibilityScope: 'manager',
    });
  }

  // ── 3. COMMERCIAL SIGNALS ─────────────────────────────────────────────────────────────────
  const staleCutoffMs = now.getTime() - thresholds.staleInquiryDays * 24 * 60 * 60 * 1000;
  const staleInquiries: Array<{ id: string; contactName: string; stage: string; destination?: string | null }> = [];
  for (const inq of data.inquiries || []) {
    if (!['new', 'qualified', 'proposal', 'follow_up'].includes(inq.stage)) continue;
    const updatedMs = inq.updated_at ? new Date(inq.updated_at).getTime() : 0;
    const nextActionMs = inq.next_action_at ? new Date(inq.next_action_at).getTime() : null;
    if ((updatedMs > 0 && updatedMs <= staleCutoffMs) || (nextActionMs !== null && nextActionMs <= now.getTime())) {
      staleInquiries.push({
        id: inq.id,
        contactName: inq.contact_name || 'Lead',
        stage: inq.stage,
        destination: inq.destination || null,
      });
    }
  }

  if (staleInquiries.length > 0) {
    registerSignal({
      id: 'commercial:stale_inquiries:org',
      signalType: 'stale_inquiries',
      orgId: data.orgId,
      severity: 'medium',
      category: 'requires_attention',
      moduleScope: 'inquiries',
      moduleScopes: ['inquiries', 'dashboard'],
      title: `Inquiries needing follow-up (>${thresholds.staleInquiryDays}d)`,
      summary: `${staleInquiries.length} open inquiry(ies) await follow-up`,
      count: staleInquiries.length,
      entityRefs: staleInquiries.slice(0, 5).map((i) => ({
        type: 'inquiry',
        id: i.id,
        label: `${i.contactName}${i.destination ? ` (${i.destination})` : ''}`,
        route: `/inquiries/${i.id}`,
      })),
      evidence: { thresholdDays: thresholds.staleInquiryDays, items: staleInquiries.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openInquiries', route: '/inquiries' },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Review stale inquiries waiting more than 3 days and recommend follow-up steps.',
          promptBs: 'Pregledaj upite na čekanju duže od 3 dana i predloži korake za kontakt.',
        },
        {
          kind: 'start_workflow',
          labelKey: 'startQuotationWorkflow',
          workflowTemplate: 'inquiry_to_quotation',
          entityType: 'inquiry',
          entityId: staleInquiries[0].id,
          signalKey: 'commercial:stale_inquiries:org',
        },
        {
          kind: 'prepare_action',
          labelKey: 'prepareAction',
          actionType: 'create_inquiry_draft',
          promptEn: 'Prepare a structured inquiry record for our latest customer request.',
          promptBs: 'Pripremi strukturirani nacrt upita za novi zahtjev klijenta.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  const expiringQuotationEndKey = addCalendarDays(todayKey, thresholds.expiringQuotationDays);
  const expiringQuotations: any[] = [];
  const pendingQuotations: any[] = [];
  const expiringQuotationIds = new Set<string>();

  for (const q of data.quotations || []) {
    if (!['draft', 'sent'].includes(q.status)) continue;
    const validKey = q.valid_until ? toTravelDateKey(q.valid_until, TRAVEL_TIMEZONE) : null;
    if (validKey && validKey <= expiringQuotationEndKey) {
      expiringQuotationIds.add(q.id);
      expiringQuotations.push({
        id: q.id,
        title: q.title || q.reference || 'Quotation',
        status: q.status,
        validUntil: validKey,
        ...(isManager ? { sellTotal: Number(q.sell_total || 0), currency: normalizeCurrency(q.currency) } : {}),
      });
    } else if (q.status === 'sent' && !expiringQuotationIds.has(q.id)) {
      const updMs = q.updated_at ? new Date(q.updated_at).getTime() : 0;
      if (updMs > 0 && updMs <= staleCutoffMs) {
        pendingQuotations.push({
          id: q.id,
          title: q.title || q.reference || 'Quotation',
          status: q.status,
          ...(isManager ? { sellTotal: Number(q.sell_total || 0), currency: normalizeCurrency(q.currency) } : {}),
        });
      }
    }
  }

  if (expiringQuotations.length > 0) {
    registerSignal({
      id: 'commercial:expiring_quotations:org',
      signalType: 'expiring_quotations',
      orgId: data.orgId,
      severity: 'medium',
      category: 'upcoming_deadlines',
      moduleScope: 'quotations',
      moduleScopes: ['quotations', 'inquiries', 'dashboard'],
      title: 'Quotations expiring soon',
      summary: `${expiringQuotations.length} open quotation(s) expire within ${thresholds.expiringQuotationDays} days or have passed valid-until`,
      count: expiringQuotations.length,
      entityRefs: expiringQuotations.slice(0, 5).map((q) => ({
        type: 'quotation',
        id: q.id,
        label: `${q.title} (${q.validUntil})`,
        route: `/quotations/${q.id}`,
      })),
      evidence: { items: expiringQuotations.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openQuotation', route: `/quotations/${expiringQuotations[0].id}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Review expiring quotations and prioritize customer follow-ups.',
          promptBs: 'Pregledaj ponude kojima uskoro ističe rok i odredi prioritete za javljanje klijentima.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  if (pendingQuotations.length > 0) {
    registerSignal({
      id: 'commercial:pending_quotations:org',
      signalType: 'pending_quotations',
      orgId: data.orgId,
      severity: 'low',
      category: 'commercial',
      moduleScope: 'quotations',
      moduleScopes: ['quotations', 'dashboard'],
      title: 'Sent quotations awaiting client response',
      summary: `${pendingQuotations.length} sent quotation(s) have received no update in >${thresholds.staleInquiryDays} days`,
      count: pendingQuotations.length,
      entityRefs: pendingQuotations.slice(0, 5).map((q) => ({
        type: 'quotation',
        id: q.id,
        label: q.title,
        route: `/quotations/${q.id}`,
      })),
      evidence: { items: pendingQuotations.slice(0, 8) },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openQuotation', route: `/quotations/${pendingQuotations[0].id}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'List sent quotations still awaiting client acceptance.',
          promptBs: 'Prikaži poslane ponude koje još čekaju odgovor klijenta.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  const pendingReservations = nonCancelledReservations.filter(
    (r) => r.status === 'pending' && r.departure_id && activeUpcomingDepIds.has(r.departure_id),
  );
  if (pendingReservations.length > 0) {
    registerSignal({
      id: 'commercial:pending_reservations:org',
      signalType: 'pending_reservations',
      orgId: data.orgId,
      severity: 'medium',
      category: 'requires_attention',
      moduleScope: 'reservations',
      moduleScopes: ['reservations', 'departures', 'dashboard'],
      title: 'Reservations awaiting confirmation',
      summary: `${pendingReservations.length} pending reservation(s) on upcoming departures`,
      count: pendingReservations.length,
      entityRefs: pendingReservations.slice(0, 5).map((r) => ({
        type: 'reservation',
        id: r.id,
        label: r.customer_name || 'Guest',
        route: `/reservations/${r.id}`,
      })),
      evidence: {
        items: pendingReservations.slice(0, 8).map((r) => ({
          id: r.id,
          customerName: r.customer_name || 'Guest',
          departureId: r.departure_id,
          partySize: r.party_size || 1,
        })),
      },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openReservation', route: `/reservations/${pendingReservations[0].id}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Review pending reservations on upcoming departures awaiting confirmation.',
          promptBs: 'Pregledaj rezervacije na čekanju na narednim polascima.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  const lowOccupancyEndKey = addCalendarDays(todayKey, thresholds.lowOccupancyWindowDays);
  const lowOccupancyItems = activeUpcomingDepartures
    .filter((d) => d._departDateKey <= lowOccupancyEndKey)
    .map((d) => {
      const cap = Number(d.capacity || 0);
      const booked = bookedCountByDep.get(d.id) || 0;
      const occupancyPct = cap > 0 ? Math.round((booked / cap) * 100) : 0;
      return {
        id: d.id,
        packageName: d.packages?.name || d.packages?.destination || 'Departure',
        departAt: d.depart_at,
        booked,
        capacity: cap,
        occupancyPct,
      };
    })
    .filter((d) => d.capacity > 0 && d.occupancyPct < thresholds.lowOccupancyThresholdPct);

  if (lowOccupancyItems.length > 0) {
    registerSignal({
      id: 'commercial:low_occupancy_departures:org',
      signalType: 'low_occupancy_departures',
      orgId: data.orgId,
      severity: 'high',
      category: 'commercial',
      moduleScope: 'departures',
      moduleScopes: ['departures', 'dashboard'],
      title: `Departures under ${thresholds.lowOccupancyThresholdPct}% occupancy`,
      summary: `${lowOccupancyItems.length} upcoming departure(s) within ${thresholds.lowOccupancyWindowDays}d have available capacity (<${thresholds.lowOccupancyThresholdPct}% booked)`,
      count: lowOccupancyItems.length,
      entityRefs: lowOccupancyItems.slice(0, 5).map((d) => ({
        type: 'departure',
        id: d.id,
        label: `${d.packageName} (${d.booked}/${d.capacity})`,
        route: `/departures/${d.id}`,
      })),
      evidence: {
        windowDays: thresholds.lowOccupancyWindowDays,
        thresholdPct: thresholds.lowOccupancyThresholdPct,
        items: lowOccupancyItems.slice(0, 8),
      },
      detectedAt: nowIso,
      recommendedActions: [
        { kind: 'open_entity', labelKey: 'openDeparture', route: `/departures/${lowOccupancyItems[0].id}` },
        {
          kind: 'ask_ai',
          labelKey: 'investigateAi',
          promptEn: 'Investigate our low-occupancy upcoming departures and suggest concrete operational & sales steps.',
          promptBs: 'Analiziraj naredne polaske sa niskom popunjenošću i predloži konkretne prodajne korake.',
        },
      ],
      visibilityScope: 'agent',
    });
  }

  // Apply persisted resolution status (snoozed auto-reopens when snoozed_until <= now)
  const stateByKey = new Map<string, { status: SignalResolutionStatus; snoozedUntil: string | null }>();
  for (const st of data.signalStates || []) {
    const rawStatus = st.status;
    if (rawStatus === 'snoozed') {
      const untilMs = st.snoozed_until ? new Date(st.snoozed_until).getTime() : 0;
      if (untilMs > now.getTime()) {
        stateByKey.set(st.signal_key, { status: 'snoozed', snoozedUntil: st.snoozed_until });
      }
    } else if (rawStatus === 'acknowledged' || rawStatus === 'dismissed') {
      stateByKey.set(st.signal_key, { status: rawStatus, snoozedUntil: null });
    }
  }

  const signals = Array.from(signalsById.values())
    .map((sig) => {
      const st = stateByKey.get(sig.id);
      return st ? { ...sig, resolutionStatus: st.status, snoozedUntil: st.snoozedUntil } : sig;
    })
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || b.count - a.count);

  return {
    generatedAt: nowIso,
    todayKey,
    thresholds,
    signals,
    legacyMetrics: {
      lowOccupancyItems,
      openBalanceItems,
      staleInquiries,
      missingSeatPax,
      missingRoomPax,
    },
  };
}

function isMissingTableError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return err?.code === '42P01' || err?.code === 'PGRST205' || msg.includes('does not exist') || msg.includes('schema cache');
}

export async function loadOrgSignalThresholds(orgId: string): Promise<SignalThresholds> {
  try {
    const { data, error } = await supabaseAdmin
      .from('ai_signal_settings')
      .select('thresholds')
      .eq('org_id', orgId)
      .maybeSingle();
    if (error) {
      if (isMissingTableError(error)) return { ...DEFAULT_SIGNAL_THRESHOLDS };
      return { ...DEFAULT_SIGNAL_THRESHOLDS };
    }
    return normalizeSignalThresholds((data as any)?.thresholds || null);
  } catch {
    return { ...DEFAULT_SIGNAL_THRESHOLDS };
  }
}

export async function evaluateOrgProactiveSignals(
  orgId: string,
  userRole: string,
  options?: { module?: SignalModuleScope; entityId?: string; includeAcknowledged?: boolean },
) {
  const isManager = hasAccess('manager', userRole);
  const now = new Date();
  const thresholds = await loadOrgSignalThresholds(orgId);
  const lookaheadDays = Math.max(thresholds.lowOccupancyWindowDays, thresholds.approachingDepartureDays, thresholds.preDeparturePaymentDays, 30);
  const todayKey = toTravelDateKey(now.toISOString(), TRAVEL_TIMEZONE) || now.toISOString().slice(0, 10);
  const lookaheadEndIso = `${addCalendarDays(todayKey, lookaheadDays + 1)}T23:59:59.999Z`;

  const [
    depRes,
    resRes,
    paxRes,
    buildingsRes,
    allocRes,
    pkgHotelsRes,
    flightsRes,
    slotAssignRes,
    roomAssignRes,
    groupsRes,
    waiverRes,
    inqRes,
    quotRes,
    paymentsRes,
    costItemsRes,
    payablesRpcRes,
    statesRes,
  ] = await Promise.all([
    supabaseAdmin
      .from('departures')
      .select('id, org_id, package_id, depart_at, return_at, capacity, booked, status, transport_type, flight_id, document_readiness_required, traveler_requirements, packages(id, name, destination, transport_type, trip_type, traveler_requirements)')
      .eq('org_id', orgId)
      .gte('depart_at', `${todayKey}T00:00:00.000Z`)
      .lte('depart_at', lookaheadEndIso)
      .order('depart_at', { ascending: true })
      .limit(100),
    supabaseAdmin
      .from('reservations')
      .select('id, departure_id, customer_id, customer_name, party_size, total_amount, paid_amount, balance_due, currency, payment_status, status, created_at')
      .eq('org_id', orgId)
      .limit(400),
    supabaseAdmin
      .from('departure_passengers')
      .select('id, departure_id, reservation_id, full_name, seat_number, id_document_type, id_document_number, id_document_expiry, nationality, date_of_birth')
      .eq('org_id', orgId)
      .limit(800),
    supabaseAdmin.from('accommodation_buildings').select('id, departure_id').eq('org_id', orgId),
    supabaseAdmin.from('hotel_allocations').select('id, departure_id').eq('org_id', orgId),
    supabaseAdmin.from('package_hotels').select('id, package_id').eq('org_id', orgId),
    supabaseAdmin.from('departure_flights').select('id, departure_id').eq('org_id', orgId),
    supabaseAdmin.from('departure_room_slot_assignments').select('passenger_id').eq('org_id', orgId),
    supabaseAdmin.from('accommodation_assignments').select('passenger_id').eq('org_id', orgId).not('passenger_id', 'is', null),
    supabaseAdmin
      .from('trip_passenger_groups')
      .select('id, departure_id, members:trip_passenger_group_members(passenger_id)')
      .eq('org_id', orgId),
    supabaseAdmin
      .from('waiver_tokens')
      .select('id, departure_id, passenger_name_snapshot, consumed_at, revoked_at')
      .eq('org_id', orgId)
      .is('consumed_at', null)
      .is('revoked_at', null),
    supabaseAdmin
      .from('inquiries')
      .select('id, contact_name, destination, stage, next_action_at, updated_at')
      .eq('org_id', orgId)
      .in('stage', ['new', 'qualified', 'proposal', 'follow_up'])
      .limit(100),
    supabaseAdmin
      .from('quotations')
      .select('id, title, reference, status, valid_until, sell_total, currency, updated_at')
      .eq('org_id', orgId)
      .in('status', ['draft', 'sent'])
      .limit(100),
    isManager
      ? supabaseAdmin
          .from('payments')
          .select('id, reservation_id, amount, currency, status, due_date, payment_date, created_at')
          .eq('org_id', orgId)
          .limit(600)
      : Promise.resolve({ data: [] as any[], error: null }),
    isManager
      ? supabaseAdmin
          .from('departure_cost_items')
          .select('id, departure_id, confirmation_status')
          .eq('org_id', orgId)
      : Promise.resolve({ data: [] as any[], error: null }),
    isManager
      ? Promise.resolve(
          supabaseAdmin.rpc('supplier_payables_overview', {
            p_org_id: orgId,
            p_supplier_id: null,
            p_status: 'overdue',
            p_offset: 0,
            p_limit: 10,
          }),
        ).catch(() => ({ data: null, error: null }))
      : Promise.resolve({ data: null, error: null }),
    Promise.resolve(
      supabaseAdmin
        .from('ai_signal_states')
        .select('signal_key, status, snoozed_until')
        .eq('org_id', orgId),
    ).catch(() => ({ data: [] as any[], error: null })),
  ]);

  if (depRes.error) throw depRes.error;
  if (resRes.error) throw resRes.error;

  let overduePayables: ProactiveSignalDataset['overduePayables'] = null;
  const rpcData = (payablesRpcRes as any)?.data;
  if (isManager && rpcData && rpcData.orgId === orgId && Number(rpcData.totalCount || 0) > 0) {
    const byCur: Record<string, number> = {};
    for (const c of rpcData.currencies || []) {
      const ov = Number(c.overdue || 0);
      if (ov > 0) byCur[normalizeCurrency(c.currency)] = ov;
    }
    overduePayables = {
      count: Number(rpcData.totalCount || 0),
      byCurrency: byCur,
      items: (rpcData.payables || []).slice(0, 8),
    };
  }

  const rawStates = (statesRes as any)?.error && isMissingTableError((statesRes as any).error) ? [] : (statesRes as any)?.data || [];

  const evaluated = evaluateProactiveSignalsFromData(
    {
      orgId,
      departures: depRes.data || [],
      reservations: resRes.data || [],
      payments: (paymentsRes as any).data || [],
      passengers: paxRes.data || [],
      buildings: buildingsRes.data || [],
      allocations: allocRes.data || [],
      packageHotels: pkgHotelsRes.data || [],
      flightSegments: flightsRes.data || [],
      slotAssignments: slotAssignRes.data || [],
      roomAssignments: roomAssignRes.data || [],
      passengerGroups: groupsRes.data || [],
      waivers: waiverRes.data || [],
      costItems: (costItemsRes as any).data || [],
      inquiries: inqRes.data || [],
      quotations: quotRes.data || [],
      overduePayables,
      signalStates: rawStates,
      thresholds,
      now,
    },
    userRole,
  );

  let filtered = evaluated.signals;
  if (options?.module && options.module !== 'dashboard') {
    filtered = filtered.filter(
      (s) => s.moduleScope === options.module || s.moduleScopes.includes(options.module!),
    );
  }
  if (options?.entityId) {
    const eid = options.entityId;
    filtered = filtered.filter((s) => {
      if (s.entityRefs.some((ref) => ref.id === eid)) return true;
      const evItems = Array.isArray(s.evidence?.items) ? s.evidence.items : [];
      return evItems.some(
        (item: any) =>
          item?.id === eid ||
          item?.departureId === eid ||
          item?.reservationId === eid ||
          item?.inquiryId === eid ||
          item?.quotationId === eid,
      );
    });
  }

  const activeOnly = options?.includeAcknowledged ? filtered : filtered.filter((s) => s.resolutionStatus === 'open');

  return {
    generatedAt: evaluated.generatedAt,
    todayKey: evaluated.todayKey,
    thresholds: evaluated.thresholds,
    signals: activeOnly,
    allSignals: filtered,
    legacyMetrics: evaluated.legacyMetrics,
    summary: {
      totalActive: filtered.filter((s) => s.resolutionStatus === 'open').length,
      totalAcknowledgedOrSnoozed: filtered.filter((s) => s.resolutionStatus === 'acknowledged' || s.resolutionStatus === 'snoozed').length,
      criticalCount: activeOnly.filter((s) => s.severity === 'critical' || s.severity === 'high').length,
    },
  };
}
