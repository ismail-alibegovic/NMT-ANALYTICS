import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const mockFrom = vi.fn();
const mockExecuteCompletion = vi.fn();
const mockLogAction = vi.fn((..._args: any[]) => Promise.resolve());
let currentRole = 'agent';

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
    req.orgId = 'org-test-1';
    next();
  },
}));

vi.mock('../middleware/requireModule', () => ({
  requireModule: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../middleware/requireAiEntitlement', () => ({
  requireAiEntitlement: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../middleware/auditLogger', () => ({
  auditLog: () => (_req: any, _res: any, next: any) => next(),
  logAuditEntry: (...args: any[]) => mockLogAction(...args),
}));

vi.mock('../lib/aiProviderService', () => ({
  executeOrgAiCompletion: (...args: any[]) => mockExecuteCompletion(...args),
  parseEncryptedCustomHeaders: () => undefined,
}));

vi.mock('../lib/secretVault', () => ({
  decryptSecret: (val: string) => val,
}));

vi.mock('../lib/departureAccommodation', () => ({
  materializeDepartureAccommodationFromPackage: vi.fn(() => Promise.resolve()),
}));

vi.mock('../lib/packageCostSnapshots', () => ({
  materializeDepartureCostsFromPackage: vi.fn(() => Promise.resolve()),
}));

import aiRouter, { buildVerifiedEntityRefs } from '../routes/ai';

function setupSnapshotMocks() {
  mockFrom.mockImplementation((table: string) => {
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      neq: vi.fn(() => chain),
      gte: vi.fn(() => chain),
      gt: vi.fn(() => chain),
      ilike: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(async () => {
        if (table === 'departures') {
          return {
            data: [{ id: 'dep-1', depart_at: '2026-12-01', capacity: 40, status: 'scheduled', packages: { name: 'Istanbul', destination: 'Turkey' } }],
            error: null,
          };
        }
        if (table === 'reservations') {
          return {
            data: [{ id: 'res-1', customer_name: 'Amira K.', balance_due: 300, currency: 'BAM', status: 'confirmed' }],
            error: null,
          };
        }
        return { data: [], error: null };
      }),
    };
    return chain;
  });
}

describe('M7 + Unified Travline AI Assistant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentRole = 'agent';
    setupSnapshotMocks();
  });

  it('rejects viewer role with 403', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiRouter);
    currentRole = 'viewer';

    const res = await request(app).post('/api/ai/assistant').send({ question: 'How many departures?', locale: 'en' });
    expect(res.status).toBe(403);
  });

  it('returns 503 NO_ACTIVE_AI_PROVIDER when no provider is configured', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiRouter);
    mockExecuteCompletion.mockRejectedValueOnce(new Error('NO_ACTIVE_AI_PROVIDER'));

    const res = await request(app).post('/api/ai/assistant').send({ question: 'Upcoming departures?', locale: 'en' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('NO_ACTIVE_AI_PROVIDER');
  });

  it('redacts financialSummary and reservation entityRefs for agent while preserving them for manager', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiRouter);
    mockExecuteCompletion.mockResolvedValue({
      text: 'Grounded answer',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      usage: { promptTokens: 50, completionTokens: 15, totalTokens: 65 },
      latencyMs: 120,
    });

    currentRole = 'agent';
    const agentRes = await request(app).post('/api/ai/assistant').send({ question: 'Status?', locale: 'en' });
    expect(agentRes.status).toBe(200);
    expect(agentRes.body.roleScope).toBe('operational');
    expect(agentRes.body.entityRefs['/departures/dep-1']).toBeDefined();
    expect(agentRes.body.entityRefs['/reservations/res-1']).toBeUndefined();
    expect(mockExecuteCompletion.mock.calls[0][3].messages[0].content).not.toContain('totalOpenBalanceByCurrency');

    currentRole = 'manager';
    const mgrRes = await request(app).post('/api/ai/assistant').send({ question: 'Open balances?', locale: 'en' });
    expect(mgrRes.status).toBe(200);
    expect(mgrRes.body.roleScope).toBe('full_financial');
    expect(mgrRes.body.entityRefs['/reservations/res-1']).toBeDefined();
    expect(mockExecuteCompletion.mock.calls[1][3].messages[0].content).toContain('totalOpenBalanceByCurrency');
  });

  it('blocks high-risk autonomous delete/refund/email intents in chat with mode=unsupported', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiRouter);
    currentRole = 'manager';

    const res = await request(app).post('/api/ai/assistant').send({
      question: 'Delete reservation 123 and send refund email immediately',
      locale: 'en',
    });

    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('unsupported');
    expect(mockExecuteCompletion).not.toHaveBeenCalled();
  });

  it('denies agent role from creating a package draft directly from chat without executing completion', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiRouter);
    currentRole = 'agent';

    const res = await request(app).post('/api/ai/assistant').send({
      question: 'Create package draft for Dubrovnik 299 BAM',
      locale: 'en',
    });

    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('unsupported');
    expect(res.body.provider).toBe('rbac_guard');
    expect(mockExecuteCompletion).not.toHaveBeenCalled();
  });

  it('creates an inline Dubrovnik proposal (mode=proposal) and conversationally updates it (mode=proposal_updated)', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiRouter);
    currentRole = 'manager';

    const proposalUuid = '11111111-1111-4111-8111-111111111111';
    let storedProposal: any = {
      id: proposalUuid,
      org_id: 'org-test-1',
      action_type: 'create_package_draft',
      status: 'draft',
      proposed_payload: {
        name: 'Dubrovnik (30.12.2026 – 05.01.2027)',
        destination: 'Dubrovnik',
        startDate: '2026-12-30',
        endDate: '2027-01-05',
        durationDays: 6,
        basePrice: 299,
        currency: 'BAM',
        maxParticipants: 30,
        transportType: 'flight',
      },
      edited_payload: null,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    };

    mockFrom.mockImplementation((table: string) => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        insert: vi.fn((row: any) => {
          if (table === 'ai_action_proposals') {
            storedProposal = { ...storedProposal, proposed_payload: row.proposed_payload, missing_fields: row.missing_fields };
          }
          return chain;
        }),
        update: vi.fn((patch: any) => {
          storedProposal = { ...storedProposal, edited_payload: patch.edited_payload };
          return chain;
        }),
        maybeSingle: vi.fn(async () => ({ data: storedProposal, error: null })),
        single: vi.fn(async () => ({ data: storedProposal, error: null })),
      };
      return chain;
    });

    mockExecuteCompletion.mockResolvedValueOnce({
      text: JSON.stringify({
        name: null,
        destination: 'Dubrovnik',
        startDate: '2026-12-30',
        endDate: '2027-01-05',
        durationDays: null,
        basePrice: 299,
        currency: 'BAM',
        maxParticipants: 30,
        transportType: 'flight',
      }),
      provider: 'hcnsec',
      model: 'sensenova-6.8-flash-lite',
      usage: { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
    });

    const createRes = await request(app).post('/api/ai/assistant').send({
      question: 'Create package draft: Dubrovnik, 2026-12-30 to 2027-01-05, 299 BAM, flight, 30 pax',
      locale: 'en',
    });

    expect(createRes.status).toBe(200);
    expect(createRes.body.mode).toBe('proposal');
    expect(createRes.body.proposal.proposed_payload.durationDays).toBe(6);
    expect(createRes.body.proposal.proposed_payload.name).toBe('Dubrovnik (30.12.2026 – 05.01.2027)');
    expect(createRes.body.suggestedFields).toEqual(['name']);

    mockExecuteCompletion.mockResolvedValueOnce({
      text: JSON.stringify({
        ...storedProposal.proposed_payload,
        basePrice: 349,
        maxParticipants: 40,
      }),
      provider: 'hcnsec',
      model: 'sensenova-6.8-flash-lite',
      usage: { promptTokens: 90, completionTokens: 35, totalTokens: 125 },
    });

    const editRes = await request(app).post('/api/ai/assistant').send({
      question: 'Change the price to 349 BAM and make it 40 participants',
      locale: 'en',
      activeProposalId: proposalUuid,
      activeProposalPayload: storedProposal.proposed_payload,
    });

    expect(editRes.status).toBe(200);
    expect(editRes.body.mode).toBe('proposal_updated');
    expect(editRes.body.proposal.edited_payload.basePrice).toBe(349);
    expect(editRes.body.proposal.edited_payload.maxParticipants).toBe(40);
  });

  it('buildVerifiedEntityRefs filters non-manager financial entities', () => {
    const refs = buildVerifiedEntityRefs(
      'agent',
      {
        search_departures_capacity: { departures: [{ route: '/departures/dep-9', packageName: 'Beč', departAt: '2026-11-10' }] },
        search_open_balances: { items: [{ route: '/reservations/res-9', customerName: 'Secret' }] },
      },
      null,
    );
    expect(refs['/departures/dep-9'].label).toContain('Beč');
    expect(refs['/reservations/res-9']).toBeUndefined();
  });
});
