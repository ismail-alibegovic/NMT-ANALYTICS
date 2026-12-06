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
import { runAuthorizedReadOnlyTools } from '../lib/aiToolRegistry';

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
  });
});
