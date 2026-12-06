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

import aiActionsRouter, { PROPOSAL_EXECUTION_LEASE_MS, deterministicActionRecordId } from '../routes/aiActions';

/**
 * Stateful in-memory table harness for ai_action_proposals + inquiries
 * enforcing PRIMARY KEY uniqueness on inquiries.id and execution_token fencing
 * on ai_action_proposals updates.
 */
function createProposalHarness(
  initialRow: Record<string, any>,
  options?: {
    initialInquiries?: Record<string, any>[];
    onInquiryInsert?: (payload: Record<string, any>) => Promise<{ data: any; error: any }>;
    onProposalUpdate?: (patch: Record<string, any>, filters: Record<string, any>, currentRow: Record<string, any>) => Promise<{ data: any; error: any } | null>;
  },
) {
  let row: Record<string, any> = { ...initialRow };
  const inquiries = new Map<string, Record<string, any>>();
  for (const inq of options?.initialInquiries || []) {
    inquiries.set(inq.id, { ...inq });
  }
  let inquiryInsertCount = 0;

  mockFrom.mockImplementation((table: string) => {
    if (table === 'ai_action_proposals') {
      const filters: Record<string, any> = {};
      let mode: 'select' | 'update' = 'select';
      let updatePatch: Record<string, any> | null = null;

      const matches = () =>
        Object.entries(filters).every(([k, v]) => row[k] === v);

      const execute = async () => {
        if (mode === 'select') {
          if (!matches()) return { data: null, error: { message: 'Not found' } };
          return { data: { ...row }, error: null };
        }
        if (options?.onProposalUpdate) {
          const override = await options.onProposalUpdate(updatePatch || {}, { ...filters }, { ...row });
          if (override !== null) return override;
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
        then: (resolve: any, reject?: any) => execute().then(resolve, reject),
      };
      return chain;
    }

    if (table === 'inquiries') {
      const filters: Record<string, any> = {};
      let mode: 'select' | 'insert' = 'select';
      let insertPayload: Record<string, any> | null = null;

      const executeInquiry = async (isMaybe: boolean) => {
        if (mode === 'select') {
          const found = Array.from(inquiries.values()).find((rec) =>
            Object.entries(filters).every(([k, v]) => rec[k] === v),
          );
          if (!found) {
            return isMaybe ? { data: null, error: null } : { data: null, error: { message: 'Not found' } };
          }
          return { data: { ...found }, error: null };
        }

        if (options?.onInquiryInsert) {
          const custom = await options.onInquiryInsert(insertPayload || {});
          if (custom.data && !custom.error) {
            inquiryInsertCount++;
            inquiries.set(custom.data.id, { ...(insertPayload || {}), ...custom.data });
          }
          return custom;
        }

        const id = insertPayload?.id || `inq-${inquiryInsertCount + 1}`;
        if (inquiries.has(id)) {
          return {
            data: null,
            error: { code: '23505', message: `duplicate key value violates unique constraint "inquiries_pkey" (${id})` },
          };
        }
        inquiryInsertCount++;
        const saved: Record<string, any> = { ...(insertPayload || {}), id, stage: 'new' };
        inquiries.set(id, saved);
        return { data: { id: saved.id, contact_name: saved.contact_name, stage: saved.stage }, error: null };
      };

      const chain: any = {
        select: vi.fn(() => chain),
        insert: vi.fn((payload: Record<string, any>) => {
          mode = 'insert';
          insertPayload = payload;
          return chain;
        }),
        eq: vi.fn((col: string, val: any) => {
          filters[col] = val;
          return chain;
        }),
        single: vi.fn(async () => executeInquiry(false)),
        maybeSingle: vi.fn(async () => executeInquiry(true)),
      };
      return chain;
    }

    return {};
  });

  return {
    getRow: () => ({ ...row }),
    setRow: (patch: Record<string, any>) => {
      row = { ...row, ...patch };
    },
    getInquiryInsertCount: () => inquiryInsertCount,
    getInquiriesCount: () => inquiries.size,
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
    execution_token: null,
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
      onInquiryInsert: async (payload) => {
        releaseFirstExecution();
        await insertGate;
        return { data: { id: payload.id, contact_name: 'Haris Kovac', stage: 'new' }, error: null };
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    const req1Promise = request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-prop-concurrent-1' })
      .then((res) => res);

    await firstExecutionStarted;

    expect(harness.getRow().status).toBe('executing');
    expect(harness.getRow().execution_result).toBeNull();
    expect(harness.getRow().execution_token).toBeTruthy();

    const req2 = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-prop-concurrent-1' });

    expect(req2.status).toBe(409);
    expect(req2.body.code).toBe('PROPOSAL_EXECUTION_IN_PROGRESS');
    expect(req2.body.executed).toBeUndefined();

    allowInsertToFinish();
    const req1 = await req1Promise;

    expect(req1.status).toBe(200);
    expect(req1.body.executed).toBe(true);
    expect(req1.body.idempotentReplay).toBe(false);
    expect(req1.body.result).toMatchObject({ entityType: 'inquiry' });
    expect(harness.getInquiryInsertCount()).toBe(1);

    const req3 = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-prop-concurrent-1' });

    expect(req3.status).toBe(200);
    expect(req3.body.executed).toBe(true);
    expect(req3.body.idempotentReplay).toBe(true);
    expect(req3.body.result.entityId).toBe(req1.body.result.entityId);
    expect(harness.getInquiryInsertCount()).toBe(1);
  });

  it('recovers cleanly when business execution fails by reverting status to draft with execution_error and allowing retry', async () => {
    let shouldFail = true;
    const harness = createProposalHarness(baseProposal, {
      onInquiryInsert: async (payload) => {
        if (shouldFail) {
          return { data: null, error: { message: 'Temporary DB timeout' } };
        }
        return { data: { id: payload.id, contact_name: 'Haris Kovac', stage: 'new' }, error: null };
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
    expect(harness.getRow().execution_token).toBeNull();
    expect(harness.getRow().execution_error).toContain('Temporary DB timeout');

    shouldFail = false;
    const retried = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-retry-1' });

    expect(retried.status).toBe(200);
    expect(retried.body.executed).toBe(true);
    expect(harness.getRow().status).toBe('executed');
    expect(harness.getRow().execution_error).toBeNull();
    expect(harness.getInquiryInsertCount()).toBe(1);
  });

  it('recovers an interrupted stale executing lease once lease timeout has elapsed', async () => {
    const staleIso = new Date(Date.now() - PROPOSAL_EXECUTION_LEASE_MS - 5000).toISOString();
    const harness = createProposalHarness({
      ...baseProposal,
      status: 'executing',
      execution_started_at: staleIso,
      updated_at: staleIso,
      idempotency_key: 'crashed-worker-key',
      execution_token: '11111111-1111-4111-8111-111111111111',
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
    expect(harness.getRow().status).toBe('executed');
    expect(harness.getInquiryInsertCount()).toBe(1);
  });

  it('recovers without creating duplicate records when business insert succeeded before finalization failed', async () => {
    let failFinalization = true;
    const harness = createProposalHarness(baseProposal, {
      onProposalUpdate: async (patch) => {
        if (failFinalization && patch.status === 'executed') {
          return { data: null, error: { message: 'Transient connection drop during finalization' } };
        }
        return null;
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    const first = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-finalize-fail' });

    expect(first.status).toBe(500);
    expect(first.body.code).toBe('PROPOSAL_FINALIZATION_FAILED');
    expect(harness.getRow().status).toBe('executing');
    expect(harness.getInquiryInsertCount()).toBe(1);
    expect(harness.getInquiriesCount()).toBe(1);

    // Simulate lease expiry after failed finalization, then recover
    const expiredIso = new Date(Date.now() - PROPOSAL_EXECUTION_LEASE_MS - 1000).toISOString();
    harness.setRow({ execution_started_at: expiredIso, updated_at: expiredIso });
    failFinalization = false;

    const recovered = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-finalize-recover' });

    expect(recovered.status).toBe(200);
    expect(recovered.body.executed).toBe(true);
    expect(recovered.body.result.entityId).toBe(
      deterministicActionRecordId('org-test-1', 'ai_proposal', 'prop-concurrent-1'),
    );
    expect(harness.getRow().status).toBe('executed');
    expect(harness.getInquiryInsertCount()).toBe(1);
    expect(harness.getInquiriesCount()).toBe(1);
  });

  it('recovers when process crashes after business record creation and before result persistence', async () => {
    const existingDeterministicId = deterministicActionRecordId('org-test-1', 'ai_proposal', 'prop-concurrent-1');
    const staleIso = new Date(Date.now() - PROPOSAL_EXECUTION_LEASE_MS - 10_000).toISOString();
    const harness = createProposalHarness(
      {
        ...baseProposal,
        status: 'executing',
        execution_started_at: staleIso,
        updated_at: staleIso,
        idempotency_key: 'crashed-after-insert',
        execution_token: '22222222-2222-4222-8222-222222222222',
      },
      {
        initialInquiries: [
          { id: existingDeterministicId, org_id: 'org-test-1', contact_name: 'Haris Kovac', stage: 'new' },
        ],
      },
    );

    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    const recovered = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'confirm-after-crash' });

    expect(recovered.status).toBe(200);
    expect(recovered.body.executed).toBe(true);
    expect(recovered.body.result).toMatchObject({
      entityType: 'inquiry',
      entityId: existingDeterministicId,
      route: '/inquiries',
    });
    expect(harness.getRow().status).toBe('executed');
    expect(harness.getInquiryInsertCount()).toBe(0);
    expect(harness.getInquiriesCount()).toBe(1);
  });

  it('fences out an overlapping stalled Worker 1 via execution_token when Worker 2 recovers a stale lease', async () => {
    let signalWorker1Paused!: () => void;
    const worker1Paused = new Promise<void>((resolve) => {
      signalWorker1Paused = resolve;
    });
    let allowWorker1ToFailOrFinish!: () => void;
    const worker1Gate = new Promise<void>((resolve) => {
      allowWorker1ToFailOrFinish = resolve;
    });
    let insertAttempt = 0;

    const harness = createProposalHarness(baseProposal, {
      onInquiryInsert: async (payload) => {
        insertAttempt++;
        if (insertAttempt === 1) {
          // Worker 1 stalls mid-flight past the lease duration
          signalWorker1Paused();
          await worker1Gate;
          return { data: null, error: { message: 'Worker 1 timed out after lease expiry' } };
        }
        return { data: { id: payload.id, contact_name: 'Haris Kovac', stage: 'new' }, error: null };
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/api', aiActionsRouter);

    const worker1Promise = request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'worker-1-key' })
      .then((res) => res);

    await worker1Paused;
    const worker1Token = harness.getRow().execution_token;

    // Simulate 60s+ lease expiry while Worker 1 is stalled
    const expiredIso = new Date(Date.now() - PROPOSAL_EXECUTION_LEASE_MS - 2000).toISOString();
    harness.setRow({ execution_started_at: expiredIso, updated_at: expiredIso });

    // Worker 2 takes over the stale lease with a fresh execution_token and completes
    const worker2 = await request(app)
      .post('/api/ai/proposals/prop-concurrent-1/confirm')
      .send({ idempotencyKey: 'worker-2-key' });

    expect(worker2.status).toBe(200);
    expect(worker2.body.executed).toBe(true);
    expect(harness.getRow().status).toBe('executed');
    expect(harness.getRow().execution_token).not.toBe(worker1Token);
    const worker2Result = worker2.body.result;

    // Now Worker 1 wakes up and attempts error rollback — execution_token fencing MUST block it from reverting Worker 2's executed row!
    allowWorker1ToFailOrFinish();
    const worker1 = await worker1Promise;
    expect(worker1.status).toBe(500);

    expect(harness.getRow().status).toBe('executed');
    expect(harness.getRow().execution_result).toEqual(worker2Result);
    expect(harness.getInquiriesCount()).toBe(1);
  });
});
