import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const mockFrom = vi.fn();
const mockLogAction = vi.fn((..._args: any[]) => Promise.resolve());
let currentRole = 'agent';
let currentUserId = '11111111-1111-4111-8111-111111111111';
let currentOrgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

vi.mock('../lib/supabase', () => ({
  supabaseAdmin: {
    from: (...args: any[]) => mockFrom(...args),
  },
  handleSupabaseError: vi.fn((res: any, err: any) => res.status(500).json({ error: err?.message || 'db error' })),
}));

vi.mock('../middleware/authenticateToken', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: currentUserId, role: currentRole };
    next();
  },
}));

vi.mock('../middleware/requireOrgContext', () => ({
  requireOrgContext: (req: any, _res: any, next: any) => {
    req.orgId = currentOrgId;
    next();
  },
}));

vi.mock('../middleware/requireAiEntitlement', () => ({
  requireAiEntitlement: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../middleware/requireModule', () => ({
  requireModule: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../middleware/auditLogger', () => ({
  auditLog: () => (_req: any, _res: any, next: any) => next(),
  logAuditEntry: (...args: any[]) => mockLogAction(...args),
}));

import { buildVerifiedRichCards, resolveAuthorizedPageContext } from '../lib/aiContextResolver';
import aiConversationsRouter from '../routes/aiConversations';
import aiRouter from '../routes/ai';

describe('M10 Embedded AI Context, Rich Cards & Private Conversations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentRole = 'agent';
    currentUserId = '11111111-1111-4111-8111-111111111111';
    currentOrgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  });

  it('resolves customer context with financial open balance only for manager+ and filters selected cols for agent', async () => {
    const custUuid = '22222222-2222-4222-8222-222222222222';
    let capturedReservationSelect = '';

    mockFrom.mockImplementation((table: string) => {
      const chain: any = {
        select: vi.fn((cols: string) => {
          if (table === 'reservations') capturedReservationSelect = cols;
          return chain;
        }),
        eq: vi.fn(() => chain),
        neq: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(async () => ({
          data: [
            {
              id: '33333333-3333-4333-8333-333333333333',
              status: 'confirmed',
              party_size: 2,
              balance_due: 450,
              currency: 'BAM',
              departures: { packages: { name: 'Istanbul Proljeće' } },
            },
          ],
          error: null,
        })),
        maybeSingle: vi.fn(async () => ({
          data: { id: custUuid, full_name: 'Amira Kovač', phone: '+38761000111', email: 'amira@example.com' },
          error: null,
        })),
      };
      return chain;
    });

    const agentCtx = await resolveAuthorizedPageContext(currentOrgId, 'agent', {
      module: 'customers',
      route: `/customers/${custUuid}`,
      entityType: 'customer',
      entityId: custUuid,
    });
    expect(agentCtx.resolvedContext.entityLabel).toBe('Amira Kovač');
    expect(agentCtx.focusedData?.openBalanceByCurrency).toBeUndefined();
    expect(capturedReservationSelect).not.toContain('balance_due');
    expect(agentCtx.entityRefs['/reservations/33333333-3333-4333-8333-333333333333']).toBeUndefined();

    const mgrCtx = await resolveAuthorizedPageContext(currentOrgId, 'manager', {
      module: 'customers',
      route: `/customers/${custUuid}`,
      entityType: 'customer',
      entityId: custUuid,
    });
    expect(mgrCtx.focusedData?.openBalanceByCurrency).toEqual({ BAM: 450 });
    expect(capturedReservationSelect).toContain('balance_due');
    expect(mgrCtx.entityRefs['/reservations/33333333-3333-4333-8333-333333333333']).toBeDefined();
  });

  it('rejects cross-tenant entity lookup cleanly when record belongs to another org', async () => {
    const depUuid = '44444444-4444-4444-8444-444444444444';
    mockFrom.mockImplementation(() => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn((col: string, val: string) => {
          if (col === 'org_id' && val !== 'other-org') chain._empty = true;
          return chain;
        }),
        neq: vi.fn(() => chain),
        limit: vi.fn(async () => ({ data: [], error: null })),
        maybeSingle: vi.fn(async () => ({ data: chain._empty ? null : { id: depUuid }, error: null })),
      };
      return chain;
    });

    const res = await resolveAuthorizedPageContext(currentOrgId, 'manager', {
      module: 'departures',
      route: `/departures/${depUuid}`,
      entityType: 'departure',
      entityId: depUuid,
    });
    expect(res.focusedData).toBeNull();
    expect(res.resolvedContext.entityLabel).toBeNull();
    expect(res.entityRefs).toEqual({});
  });

  it('buildVerifiedRichCards never emits financial cards for agent role', () => {
    const toolData = {
      search_open_balances: {
        openBalanceCount: 1,
        totalOpenByCurrency: { BAM: 300 },
        items: [{ id: 'res-1', customerName: 'Haris', balanceDue: 300, currency: 'BAM', route: '/reservations/res-1' }],
      },
      get_financial_summary: {
        receivedByCurrency: { BAM: 1200 },
        refundsByCurrency: {},
        unpaidSupplierObligationsByCurrency: { EUR: 500 },
      },
      search_departures_capacity: {
        departures: [
          {
            id: 'dep-1',
            packageName: 'Dubrovnik NYE',
            departAt: '2026-12-30',
            capacity: 40,
            booked: 25,
            availableSeats: 15,
            route: '/departures/dep-1',
          },
        ],
      },
    };

    const agentCards = buildVerifiedRichCards(
      'agent',
      'Show departures capacity and open balances revenue',
      { module: 'payments', route: '/payments', entityType: null, entityId: null, entityLabel: null, selectedCount: 0, filters: {} },
      null,
      toolData,
    );
    expect(agentCards.some((c) => c.type === 'balance_table' || c.type === 'financial_summary')).toBe(false);
    expect(agentCards.some((c) => c.type === 'departure_capacity')).toBe(true);

    const mgrCards = buildVerifiedRichCards(
      'manager',
      'Show open balances and revenue obligations',
      { module: 'payments', route: '/payments', entityType: null, entityId: null, entityLabel: null, selectedCount: 0, filters: {} },
      null,
      toolData,
    );
    expect(mgrCards.some((c) => c.type === 'balance_table')).toBe(true);
    expect(mgrCards.some((c) => c.type === 'financial_summary')).toBe(true);
  });

  it('enforces per-user + org privacy on GET/DELETE /api/ai/conversations and gracefully handles missing table', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiConversationsRouter);

    const convUuid = '55555555-5555-4555-8555-555555555555';
    let ownerUser = currentUserId;
    let ownerOrg = currentOrgId;

    mockFrom.mockImplementation((table: string) => {
      const chain: any = {
        _filters: {} as Record<string, any>,
        select: vi.fn(() => chain),
        eq: vi.fn((col: string, val: any) => {
          chain._filters[col] = val;
          return chain;
        }),
        gt: vi.fn(() => chain),
        in: vi.fn(() => chain),
        order: vi.fn(() => chain),
        delete: vi.fn(() => chain),
        limit: vi.fn(async () => {
          if (table === 'ai_messages') {
            return {
              data: [{ id: 'msg-1', role: 'user', content: 'Hello AI', structured_cards: [], entity_refs: {}, created_at: '2026-11-30T10:00:00Z' }],
              error: null,
            };
          }
          return {
            data: [{ id: convUuid, title: 'Dubrovnik plan', module: 'packages' }],
            error: null,
          };
        }),
        maybeSingle: vi.fn(async () => {
          const matchesUser = chain._filters.user_id === ownerUser && chain._filters.org_id === ownerOrg;
          return {
            data: matchesUser ? { id: convUuid, title: 'Dubrovnik plan' } : null,
            error: null,
          };
        }),
      };
      return chain;
    });

    const listRes = await request(app).get('/api/ai/conversations');
    expect(listRes.status).toBe(200);
    expect(listRes.body.conversations).toHaveLength(1);

    const detailRes = await request(app).get(`/api/ai/conversations/${convUuid}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.messages).toHaveLength(1);

    // Different user in the same org receives 404
    currentUserId = '99999999-9999-4999-8999-999999999999';
    const otherUserRes = await request(app).get(`/api/ai/conversations/${convUuid}`);
    expect(otherUserRes.status).toBe(404);

    // Owner can delete cleanly with audit log
    currentUserId = ownerUser;
    const delRes = await request(app).delete(`/api/ai/conversations/${convUuid}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);
    expect(mockLogAction).toHaveBeenCalled();

    // Missing table error degrades gracefully to empty list
    mockFrom.mockImplementationOnce(() => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        gt: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(async () => ({ data: null, error: { code: '42P01', message: 'relation "public.ai_conversations" does not exist' } })),
      };
      return chain;
    });
    const missingRes = await request(app).get('/api/ai/conversations');
    expect(missingRes.status).toBe(200);
    expect(missingRes.body.conversations).toEqual([]);
    expect(missingRes.body.persistenceAvailable).toBe(false);
  });

  it('GET /api/ai/signals returns category metadata alongside all 5 deterministic signals', async () => {
    const app = express();
    app.use('/api', aiRouter);
    currentRole = 'manager';

    mockFrom.mockImplementation(() => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        neq: vi.fn(() => chain),
        in: vi.fn(() => chain),
        gte: vi.fn(() => chain),
        lte: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(async () => ({ data: [], error: null })),
      };
      return chain;
    });

    const res = await request(app).get('/api/ai/signals');
    expect(res.status).toBe(200);
    expect(res.body.signals).toHaveLength(5);
    expect(res.body.signals.every((s: any) => typeof s.category === 'string')).toBe(true);
  });
});
