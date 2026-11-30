import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const mockFrom = vi.fn();
const mockLogAction = vi.fn((..._args: any[]) => Promise.resolve());
const mockExecuteCompletion = vi.fn();
const mockMaterializeAcc = vi.fn((..._args: any[]) => Promise.resolve());
const mockMaterializeCosts = vi.fn((..._args: any[]) => Promise.resolve());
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
  materializeDepartureAccommodationFromPackage: (...args: any[]) => mockMaterializeAcc(...args),
}));

vi.mock('../lib/packageCostSnapshots', () => ({
  materializeDepartureCostsFromPackage: (...args: any[]) => mockMaterializeCosts(...args),
}));

import aiActionsRouter, { extractJsonObject } from '../routes/aiActions';

describe('M9 AI Drafts & Controlled Human-Approved Actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentRole = 'agent';
    mockExecuteCompletion.mockResolvedValue({
      text: JSON.stringify({
        contactName: 'Haris Kovac',
        phone: '+38761222333',
        email: 'haris@example.com',
        destination: 'Istanbul',
        travelers: 4,
        tripType: 'scheduled_group',
        notes: 'Family trip',
      }),
    });
  });

  it('extractJsonObject strips <think> tags and fenced markdown before parsing JSON', () => {
    const parsed = extractJsonObject('<think>Plan draft</think>\n```json\n{"name":"Istanbul","basePrice":890}\n```');
    expect(parsed).toEqual({ name: 'Istanbul', basePrice: 890 });
  });

  it('rejects viewer role with 403', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);
    currentRole = 'viewer';

    const res = await request(app)
      .post('/api/ai/proposals')
      .send({ actionType: 'create_inquiry', prompt: 'Haris Kovac Istanbul 4 pax', locale: 'en' });
    expect(res.status).toBe(403);
  });

  it('rejects agent role for create_package_draft (requires manager+)', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);
    currentRole = 'agent';

    const res = await request(app)
      .post('/api/ai/proposals')
      .send({ actionType: 'create_package_draft', prompt: 'Istanbul 5 days', locale: 'en' });
    expect(res.status).toBe(403);
  });

  it('computes durationDays and suggests editable name for Dubrovnik 2026-12-30..2027-01-05 scenario', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);
    currentRole = 'manager';

    mockExecuteCompletion.mockResolvedValueOnce({
      text: JSON.stringify({
        name: null,
        destination: 'Dubrovnik',
        startDate: '2026-12-30',
        endDate: '2027-01-05',
        currency: 'KM',
        basePrice: 299,
        transportType: 'plane',
        maxParticipants: 30,
        durationDays: null,
      }),
    });

    let insertedRow: any = null;
    mockFrom.mockImplementation((table: string) => {
      const chain: any = {
        insert: vi.fn((row: any) => {
          if (table === 'ai_action_proposals') insertedRow = row;
          return chain;
        }),
        select: vi.fn(() => chain),
        single: vi.fn(async () => ({
          data: {
            id: 'prop-dbv-1',
            org_id: 'org-test-1',
            action_type: 'create_package_draft',
            status: 'draft',
            proposed_payload: insertedRow?.proposed_payload,
            missing_fields: insertedRow?.missing_fields,
          },
          error: null,
        })),
      };
      return chain;
    });

    const res = await request(app)
      .post('/api/ai/proposals')
      .send({
        actionType: 'create_package_draft',
        prompt: 'Dubrovnik, start 2026-12-30, end 2027-01-05, price 299 KM, flight, 30 people',
        locale: 'en',
      });

    expect(res.status).toBe(201);
    expect(res.body.missingFields).toEqual([]);
    expect(res.body.suggestedFields).toEqual(['name']);
    expect(res.body.proposed_payload.durationDays).toBe(6);
    expect(res.body.proposed_payload.currency).toBe('BAM');
    expect(res.body.proposed_payload.transportType).toBe('flight');
    expect(res.body.proposed_payload.name).toBe('Dubrovnik (30.12.2026 – 05.01.2027)');
  });

  it('recovers from invalid initial JSON via repair retry and reports AI_INVALID_JSON when repair still fails', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);
    currentRole = 'agent';

    mockExecuteCompletion
      .mockResolvedValueOnce({ text: 'Sorry I did not format JSON properly' })
      .mockResolvedValueOnce({ text: '{"contactName":"Lejla Hodzic","travelers":2,"tripType":"other"}' });

    let insertedPayload: any = null;
    mockFrom.mockImplementation(() => {
      const chain: any = {
        insert: vi.fn((row: any) => {
          insertedPayload = row.proposed_payload;
          return chain;
        }),
        select: vi.fn(() => chain),
        single: vi.fn(async () => ({
          data: {
            id: 'prop-repair-1',
            org_id: 'org-test-1',
            action_type: 'create_inquiry',
            status: 'draft',
            proposed_payload: insertedPayload,
            missing_fields: [],
          },
          error: null,
        })),
      };
      return chain;
    });

    const repairedRes = await request(app)
      .post('/api/ai/proposals')
      .send({ actionType: 'create_inquiry', prompt: 'Lejla Hodzic 2 guests', locale: 'en' });

    expect(repairedRes.status).toBe(201);
    expect(repairedRes.body.proposed_payload.contactName).toBe('Lejla Hodzic');
    expect(mockExecuteCompletion).toHaveBeenCalledTimes(2);

    mockExecuteCompletion
      .mockResolvedValueOnce({ text: 'Still broken' })
      .mockResolvedValueOnce({ text: 'Definitely not JSON' });

    const brokenRes = await request(app)
      .post('/api/ai/proposals')
      .send({ actionType: 'create_inquiry', prompt: 'Broken model output', locale: 'en' });

    expect(brokenRes.status).toBe(422);
    expect(brokenRes.body.code).toBe('AI_DRAFT_GENERATION_FAILED');
  });

  it('PATCH /api/ai/proposals/:id updates an existing draft directly and via conversational instruction without duplication', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);
    currentRole = 'manager';

    let savedEditedPayload: any = null;
    let proposalOwnerOrg = 'org-test-1';

    mockFrom.mockImplementation((table: string) => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn((col: string, val: string) => {
          if (col === 'org_id' && val !== proposalOwnerOrg) {
            chain._forceEmpty = true;
          }
          return chain;
        }),
        update: vi.fn((patch: any) => {
          savedEditedPayload = patch.edited_payload;
          return chain;
        }),
        maybeSingle: vi.fn(async () => {
          if (chain._forceEmpty) return { data: null, error: null };
          return {
            data: {
              id: 'prop-patch-1',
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
            },
            error: null,
          };
        }),
        single: vi.fn(async () => {
          if (chain._forceEmpty) return { data: null, error: { message: 'Not found' } };
          return {
            data: {
              id: 'prop-patch-1',
              org_id: 'org-test-1',
              action_type: 'create_package_draft',
              status: 'draft',
              edited_payload: savedEditedPayload,
              proposed_payload: savedEditedPayload,
              missing_fields: [],
            },
            error: null,
          };
        }),
      };
      void table;
      return chain;
    });

    mockExecuteCompletion.mockResolvedValueOnce({
      text: JSON.stringify({
        name: 'Dubrovnik (30.12.2026 – 05.01.2027)',
        destination: 'Dubrovnik',
        startDate: '2026-12-30',
        endDate: '2027-01-05',
        durationDays: 6,
        basePrice: 349,
        currency: 'BAM',
        maxParticipants: 40,
        transportType: 'bus',
      }),
    });

    const patchRes = await request(app)
      .patch('/api/ai/proposals/prop-patch-1')
      .send({ instruction: 'Change price to 349 BAM, 40 participants, bus transport', locale: 'en' });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.edited_payload.basePrice).toBe(349);
    expect(patchRes.body.edited_payload.maxParticipants).toBe(40);
    expect(patchRes.body.edited_payload.transportType).toBe('bus');
    expect(mockLogAction).toHaveBeenCalled();

    // Cross-tenant isolation returns 404
    proposalOwnerOrg = 'other-org';
    const crossTenantRes = await request(app)
      .patch('/api/ai/proposals/prop-patch-1')
      .send({ editedPayload: { basePrice: 100 } });
    expect(crossTenantRes.status).toBe(404);
  });

  it('saves incomplete create_package_draft with missingFields without inventing basePrice, then executes package creation on confirm', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);
    currentRole = 'manager';

    mockExecuteCompletion.mockResolvedValueOnce({
      text: '<think>reasoning</think>```json\n{"name":"Istanbul Proljece","destination":"Istanbul","durationDays":"5","basePrice":null,"currency":"BAM"}\n```',
    });

    let insertedPackage: any = null;
    let proposalStatus: 'draft' | 'executed' = 'draft';
    const storedDraft = {
      name: 'Istanbul Proljece',
      destination: 'Istanbul',
      durationDays: 5,
      basePrice: null,
      currency: 'BAM',
    };

    mockFrom.mockImplementation((table: string) => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        insert: vi.fn((row: any) => {
          if (table === 'packages') insertedPackage = row;
          return chain;
        }),
        update: vi.fn(() => {
          proposalStatus = 'executed';
          return chain;
        }),
        maybeSingle: vi.fn(async () => ({
          data: {
            id: 'prop-pkg-1',
            org_id: 'org-test-1',
            action_type: 'create_package_draft',
            status: 'executed',
            proposed_payload: storedDraft,
          },
          error: null,
        })),
        single: vi.fn(async () => {
          if (table === 'packages') {
            return { data: { id: 'pkg-100', name: 'Istanbul Proljece', destination: 'Istanbul' }, error: null };
          }
          return {
            data: {
              id: 'prop-pkg-1',
              org_id: 'org-test-1',
              action_type: 'create_package_draft',
              status: proposalStatus,
              proposed_payload: storedDraft,
              missing_fields: ['basePrice'],
              expires_at: new Date(Date.now() + 3600_000).toISOString(),
            },
            error: null,
          };
        }),
      };
      return chain;
    });

    const createRes = await request(app)
      .post('/api/ai/proposals')
      .send({ actionType: 'create_package_draft', prompt: 'Istanbul Proljece 5 dana', locale: 'bs' });

    expect(createRes.status).toBe(201);
    expect(createRes.body.missingFields).toEqual(['basePrice']);
    expect(insertedPackage).toBeNull();

    // Confirming without supplying basePrice returns 400 validation error
    const incompleteConfirm = await request(app)
      .post('/api/ai/proposals/prop-pkg-1/confirm')
      .send({ idempotencyKey: 'idem-pkg-1' });
    expect(incompleteConfirm.status).toBe(400);

    // Confirming with basePrice creates package and logs audit
    const okConfirm = await request(app)
      .post('/api/ai/proposals/prop-pkg-1/confirm')
      .send({
        idempotencyKey: 'idem-pkg-1',
        editedPayload: { ...storedDraft, basePrice: 890 },
      });
    expect(okConfirm.status).toBe(200);
    expect(okConfirm.body.executed).toBe(true);
    expect(okConfirm.body.result.route).toBe('/packages/pkg-100');
    expect(insertedPackage.base_price).toBe(890);
    expect(mockLogAction).toHaveBeenCalled();
  });

  it('executes create_departure_draft via canonical package ownership + accommodation/cost materializers', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);
    currentRole = 'manager';

    let proposalStatus: 'draft' | 'executed' = 'draft';
    const pkgUuid = '11111111-1111-4111-8111-111111111111';

    mockFrom.mockImplementation((table: string) => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        insert: vi.fn(() => chain),
        update: vi.fn(() => {
          proposalStatus = 'executed';
          return chain;
        }),
        delete: vi.fn(() => chain),
        maybeSingle: vi.fn(async () => {
          if (table === 'ai_action_proposals') {
            return {
              data: {
                id: 'prop-dep-1',
                org_id: 'org-test-1',
                action_type: 'create_departure_draft',
                status: 'executed',
                proposed_payload: { packageId: pkgUuid, departAt: '2026-12-30', returnAt: '2027-01-05', capacity: 30, transportType: 'bus' },
              },
              error: null,
            };
          }
          return { data: null, error: null };
        }),
        single: vi.fn(async () => {
          if (table === 'packages') {
            return { data: { id: pkgUuid, org_id: 'org-test-1', name: 'Dubrovnik NYE', currency: 'BAM', transport_type: 'bus' }, error: null };
          }
          if (table === 'departures') {
            return { data: { id: 'dep-555', package_id: pkgUuid, depart_at: '2026-12-30' }, error: null };
          }
          return {
            data: {
              id: 'prop-dep-1',
              org_id: 'org-test-1',
              action_type: 'create_departure_draft',
              status: proposalStatus,
              proposed_payload: { packageId: pkgUuid, departAt: '2026-12-30', returnAt: '2027-01-05', capacity: 30, transportType: 'bus' },
              expires_at: new Date(Date.now() + 3600_000).toISOString(),
            },
            error: null,
          };
        }),
      };
      return chain;
    });

    const res = await request(app)
      .post('/api/ai/proposals/prop-dep-1/confirm')
      .send({ idempotencyKey: 'idem-dep-555' });

    expect(res.status).toBe(200);
    expect(res.body.result.route).toBe('/departures/dep-555');
    expect(mockMaterializeAcc).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: 'org-test-1', departureId: 'dep-555', packageId: pkgUuid }),
    );
    expect(mockMaterializeCosts).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: 'org-test-1', departureId: 'dep-555', packageId: pkgUuid, currency: 'BAM' }),
    );
  });

  it('rejects expired proposal on confirm with 410 PROPOSAL_EXPIRED', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    mockFrom.mockImplementation(() => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        single: vi.fn(async () => ({
          data: {
            id: 'prop-expired',
            org_id: 'org-test-1',
            action_type: 'create_inquiry',
            status: 'draft',
            proposed_payload: { contactName: 'Test', travelers: 2, tripType: 'other' },
            expires_at: new Date(Date.now() - 60_000).toISOString(),
          },
          error: null,
        })),
      };
      return chain;
    });

    const res = await request(app)
      .post('/api/ai/proposals/prop-expired/confirm')
      .send({ idempotencyKey: 'idem-exp-1' });
    expect(res.status).toBe(410);
    expect(res.body.code).toBe('PROPOSAL_EXPIRED');
  });

  it('POST /api/ai/proposals saves draft without mutating business tables', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    const touchedTables: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      touchedTables.push(table);
      const chain: any = {
        insert: vi.fn(() => chain),
        select: vi.fn(() => chain),
        single: vi.fn(async () => ({
          data: {
            id: 'prop-1',
            org_id: 'org-test-1',
            action_type: 'create_inquiry',
            status: 'draft',
            proposed_payload: { contactName: 'Haris Kovac', destination: 'Istanbul', travelers: 4 },
          },
          error: null,
        })),
      };
      return chain;
    });

    const res = await request(app)
      .post('/api/ai/proposals')
      .send({ actionType: 'create_inquiry', prompt: 'Haris Kovac Istanbul 4 pax', locale: 'en' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('draft');
    expect(touchedTables).toEqual(['ai_action_proposals']);
  });

  it('confirm executes inquiry insert, logs audit, and replays idempotently when already executed', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    let proposalStatus: 'draft' | 'executed' = 'draft';
    const storedResult = { entityType: 'inquiry', entityId: 'inq-99', route: '/inquiries' };
    let inquiryInsertCount = 0;

    mockFrom.mockImplementation((table: string) => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        insert: vi.fn(() => {
          if (table === 'inquiries') inquiryInsertCount++;
          return chain;
        }),
        update: vi.fn(() => {
          proposalStatus = 'executed';
          return chain;
        }),
        maybeSingle: vi.fn(async () => ({
          data: {
            id: 'prop-1',
            org_id: 'org-test-1',
            action_type: 'create_inquiry',
            status: 'executed',
            proposed_payload: { contactName: 'Haris Kovac', travelers: 4 },
            execution_result: storedResult,
          },
          error: null,
        })),
        single: vi.fn(async () => {
          if (table === 'ai_action_proposals') {
            return {
              data: {
                id: 'prop-1',
                org_id: 'org-test-1',
                action_type: 'create_inquiry',
                status: proposalStatus,
                proposed_payload: { contactName: 'Haris Kovac', travelers: 4 },
                execution_result: proposalStatus === 'executed' ? storedResult : null,
              },
              error: null,
            };
          }
          return { data: { id: 'inq-99', contact_name: 'Haris Kovac Edited', stage: 'new' }, error: null };
        }),
      };
      return chain;
    });

    const first = await request(app)
      .post('/api/ai/proposals/prop-1/confirm')
      .send({
        idempotencyKey: 'idem-key-1234',
        editedPayload: { contactName: 'Haris Kovac Edited', travelers: 5, tripType: 'scheduled_group' },
      });
    expect(first.status).toBe(200);
    expect(first.body.executed).toBe(true);
    expect(first.body.idempotentReplay).toBe(false);
    expect(inquiryInsertCount).toBe(1);
    expect(mockLogAction).toHaveBeenCalled();

    const replay = await request(app)
      .post('/api/ai/proposals/prop-1/confirm')
      .send({ idempotencyKey: 'idem-key-1234' });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(inquiryInsertCount).toBe(1);
  });
});
