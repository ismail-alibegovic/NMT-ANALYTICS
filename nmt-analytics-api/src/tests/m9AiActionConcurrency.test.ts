import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const mockFrom = vi.fn();
const mockLogAction = vi.fn((..._args: any[]) => Promise.resolve());
const mockExecuteCompletion = vi.fn();
const mockMaterializeAcc = vi.fn((..._args: any[]) => Promise.resolve());
const mockMaterializeCosts = vi.fn((..._args: any[]) => Promise.resolve());

vi.mock('../lib/supabase', () => ({
  supabaseAdmin: {
    from: (...args: any[]) => mockFrom(...args),
  },
  handleSupabaseError: vi.fn((res: any, err: any) => res.status(500).json({ error: err?.message || 'db error' })),
}));

vi.mock('../middleware/authenticateToken', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', role: 'manager' };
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

import aiActionsRouter, { PROPOSAL_EXECUTION_LEASE_MS } from '../routes/aiActions';

/**
 * Stateful in-memory table harness for ai_action_proposals + inquiries
 * so we can reproduce real concurrent confirm races, completed replays,
 * mid-flight failures, and interrupted/stale lease recovery.
 */
function createProposalHarness(
  initialRow: Record<string, any>,
  options?: {
    onInquiryInsert?: () => Promise<{ data: any; error: any }>;
  },
) {
  let row: Record<string, any> = { ...initialRow };
  let inquiryInsertCount = 0;

  mockFrom.mockImplementation((table: string) => {
    if (table === 'ai_action_proposals') {
      const filters: Record<string, any> = {};
      let mode: 'select' | 'update' = 'select';
      let updatePatch: Record<string, any> | null = null;

      const matches = () =>
        Object.entries(filters).every(([k, v]) => row[k] === v);

      const execute = () => {
        if (mode === 'select') {
          if (!matches()) return { data: null, error: { message: 'Not found' } };
          return { data: { ...row }, error: null };
        }
        if (!matches()) {
          return { data: null, error: null };
        }
        row = { ...row, ...(updatePatch || {}) };
        return { data: { ...row }, error: null };
      };

      const chain: any = {
        select: vi.fn(() => chain),
        update: vi.fn((patch: Record<string, any>) => {
          mode = 'update';
          updatePatch = patch;
          return chain;
        }),
        eq: vi.fn((col: string, val: any) => {
          filters[col] = val;
          return chain;
        }),
        single: vi.fn(async () => execute()),
        maybeSingle: vi.fn(async () => execute()),
        then: (resolve: any, reject?: any) => Promise.resolve(execute()).then(resolve, reject),
      };
      return chain;
    }

    if (table === 'inquiries') {
      const chain: any = {
        insert: vi.fn(() => chain),
        select: vi.fn(() => chain),
        single: vi.fn(async () => {
          inquiryInsertCount++;
          if (options?.onInquiryInsert) return options.onInquiryInsert();
          return {
            data: { id: `inq-${inquiryInsertCount}`, contact_name: 'Haris Kovac' },
            error: null,
          };
        }),
      };
      return chain;
    }

    return {};
  });

  return {
    getRow: () => ({ ...row }),
    getInquiryInsertCount: () => inquiryInsertCount,
  };
}

describe('M9 AI Action Proposal Confirmation Concurrency & Recovery', () => {
  const baseProposal = {
    id: 'prop-concurrent-1',
    org_id: 'org-test-1',
    action_type: 'create_inquiry',
    status: 'draft',
    prompt: 'Create inquiry for Haris Kovac',
    proposed_payload: {
      contactName: 'Haris Kovac',
      phone: '+38761222333',
      email: 'haris@example.com',
      destination: 'Istanbul',
      travelers: 4,
      tripType: 'scheduled_group',
    },
    edited_payload: null,
    execution_result: null,
    execution_started_at: null,
    execution_error: null,
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
    updated_at: new Date().toISOString(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('prevents concurrent confirmation from returning executed=true with null result and creates only one business record', async () => {
    let releaseFirstExecution!: () => void;
    const firstExecutionStarted = new Promise<void>((resolve) => {
      releaseFirstExecution = resolve;
    });
    let allowInsertToFinish!: () => void;
    const insertGate = new Promise<void>((resolve) => {
      allowInsertToFinish = resolve;
    });

    const harness = createProposalHarness(baseProposal, {
      onInquiryInsert: async () => {
        releaseFirstExecution();
        await insertGate;
        return { data: { id: 'inq-created-1', contact_name: 'Haris Kovac' }, error: null };
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    // Start Request 1 immediately (supertest is a lazy thenable until .then() is invoked)
    const req1Promise = request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-prop-concurrent-1' })
      .then((res) => res);

    await firstExecutionStarted;

    // While Request 1 is still executing, row MUST be 'executing' (never prematurely 'executed')
    expect(harness.getRow().status).toBe('executing');
    expect(harness.getRow().execution_result).toBeNull();

    // Start Request 2 concurrently while Request 1 is in flight
    const req2 = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-prop-concurrent-1' });

    // Request 2 MUST NOT return 200 executed:true with result:null!
    expect(req2.status).toBe(409);
    expect(req2.body.code).toBe('PROPOSAL_EXECUTION_IN_PROGRESS');
    expect(req2.body.executed).toBeUndefined();

    // Now allow Request 1 to finish
    allowInsertToFinish();
    const req1 = await req1Promise;

    expect(req1.status).toBe(200);
    expect(req1.body.executed).toBe(true);
    expect(req1.body.idempotentReplay).toBe(false);
    expect(req1.body.result).toMatchObject({ entityType: 'inquiry', entityId: 'inq-created-1' });
    expect(harness.getInquiryInsertCount()).toBe(1);

    // Request 3 after completion MUST replay idempotently with the durable execution_result
    const req3 = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-prop-concurrent-1' });

    expect(req3.status).toBe(200);
    expect(req3.body.executed).toBe(true);
    expect(req3.body.idempotentReplay).toBe(true);
    expect(req3.body.result).toMatchObject({ entityType: 'inquiry', entityId: 'inq-created-1' });
    expect(harness.getInquiryInsertCount()).toBe(1);
  });

  it('recovers cleanly when business execution fails by reverting status to draft with execution_error and allowing retry', async () => {
    let shouldFail = true;
    const harness = createProposalHarness(baseProposal, {
      onInquiryInsert: async () => {
        if (shouldFail) {
          return { data: null, error: { message: 'Temporary DB timeout' } };
        }
        return { data: { id: 'inq-recovered-1', contact_name: 'Haris Kovac' }, error: null };
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    const failed = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-fail-1' });

    expect(failed.status).toBe(500);
    expect(failed.body.code).toBe('PROPOSAL_EXECUTION_FAILED');
    expect(harness.getRow().status).toBe('draft');
    expect(harness.getRow().idempotency_key).toBeNull();
    expect(harness.getRow().execution_started_at).toBeNull();
    expect(harness.getRow().execution_error).toContain('Temporary DB timeout');

    // Retry succeeds cleanly
    shouldFail = false;
    const retried = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-retry-1' });

    expect(retried.status).toBe(200);
    expect(retried.body.executed).toBe(true);
    expect(retried.body.result).toMatchObject({ entityType: 'inquiry', entityId: 'inq-recovered-1' });
    expect(harness.getRow().status).toBe('executed');
    expect(harness.getRow().execution_error).toBeNull();
  });

  it('recovers an interrupted stale executing lease once lease timeout has elapsed', async () => {
    const staleIso = new Date(Date.now() - PROPOSAL_EXECUTION_LEASE_MS - 5000).toISOString();
    const harness = createProposalHarness({
      ...baseProposal,
      status: 'executing',
      execution_started_at: staleIso,
      updated_at: staleIso,
      idempotency_key: 'crashed-worker-key',
    });

    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    const recovered = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-recovery-1' });

    expect(recovered.status).toBe(200);
    expect(recovered.body.executed).toBe(true);
    expect(recovered.body.idempotentReplay).toBe(false);
    expect(recovered.body.result).toMatchObject({ entityType: 'inquiry', entityId: 'inq-1' });
    expect(harness.getRow().status).toBe('executed');
    expect(harness.getInquiryInsertCount()).toBe(1);
  });
});
