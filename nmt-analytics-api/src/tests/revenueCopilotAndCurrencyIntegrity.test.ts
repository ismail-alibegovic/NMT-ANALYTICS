import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const mockFrom = vi.fn();
let currentRole = 'manager';
let currentOrgId = 'org-alpha';

vi.mock('../lib/supabase', () => ({
  supabaseAdmin: {
    from: (...args: any[]) => mockFrom(...args),
  },
  handleSupabaseError: vi.fn((res: any, err: any) => res.status(500).json({ error: err?.message || 'db error' })),
}));

vi.mock('../middleware/authenticateToken', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', role: currentRole };
    next();
  },
}));

vi.mock('../middleware/requireOrgContext', () => ({
  requireOrgContext: (req: any, _res: any, next: any) => {
    req.orgId = currentOrgId;
    next();
  },
}));

vi.mock('../middleware/requireModule', () => ({
  requireModule: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../middleware/requireAiEntitlement', () => ({
  requireAiEntitlement: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../lib/aiProviderService', () => ({
  executeOrgAiCompletion: vi.fn(),
  executeOrgAiCompletionStream: vi.fn(),
  parseEncryptedCustomHeaders: () => undefined,
  resolveActiveAiProvider: vi.fn(),
}));

vi.mock('../lib/secretVault', () => ({
  decryptSecret: (val: string) => val,
}));

import aiRouter from '../routes/ai';
import analyticsRouter from '../routes/analytics';
import reportsRouter from '../routes/reports';
import installmentsRouter from '../routes/installments';
import { runAuthorizedReadOnlyTools } from '../lib/aiToolRegistry';
import { resolveAuthorizedPageContext } from '../lib/aiContextResolver';

function createPaymentsQueryChain(rows: any[], eqCalls: Array<[string, any]>) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn((col: string, val: any) => {
      eqCalls.push([col, val]);
      return chain;
    }),
    gte: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    then: (resolve: any, reject?: any) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
  };
  return chain;
}

describe('Revenue Copilot authorization & multi-currency financial integrity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentRole = 'manager';
    currentOrgId = 'org-alpha';
  });

  describe('Role-based authorization & tenant isolation', () => {
    it('rejects viewer and agent roles on /api/ai/revenue-down, /api/ai/occupancy, /api/ai/recommend-packages, and /api/ai/signals', async () => {
      const app = express();
      app.use('/api', aiRouter);

      for (const role of ['viewer', 'agent']) {
        currentRole = role;
        const rev = await request(app).get('/api/ai/revenue-down?from=2026-02-01&to=2026-02-28');
        const occ = await request(app).get('/api/ai/occupancy');
        const rec = await request(app).get('/api/ai/recommend-packages');
        const sig = await request(app).get('/api/ai/signals');

        expect(rev.status).toBe(403);
        expect(occ.status).toBe(403);
        expect(rec.status).toBe(403);
        expect(sig.status).toBe(403);
      }
    });

    it('filters /api/ai/tools by caller role so agents do not receive manager-only financial tools', async () => {
      const app = express();
      app.use('/api', aiRouter);

      currentRole = 'agent';
      const agentRes = await request(app).get('/api/ai/tools');
      expect(agentRes.status).toBe(200);
      const agentToolNames = agentRes.body.tools.map((t: any) => t.name);
      expect(agentToolNames).not.toContain('search_open_balances');
      expect(agentToolNames).not.toContain('get_financial_summary');
      expect(agentToolNames).toContain('search_customers');

      currentRole = 'manager';
      const managerRes = await request(app).get('/api/ai/tools');
      expect(managerRes.status).toBe(200);
      const managerToolNames = managerRes.body.tools.map((t: any) => t.name);
      expect(managerToolNames).toContain('search_open_balances');
      expect(managerToolNames).toContain('get_financial_summary');
    });

    it('runAuthorizedReadOnlyTools strictly enforces viewer, agent, and manager role boundaries', async () => {
      mockFrom.mockImplementation(() => {
        const chain: any = {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          neq: vi.fn(() => chain),
          in: vi.fn(() => chain),
          is: vi.fn(() => chain),
          gt: vi.fn(() => chain),
          gte: vi.fn(() => chain),
          order: vi.fn(() => chain),
          limit: vi.fn(() => chain),
          then: (resolve: any, reject?: any) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
        };
        return chain;
      });

      const viewerTools = await runAuthorizedReadOnlyTools('org-alpha', 'viewer');
      expect(Object.keys(viewerTools)).toEqual(['search_academy_docs']);

      const agentTools = await runAuthorizedReadOnlyTools('org-alpha', 'agent');
      expect(agentTools).not.toHaveProperty('search_open_balances');
      expect(agentTools).not.toHaveProperty('get_financial_summary');
      expect(agentTools).toHaveProperty('search_customers');

      const managerTools = await runAuthorizedReadOnlyTools('org-alpha', 'manager');
      expect(managerTools).toHaveProperty('search_open_balances');
      expect(managerTools).toHaveProperty('get_financial_summary');
    });

    it('get_financial_summary queries canonical payments and supplier_payables without nonexistent columns and separates currencies', async () => {
      const selectedColsByTable: Record<string, string> = {};
      const paymentRows = [
        { amount: 1200.5, currency: 'BAM', status: 'succeeded' },
        { amount: 200.25, currency: 'BAM', status: 'refunded' },
        { amount: 500, currency: 'EUR', status: 'succeeded' },
      ];
      const payableRows = [
        { id: 'pay-1', amount: 800, currency: 'BAM', cancelled_at: null },
        { id: 'pay-2', amount: 300, currency: 'EUR', cancelled_at: null },
      ];
      const entryRows = [
        { payable_id: 'pay-1', amount: 250 },
        { payable_id: 'pay-1', amount: -50 },
      ];

      mockFrom.mockImplementation((table: string) => {
        const chain: any = {
          select: vi.fn((cols: string) => {
            selectedColsByTable[table] = cols;
            return chain;
          }),
          eq: vi.fn(() => chain),
          neq: vi.fn(() => chain),
          in: vi.fn(() => chain),
          is: vi.fn(() => chain),
          gt: vi.fn(() => chain),
          gte: vi.fn(() => chain),
          order: vi.fn(() => chain),
          limit: vi.fn(() => chain),
          then: (resolve: any, reject?: any) => {
            const data =
              table === 'payments'
                ? paymentRows
                : table === 'supplier_payables'
                  ? payableRows
                  : table === 'supplier_payable_entries'
                    ? entryRows
                    : [];
            return Promise.resolve({ data, error: null }).then(resolve, reject);
          },
        };
        return chain;
      });

      const managerTools = await runAuthorizedReadOnlyTools('org-alpha', 'manager');
      expect(selectedColsByTable.payments).not.toContain('payment_type');
      expect(selectedColsByTable.supplier_payables).toContain('cancelled_at');
      expect(managerTools.get_financial_summary).toEqual({
        receivedByCurrency: { BAM: 1200.5, EUR: 500 },
        refundsByCurrency: { BAM: 200.25 },
        unpaidSupplierObligationsByCurrency: { BAM: 600, EUR: 300 },
      });
    });

    it('scopes /api/ai/revenue-down strictly to authenticated req.orgId even if query contains another org_id', async () => {
      const eqCalls: Array<[string, any]> = [];
      mockFrom.mockImplementation(() => createPaymentsQueryChain([], eqCalls));

      const app = express();
      app.use('/api', aiRouter);
      currentRole = 'director';
      currentOrgId = 'org-auth-only';

      const res = await request(app).get('/api/ai/revenue-down?from=2026-02-01&to=2026-02-28&org_id=org-other-tenant');
      expect(res.status).toBe(200);
      const orgFilters = eqCalls.filter(([col]) => col === 'org_id').map(([, val]) => val);
      expect(orgFilters.length).toBeGreaterThan(0);
      expect(orgFilters.every((val) => val === 'org-auth-only')).toBe(true);
    });
  });

  describe('Multi-currency financial integrity', () => {
    it('/api/ai/revenue-down never silently combines BAM and EUR without a currency filter and exposes per-currency breakdown', async () => {
      const currentRows = [
        { amount: 1000, status: 'succeeded', currency: 'BAM' },
        { amount: 500, status: 'succeeded', currency: 'EUR' },
      ];
      const previousRows = [
        { amount: 1500, status: 'succeeded', currency: 'BAM' },
        { amount: 400, status: 'succeeded', currency: 'EUR' },
      ];

      let callIndex = 0;
      mockFrom.mockImplementation(() => {
        const rows = callIndex++ === 0 ? currentRows : previousRows;
        return createPaymentsQueryChain(rows, []);
      });

      const app = express();
      app.use('/api', aiRouter);
      currentRole = 'manager';

      const res = await request(app).get('/api/ai/revenue-down?from=2026-02-01&to=2026-02-28');
      expect(res.status).toBe(200);
      expect(res.body.multiCurrency).toBe(true);
      expect(res.body.currency).toBeNull();
      expect(res.body.availableCurrencies).toEqual(['BAM', 'EUR']);
      // Scalar monetary totals MUST be null when mixed currencies exist without a filter
      expect(res.body.metrics.revenue_current).toBeNull();
      expect(res.body.metrics.revenue_previous).toBeNull();
      expect(res.body.metrics.avg_payment_current).toBeNull();

      // Per-currency breakdown preserves exact currency-specific totals
      const bam = res.body.byCurrency.find((c: any) => c.currency === 'BAM');
      const eur = res.body.byCurrency.find((c: any) => c.currency === 'EUR');
      expect(bam.metrics.revenue_current).toBe(1000);
      expect(bam.metrics.revenue_previous).toBe(1500);
      expect(eur.metrics.revenue_current).toBe(500);
      expect(eur.metrics.revenue_previous).toBe(400);
      expect(bam.signals.some((s: any) => s.key === 'revenue_drop')).toBe(true);
      expect(eur.signals.some((s: any) => s.key === 'revenue_drop')).toBe(false);
    });

    it('/api/ai/revenue-down filters accurately when currency query parameter is provided', async () => {
      const currentRows = [
        { amount: 1000, status: 'succeeded', currency: 'BAM' },
        { amount: 500, status: 'succeeded', currency: 'EUR' },
      ];
      const previousRows = [
        { amount: 1500, status: 'succeeded', currency: 'BAM' },
        { amount: 400, status: 'succeeded', currency: 'EUR' },
      ];

      let callIndex = 0;
      mockFrom.mockImplementation(() => {
        const rows = callIndex++ === 0 ? currentRows : previousRows;
        return createPaymentsQueryChain(rows, []);
      });

      const app = express();
      app.use('/api', aiRouter);
      currentRole = 'manager';

      const res = await request(app).get('/api/ai/revenue-down?from=2026-02-01&to=2026-02-28&currency=EUR');
      expect(res.status).toBe(200);
      expect(res.body.multiCurrency).toBe(false);
      expect(res.body.currency).toBe('EUR');
      expect(res.body.metrics.revenue_current).toBe(500);
      expect(res.body.metrics.revenue_previous).toBe(400);
      expect(res.body.metrics.revenue_change_pct).toBe(25);
      expect(res.body.metrics.payment_count_current).toBe(1);
    });

    it('/api/analytics/payment-status never silently sums mixed currencies without filter and separates byCurrency', async () => {
      const rows = [
        { status: 'succeeded', amount: 200.5, currency: 'BAM' },
        { status: 'succeeded', amount: 100.25, currency: 'EUR' },
        { status: 'pending', amount: 50, currency: 'EUR' },
      ];

      mockFrom.mockImplementation(() => createPaymentsQueryChain(rows, []));

      const app = express();
      app.use('/api', analyticsRouter);
      currentRole = 'manager';

      const mixed = await request(app).get('/api/analytics/payment-status');
      expect(mixed.status).toBe(200);
      expect(mixed.body.multiCurrency).toBe(true);
      expect(mixed.body.currency).toBeNull();
      expect(mixed.body.availableCurrencies).toEqual(['BAM', 'EUR']);
      expect(mixed.body.totalAmount).toBeNull();
      expect(mixed.body.breakdown.succeeded.total).toBeNull();
      expect(mixed.body.breakdown.succeeded.count).toBe(2);

      const bam = mixed.body.byCurrency.find((c: any) => c.currency === 'BAM');
      const eur = mixed.body.byCurrency.find((c: any) => c.currency === 'EUR');
      expect(bam.totalAmount).toBe(200.5);
      expect(eur.totalAmount).toBe(150.25);

      const filtered = await request(app).get('/api/analytics/payment-status?currency=EUR');
      expect(filtered.status).toBe(200);
      expect(filtered.body.multiCurrency).toBe(false);
      expect(filtered.body.currency).toBe('EUR');
      expect(filtered.body.totalAmount).toBe(150.25);
      expect(filtered.body.breakdown.succeeded.total).toBe(100.25);
      expect(filtered.body.breakdown.pending.total).toBe(50);
    });

    it('/api/reports/export/transactions.csv and reservations.csv filter accurately by ?currency=', async () => {
      const txRows = [
        { id: 'tx-1', amount: 150, currency: 'BAM', type: 'payment', note: 'BAM row', occurred_at: '2026-02-10T10:00:00Z', created_at: '2026-02-10T10:00:00Z' },
        { id: 'tx-2', amount: 250, currency: 'EUR', type: 'payment', note: 'EUR row', occurred_at: '2026-02-11T10:00:00Z', created_at: '2026-02-11T10:00:00Z' },
      ];
      const resRows = [
        { id: 'res-1', customer_name: 'Amina', customer_phone: '111', party_size: 2, reservation_at: '2026-02-10T10:00:00Z', status: 'confirmed', total_amount: 900, currency: 'BAM', created_at: '2026-02-10T10:00:00Z' },
        { id: 'res-2', customer_name: 'Marko', customer_phone: '222', party_size: 1, reservation_at: '2026-02-11T10:00:00Z', status: 'confirmed', total_amount: 500, currency: 'EUR', created_at: '2026-02-11T10:00:00Z' },
      ];

      mockFrom.mockImplementation((table: string) => {
        const rows = table === 'transactions' ? txRows : resRows;
        const chain: any = {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          gte: vi.fn(() => chain),
          lte: vi.fn(() => chain),
          order: vi.fn(() => chain),
          then: (resolve: any, reject?: any) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
        };
        return chain;
      });

      const app = express();
      app.use('/api', reportsRouter);
      currentRole = 'manager';

      const txCsv = await request(app).get('/api/reports/export/transactions.csv?currency=EUR');
      expect(txCsv.status).toBe(200);
      expect(txCsv.text).toContain('tx-2');
      expect(txCsv.text).not.toContain('tx-1');

      const resCsv = await request(app).get('/api/reports/export/reservations.csv?currency=EUR');
      expect(resCsv.status).toBe(200);
      expect(resCsv.text).toContain('res-2');
      expect(resCsv.text).not.toContain('res-1');
    });

    it('/api/reservations/:id/installments computes cent-accurate totals and refuses silent cross-currency summation', async () => {
      const reservationRow = {
        id: 'res-inst-1',
        total_amount: 1000,
        paid_amount: 333.33,
        balance_due: 666.67,
        currency: 'EUR',
        assigned_to: 'user-1',
      };
      let installmentRows: any[] = [
        { id: 'p-1', installment_number: 1, amount: 333.33, currency: 'EUR', status: 'succeeded', payment_date: '2026-02-01', due_date: '2026-02-01', remaining_after: 666.67, created_at: '2026-01-01T00:00:00Z' },
        { id: 'p-2', installment_number: 2, amount: 333.33, currency: 'EUR', status: 'pending', payment_date: null, due_date: '2099-03-01', remaining_after: 333.34, created_at: '2026-01-01T00:00:00Z' },
        { id: 'p-3', installment_number: 3, amount: 333.34, currency: 'EUR', status: 'pending', payment_date: null, due_date: '2099-04-01', remaining_after: 0, created_at: '2026-01-01T00:00:00Z' },
      ];

      mockFrom.mockImplementation((table: string) => {
        const chain: any = {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          not: vi.fn(() => chain),
          order: vi.fn(() => chain),
          single: vi.fn(async () => ({ data: reservationRow, error: null })),
          then: (resolve: any, reject?: any) =>
            Promise.resolve({ data: table === 'payments' ? installmentRows : [reservationRow], error: null }).then(resolve, reject),
        };
        return chain;
      });

      const app = express();
      app.use('/api', installmentsRouter);
      currentRole = 'agent';

      const singleCur = await request(app).get('/api/reservations/res-inst-1/installments');
      expect(singleCur.status).toBe(200);
      expect(singleCur.body.summary).toMatchObject({
        multiCurrency: false,
        availableCurrencies: ['EUR'],
        totalScheduled: 1000,
        paidScheduled: 333.33,
        outstandingScheduled: 666.67,
        overdueCount: 0,
      });

      installmentRows = [
        { id: 'p-1', installment_number: 1, amount: 500, currency: 'BAM', status: 'succeeded', payment_date: '2026-02-01', due_date: '2026-02-01', remaining_after: 500, created_at: '2026-01-01T00:00:00Z' },
        { id: 'p-2', installment_number: 2, amount: 250, currency: 'EUR', status: 'pending', payment_date: null, due_date: '2099-03-01', remaining_after: 0, created_at: '2026-01-01T00:00:00Z' },
      ];

      const mixedCur = await request(app).get('/api/reservations/res-inst-1/installments');
      expect(mixedCur.status).toBe(200);
      expect(mixedCur.body.summary.multiCurrency).toBe(true);
      expect(mixedCur.body.summary.totalScheduled).toBeNull();
      expect(mixedCur.body.summary.paidScheduled).toBeNull();
      expect(mixedCur.body.summary.outstandingScheduled).toBeNull();
      expect(mixedCur.body.summary.byCurrency).toEqual([
        { currency: 'BAM', totalScheduled: 500, paidScheduled: 500, outstandingScheduled: 0 },
        { currency: 'EUR', totalScheduled: 250, paidScheduled: 0, outstandingScheduled: 250 },
      ]);
    });
  });

  describe('Canonical schema alignment in AI context resolver', () => {
    it('resolveAuthorizedPageContext queries canonical hotels, hotel_rooms, and hotel_allocations columns', async () => {
      const hotelId = '11111111-1111-4111-8111-111111111111';
      const selectedCols: Record<string, string> = {};
      const hotelRecord = {
        id: hotelId,
        name: 'Hotel Dubrovnik',
        destination: 'Dubrovnik',
        country: 'HR',
        stars: 4,
        total_rooms: 50,
        hotel_rooms: [{ id: 'room-1', room_type: 'Double', total: 20, available: 12, capacity: 2 }],
        hotel_allocations: [{ id: 'alloc-1', departure_id: 'dep-1', rooms_reserved: 8, check_in: '2026-07-01', check_out: '2026-07-05' }],
      };

      mockFrom.mockImplementation((table: string) => {
        const chain: any = {
          select: vi.fn((cols: string) => {
            selectedCols[table] = cols;
            return chain;
          }),
          eq: vi.fn(() => chain),
          maybeSingle: vi.fn(async () => ({ data: hotelRecord, error: null })),
        };
        return chain;
      });

      const result = await resolveAuthorizedPageContext('org-alpha', 'manager', {
        route: `/operations/hotels/${hotelId}`,
        entityType: 'hotel',
        entityId: hotelId,
      });

      expect(selectedCols.hotels).toContain('destination');
      expect(selectedCols.hotels).toContain('hotel_rooms(id, room_type, total, available, capacity)');
      expect(selectedCols.hotels).toContain('hotel_allocations(id, departure_id, rooms_reserved, check_in, check_out)');
      expect(selectedCols.hotels).not.toMatch(/\bcity\b/);
      expect(selectedCols.hotels).not.toContain('total_rooms)');
      expect(selectedCols.hotels).not.toContain('allocated_rooms');
      expect(result.resolvedContext.entityLabel).toBe('Hotel Dubrovnik');
      expect(result.focusedData?.hotel).toEqual(hotelRecord);
    });

    it('resolveAuthorizedPageContext queries canonical itineraries columns without nonexistent duration_days', async () => {
      const itineraryId = '22222222-2222-4222-8222-222222222222';
      const selectedCols: Record<string, string> = {};
      const itineraryRecord = {
        id: itineraryId,
        title: 'Adriatic Explorer',
        destination: 'Split',
        status: 'confirmed',
        travel_start: '2026-08-10',
        travel_end: '2026-08-17',
        travelers: 24,
        currency: 'EUR',
      };

      mockFrom.mockImplementation((table: string) => {
        const chain: any = {
          select: vi.fn((cols: string) => {
            selectedCols[table] = cols;
            return chain;
          }),
          eq: vi.fn(() => chain),
          maybeSingle: vi.fn(async () => ({ data: itineraryRecord, error: null })),
        };
        return chain;
      });

      const result = await resolveAuthorizedPageContext('org-alpha', 'agent', {
        route: `/itineraries/${itineraryId}`,
        entityType: 'itinerary',
        entityId: itineraryId,
      });

      expect(selectedCols.itineraries).toContain('travel_start');
      expect(selectedCols.itineraries).toContain('travel_end');
      expect(selectedCols.itineraries).toContain('travelers');
      expect(selectedCols.itineraries).toContain('currency');
      expect(selectedCols.itineraries).not.toContain('duration_days');
      expect(result.resolvedContext.entityLabel).toBe('Adriatic Explorer');
      expect(result.focusedData?.itinerary).toEqual(itineraryRecord);
    });
  });
});
