import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockState, resetMockState } = vi.hoisted(() => {
  const state = {
    role: 'manager',
    orgId: '11111111-1111-4111-8111-111111111111',
    userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    failDepartureInsertOnce: false,
    auditLogs: [] as any[],
    tables: {
      ai_workflows: [] as any[],
      ai_workflow_steps: [] as any[],
      ai_workflow_approvals: [] as any[],
      packages: [] as any[],
      departures: [] as any[],
      inquiries: [] as any[],
      quotations: [] as any[],
      quotation_items: [] as any[],
      customers: [] as any[],
      reservations: [] as any[],
      payments: [] as any[],
      departure_passengers: [] as any[],
      accommodation_buildings: [] as any[],
      hotel_allocations: [] as any[],
      package_hotels: [] as any[],
      departure_flights: [] as any[],
      departure_room_slot_assignments: [] as any[],
      accommodation_assignments: [] as any[],
      trip_passenger_groups: [] as any[],
      waiver_tokens: [] as any[],
      departure_cost_items: [] as any[],
    } as Record<string, any[]>,
  };

  function reset() {
    state.role = 'manager';
    state.orgId = '11111111-1111-4111-8111-111111111111';
    state.userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    state.failDepartureInsertOnce = false;
    state.auditLogs = [];
    for (const k of Object.keys(state.tables)) {
      state.tables[k] = [];
    }
  }

  return { mockState: state, resetMockState: reset };
});

function createQueryChain(tableName: string) {
  let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  let payload: any = null;
  const filters: Array<(row: any) => boolean> = [];
  let sortCol: string | null = null;
  let sortAsc = true;
  let limitCount: number | null = null;

  const matches = (row: any) => filters.every((fn) => fn(row));

  const exec = (): { data: any; error: any } => {
    const rows = mockState.tables[tableName] || (mockState.tables[tableName] = []);

    if (op === 'insert') {
      const items = Array.isArray(payload) ? payload : [payload];
      if (tableName === 'departures' && mockState.failDepartureInsertOnce) {
        mockState.failDepartureInsertOnce = false;
        return { data: null, error: { message: 'Simulated departure capacity/DB failure' } };
      }
      if (tableName === 'ai_workflows') {
        for (const item of items) {
          if (
            item.idempotency_key &&
            rows.some((r) => r.org_id === item.org_id && r.idempotency_key === item.idempotency_key)
          ) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
        }
      }
      const inserted = items.map((item, idx) => ({
        id: item.id || `${tableName.slice(0, 4)}-0000-0000-4000-8000-${String(rows.length + idx + 1).padStart(12, '0')}`.replace(/^.{4}/, '9999'),
        created_at: item.created_at || new Date().toISOString(),
        updated_at: item.updated_at || new Date().toISOString(),
        expires_at: item.expires_at || new Date(Date.now() + 30 * 86400000).toISOString(),
        ...item,
      }));
      // Ensure valid UUID format for generated IDs
      for (let i = 0; i < inserted.length; i++) {
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(inserted[i].id))) {
          const n = rows.length + i + 1;
          const prefix = String(Object.keys(mockState.tables).indexOf(tableName) + 10).padStart(8, '0');
          inserted[i].id = `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
        }
      }
      rows.push(...inserted);
      return { data: Array.isArray(payload) ? inserted : inserted[0], error: null };
    }

    if (op === 'update') {
      const updated: any[] = [];
      for (const row of rows) {
        if (matches(row)) {
          Object.assign(row, payload);
          updated.push({ ...row });
        }
      }
      return { data: updated, error: null };
    }

    if (op === 'delete') {
      const remaining: any[] = [];
      const deleted: any[] = [];
      for (const row of rows) {
        if (matches(row)) deleted.push(row);
        else remaining.push(row);
      }
      mockState.tables[tableName] = remaining;
      return { data: deleted, error: null };
    }

    let result = rows.filter(matches).map((r) => ({ ...r }));
    if (sortCol) {
      const col = sortCol;
      result.sort((a, b) => {
        const av = a[col];
        const bv = b[col];
        if (av === bv) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return av > bv ? (sortAsc ? 1 : -1) : sortAsc ? -1 : 1;
      });
    }
    if (limitCount !== null) result = result.slice(0, limitCount);
    return { data: result, error: null };
  };

  const chain: any = {
    select: vi.fn(() => chain),
    insert: vi.fn((val: any) => {
      op = 'insert';
      payload = val;
      return chain;
    }),
    update: vi.fn((val: any) => {
      op = 'update';
      payload = val;
      return chain;
    }),
    delete: vi.fn(() => {
      op = 'delete';
      return chain;
    }),
    eq: vi.fn((col: string, val: any) => {
      filters.push((r) => r[col] === val);
      return chain;
    }),
    neq: vi.fn((col: string, val: any) => {
      filters.push((r) => r[col] !== val);
      return chain;
    }),
    in: vi.fn((col: string, vals: any[]) => {
      filters.push((r) => vals.includes(r[col]));
      return chain;
    }),
    ilike: vi.fn((col: string, pat: string) => {
      const clean = pat.replace(/%/g, '').toLowerCase();
      filters.push((r) => String(r[col] || '').toLowerCase().includes(clean));
      return chain;
    }),
    gte: vi.fn((col: string, val: any) => {
      filters.push((r) => r[col] >= val);
      return chain;
    }),
    lte: vi.fn((col: string, val: any) => {
      filters.push((r) => r[col] <= val);
      return chain;
    }),
    gt: vi.fn((col: string, val: any) => {
      filters.push((r) => r[col] > val);
      return chain;
    }),
    lt: vi.fn((col: string, val: any) => {
      filters.push((r) => r[col] < val);
      return chain;
    }),
    is: vi.fn((col: string, val: any) => {
      filters.push((r) => r[col] === val);
      return chain;
    }),
    not: vi.fn((col: string, _operator: string, val: any) => {
      filters.push((r) => r[col] !== val);
      return chain;
    }),
    order: vi.fn((col: string, opts?: { ascending?: boolean }) => {
      sortCol = col;
      sortAsc = opts?.ascending !== false;
      return chain;
    }),
    limit: vi.fn((n: number) => {
      limitCount = n;
      return chain;
    }),
    single: vi.fn(async () => {
      const res = exec();
      if (res.error) return res;
      const row = Array.isArray(res.data) ? res.data[0] : res.data;
      if (!row) return { data: null, error: { code: 'PGRST116', message: 'Not found' } };
      return { data: row, error: null };
    }),
    maybeSingle: vi.fn(async () => {
      const res = exec();
      if (res.error) return res;
      const row = Array.isArray(res.data) ? res.data[0] || null : res.data || null;
      return { data: row, error: null };
    }),
    then: (resolve: any, reject: any) => Promise.resolve(exec()).then(resolve, reject),
  };

  return chain;
}

vi.mock('../lib/supabase', () => ({
  supabaseAdmin: {
    from: vi.fn((table: string) => createQueryChain(table)),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  },
  handleSupabaseError: (res: any, err: any, msg: string) =>
    res.status(500).json({ error: 'DB_ERROR', message: err?.message || msg }),
}));

vi.mock('../middleware/authenticateToken', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: mockState.userId, email: 'user@travline.test', role: mockState.role };
    next();
  },
}));

vi.mock('../middleware/requireOrgContext', () => ({
  requireOrgContext: (req: any, _res: any, next: any) => {
    req.orgId = mockState.orgId;
    next();
  },
}));

vi.mock('../middleware/requireAiEntitlement', () => ({
  requireAiEntitlement: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../middleware/auditLogger', async () => {
  const actual = await vi.importActual<any>('../middleware/auditLogger');
  return {
    ...actual,
    logAuditEntry: vi.fn(async (entry: any) => {
      mockState.auditLogs.push(entry);
    }),
  };
});

vi.mock('../lib/aiProviderService', () => ({
  executeOrgAiCompletion: vi.fn().mockRejectedValue(new Error('NO_ACTIVE_AI_PROVIDER')),
  executeOrgAiCompletionStream: vi.fn().mockRejectedValue(new Error('NO_ACTIVE_AI_PROVIDER')),
  resolveActiveAiProvider: vi.fn().mockResolvedValue(null),
  parseEncryptedCustomHeaders: vi.fn().mockReturnValue(undefined),
}));

vi.mock('../lib/departureAccommodation', () => ({
  materializeDepartureAccommodationFromPackage: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../lib/packageCostSnapshots', () => ({
  materializeDepartureCostsFromPackage: vi.fn().mockResolvedValue(undefined),
}));

import aiWorkflowsRouter from '../routes/aiWorkflows';
import aiRouter from '../routes/ai';
import { redactPiiForLlm } from '../lib/workflowTemplates';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DEP_ID = '33333333-3333-4333-8333-333333333333';
const INQ_ID = '44444444-4444-4444-8444-444444444444';
const RES_BAM = '55555555-5555-4555-8555-555555555555';
const RES_EUR = '66666666-6666-4666-8666-666666666666';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api', aiWorkflowsRouter);
  app.use('/api', aiRouter);
  return app;
}

describe('M12 Intelligent Business Workflows Engine & Templates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMockState();
    const futureDepart = new Date(Date.now() + 7 * 86400000).toISOString();
    const futureReturn = new Date(Date.now() + 12 * 86400000).toISOString();

    mockState.tables.departures.push({
      id: DEP_ID,
      org_id: ORG_A,
      package_id: '77777777-7777-4777-8777-777777777777',
      depart_at: futureDepart,
      return_at: futureReturn,
      capacity: 40,
      booked: 2,
      status: 'active',
      transport_type: 'bus',
      packages: {
        id: '77777777-7777-4777-8777-777777777777',
        name: 'Mostar Weekend',
        destination: 'Mostar',
        base_price: 250,
        currency: 'BAM',
      },
    });
    mockState.tables.packages.push({
      id: '77777777-7777-4777-8777-777777777777',
      org_id: ORG_A,
      name: 'Dubrovnik Summer Escape',
      destination: 'Dubrovnik',
      base_price: 390,
      currency: 'EUR',
      duration_days: 5,
      is_active: true,
    });
    mockState.tables.inquiries.push({
      id: INQ_ID,
      org_id: ORG_A,
      contact_name: 'Amira Kovač',
      destination: 'Dubrovnik',
      travel_start: '2027-07-01',
      travel_end: '2027-07-06',
      travelers: 4,
      budget: 400,
      currency: 'EUR',
      stage: 'qualified',
      notes: 'Sea-view hotel preferred',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    mockState.tables.reservations.push(
      {
        id: RES_BAM,
        org_id: ORG_A,
        departure_id: DEP_ID,
        customer_name: 'Kenan Hadžić',
        party_size: 2,
        total_amount: 500,
        paid_amount: 150,
        balance_due: 350,
        currency: 'BAM',
        payment_status: 'partial',
        status: 'confirmed',
        created_at: new Date().toISOString(),
      },
      {
        id: RES_EUR,
        org_id: ORG_A,
        departure_id: DEP_ID,
        customer_name: 'Elena Horvat',
        party_size: 2,
        total_amount: 800,
        paid_amount: 200,
        balance_due: 600,
        currency: 'EUR',
        payment_status: 'partial',
        status: 'confirmed',
        created_at: new Date().toISOString(),
      },
    );
    mockState.tables.payments.push(
      {
        id: '88888888-8888-4888-8888-888888888881',
        org_id: ORG_A,
        reservation_id: RES_BAM,
        amount: 200,
        currency: 'BAM',
        status: 'pending',
        due_date: '2020-01-10',
        installment_number: 2,
        created_at: new Date().toISOString(),
      },
      {
        id: '88888888-8888-4888-8888-888888888882',
        org_id: ORG_A,
        reservation_id: RES_EUR,
        amount: 300,
        currency: 'EUR',
        status: 'pending',
        due_date: '2020-01-12',
        installment_number: 2,
        created_at: new Date().toISOString(),
      },
      {
        id: '88888888-8888-4888-8888-888888888883',
        org_id: ORG_A,
        reservation_id: RES_BAM,
        amount: 150,
        currency: 'BAM',
        status: 'succeeded',
        payment_date: new Date().toISOString().slice(0, 10),
        created_at: new Date().toISOString(),
      },
    );
  });

  it('enforces approval hash binding, invalidates approval on edit, and executes package + departure chaining', async () => {
    const app = buildApp();

    // 1. Create package builder missing fields -> awaiting_information
    const createRes = await request(app)
      .post('/api/ai/workflows')
      .send({
        templateKey: 'package_builder',
        locale: 'en',
        idempotencyKey: 'pkg-builder-idem-1',
        inputs: {
          destination: 'Split',
          startDate: '2027-06-01',
          endDate: '2027-06-06',
          basePrice: 320,
          currency: 'BAM',
          maxParticipants: 25,
          includeDeparture: true,
        },
      });
    expect(createRes.status).toBe(201);
    const wf = createRes.body.workflow;
    expect(wf.status).toBe('awaiting_approval');
    expect(wf.steps).toHaveLength(2);
    expect(wf.approvedForCurrentVersion).toBe(false);

    // 2. Idempotency replay returns same workflow without duplication
    const replayRes = await request(app)
      .post('/api/ai/workflows')
      .send({
        templateKey: 'package_builder',
        locale: 'en',
        idempotencyKey: 'pkg-builder-idem-1',
        inputs: { destination: 'Split' },
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotentReplay).toBe(true);
    expect(replayRes.body.workflow.id).toBe(wf.id);

    // 3. Cannot execute before explicit human approval
    const unapprovedExec = await request(app).post(`/api/ai/workflows/${wf.id}/execute`).send({});
    expect(unapprovedExec.status).toBe(409);
    expect(unapprovedExec.body.code).toBe('APPROVAL_REQUIRED');

    // 4. Approve v1
    const approveV1 = await request(app)
      .post(`/api/ai/workflows/${wf.id}/approve`)
      .send({ proposalVersion: wf.proposal_version, approvalHash: wf.approval_hash });
    expect(approveV1.status).toBe(200);
    expect(approveV1.body.workflow.approvedForCurrentVersion).toBe(true);

    // 5. Edit workflow input -> bumps proposal_version & invalidates previous approval
    const editRes = await request(app)
      .patch(`/api/ai/workflows/${wf.id}`)
      .send({ inputs: { basePrice: 365 }, expectedVersion: approveV1.body.workflow.version });
    expect(editRes.status).toBe(200);
    expect(editRes.body.workflow.proposal_version).toBe(2);
    expect(editRes.body.workflow.approvedForCurrentVersion).toBe(false);
    expect(editRes.body.workflow.status).toBe('awaiting_approval');

    // Using old v1 hash is rejected with 409 STALE_APPROVAL
    const staleApprove = await request(app)
      .post(`/api/ai/workflows/${wf.id}/approve`)
      .send({ proposalVersion: 1, approvalHash: wf.approval_hash });
    expect(staleApprove.status).toBe(409);
    expect(staleApprove.body.code).toBe('STALE_APPROVAL');

    // 6. Approve v2 and execute -> chains created packageId into Step 2 departure
    const approveV2 = await request(app)
      .post(`/api/ai/workflows/${wf.id}/approve`)
      .send({ proposalVersion: 2, approvalHash: editRes.body.workflow.approval_hash });
    expect(approveV2.status).toBe(200);

    const execRes = await request(app).post(`/api/ai/workflows/${wf.id}/execute`).send({ locale: 'en' });
    expect(execRes.status).toBe(200);
    expect(execRes.body.workflow.status).toBe('completed');
    expect(execRes.body.workflow.result_summary.createdEntities).toHaveLength(2);
    expect(mockState.tables.packages.length).toBe(2);
    expect(mockState.tables.departures.length).toBe(2);
    expect(mockState.auditLogs.some((l) => l.entity === 'ai_workflow')).toBe(true);
  });

  it('reports partial failures honestly and skips already-completed steps on retry', async () => {
    const app = buildApp();
    mockState.failDepartureInsertOnce = true;

    const createRes = await request(app)
      .post('/api/ai/workflows')
      .send({
        templateKey: 'package_builder',
        locale: 'en',
        inputs: {
          name: 'Istanbul Partial Retry Package',
          destination: 'Istanbul',
          startDate: '2027-08-10',
          endDate: '2027-08-15',
          basePrice: 540,
          currency: 'EUR',
          maxParticipants: 30,
          includeDeparture: true,
        },
      });
    const wf = createRes.body.workflow;
    await request(app)
      .post(`/api/ai/workflows/${wf.id}/approve`)
      .send({ proposalVersion: wf.proposal_version, approvalHash: wf.approval_hash });

    const partialExec = await request(app).post(`/api/ai/workflows/${wf.id}/execute`).send({});
    expect(partialExec.status).toBe(200);
    expect(partialExec.body.workflow.status).toBe('partially_completed');
    expect(partialExec.body.workflow.steps[0].status).toBe('completed');
    expect(partialExec.body.workflow.steps[1].status).toBe('failed');
    expect(mockState.tables.packages.length).toBe(2); // 1 seeded + 1 created
    expect(mockState.tables.departures.length).toBe(1); // Step 2 failed

    // Retry only re-runs Step 2 and MUST NOT create a duplicate package!
    const retryRes = await request(app).post(`/api/ai/workflows/${wf.id}/retry`).send({});
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.workflow.status).toBe('completed');
    expect(mockState.tables.packages.length).toBe(2); // Still 2! No duplicate!
    expect(mockState.tables.departures.length).toBe(2); // Step 2 succeeded cleanly
  });

  it('prevents concurrent execution via optimistic locking', async () => {
    const app = buildApp();
    const createRes = await request(app)
      .post('/api/ai/workflows')
      .send({ templateKey: 'departure_preparation', inputs: { departureId: DEP_ID } });
    const wf = createRes.body.workflow;

    // Simulate active execution lock held by another worker
    mockState.tables.ai_workflows.find((w) => w.id === wf.id).status = 'running';

    const concurrentRes = await request(app).post(`/api/ai/workflows/${wf.id}/execute`).send({});
    expect(concurrentRes.status).toBe(409);
    expect(concurrentRes.body.code).toBe('WORKFLOW_ALREADY_RUNNING');
  });

  it('executes departure_preparation, inquiry_to_quotation, and reservation_processing safely', async () => {
    const app = buildApp();

    // A. Departure Preparation
    const depCreate = await request(app)
      .post('/api/ai/workflows')
      .send({ templateKey: 'departure_preparation', locale: 'en', inputs: { departureId: DEP_ID } });
    expect(depCreate.status).toBe(201);
    const depExec = await request(app).post(`/api/ai/workflows/${depCreate.body.workflow.id}/execute`).send({ locale: 'en' });
    expect(depExec.status).toBe(200);
    expect(depExec.body.workflow.status).toBe('completed');
    expect(depExec.body.workflow.steps[1].output_payload.operationalLinks.length).toBeGreaterThanOrEqual(4);

    // C. Inquiry to Quotation (matched Dubrovnik package + approval-gated quotation + manualSendOnly reply)
    const inqCreate = await request(app)
      .post('/api/ai/workflows')
      .send({ templateKey: 'inquiry_to_quotation', locale: 'en', inputs: { inquiryId: INQ_ID } });
    expect(inqCreate.status).toBe(201);
    const inqWf = inqCreate.body.workflow;
    await request(app)
      .post(`/api/ai/workflows/${inqWf.id}/approve`)
      .send({ proposalVersion: inqWf.proposal_version, approvalHash: inqWf.approval_hash });
    const inqExec = await request(app).post(`/api/ai/workflows/${inqWf.id}/execute`).send({ locale: 'en' });
    expect(inqExec.status).toBe(200);
    expect(inqExec.body.workflow.status).toBe('completed');
    expect(mockState.tables.quotations.length).toBe(1);
    const replyOut = inqExec.body.workflow.steps.find((s: any) => s.step_key === 'reply_draft').output_payload;
    expect(replyOut.manualSendOnly).toBe(true);
    expect(replyOut.autoSent).toBe(false);

    // D. Reservation Processing (capacity, duplicate, pricing preview, no silent reservation creation)
    const resCheckCreate = await request(app)
      .post('/api/ai/workflows')
      .send({
        templateKey: 'reservation_processing',
        locale: 'en',
        inputs: { departureId: DEP_ID, customerName: 'Kenan Hadžić', partySize: 3, createCustomerIfMissing: false },
      });
    expect(resCheckCreate.status).toBe(201);
    const resExec = await request(app).post(`/api/ai/workflows/${resCheckCreate.body.workflow.id}/execute`).send({ locale: 'en' });
    expect(resExec.status).toBe(200);
    const prereqOut = resExec.body.workflow.steps[0].output_payload;
    expect(prereqOut.capacitySufficient).toBe(true);
    expect(prereqOut.duplicateReservationDetected).toBe(true);
    expect(mockState.tables.reservations.length).toBe(2); // Unchanged — no silent reservation creation
  });

  it('keeps BAM and EUR strictly separate in payment_followup and management_report without ledger writes', async () => {
    const app = buildApp();

    // E. Payment Follow-up
    const payCreate = await request(app)
      .post('/api/ai/workflows')
      .send({ templateKey: 'payment_followup', locale: 'en', inputs: { horizonDays: 14 } });
    const payWf = payCreate.body.workflow;
    await request(app)
      .post(`/api/ai/workflows/${payWf.id}/approve`)
      .send({ proposalVersion: payWf.proposal_version, approvalHash: payWf.approval_hash });
    const payExec = await request(app).post(`/api/ai/workflows/${payWf.id}/execute`).send({ locale: 'en' });
    expect(payExec.status).toBe(200);

    const auditOut = payExec.body.workflow.steps[0].output_payload;
    expect(auditOut.currencySeparated).toBe(true);
    expect(auditOut.totalsByCurrency.overdueInstallments.BAM).toBe(200);
    expect(auditOut.totalsByCurrency.overdueInstallments.EUR).toBe(300);

    const remOut = payExec.body.workflow.steps[1].output_payload;
    expect(remOut.manualSendOnly).toBe(true);
    expect(remOut.autoSent).toBe(false);
    expect(remOut.ledgerModified).toBe(false);
    expect(mockState.tables.payments.length).toBe(3); // Ledger untouched

    // F. Management Report (deterministic metrics + graceful fallback narrative)
    const repCreate = await request(app)
      .post('/api/ai/workflows')
      .send({ templateKey: 'management_report', locale: 'en', inputs: { periodDays: 30, includeAiNarrative: true } });
    const repExec = await request(app).post(`/api/ai/workflows/${repCreate.body.workflow.id}/execute`).send({ locale: 'en' });
    expect(repExec.status).toBe(200);
    expect(repExec.body.workflow.status).toBe('completed');
    const metricsOut = repExec.body.workflow.steps[0].output_payload;
    expect(metricsOut.paymentsByCurrency.collectedInPeriod.BAM).toBe(150);
    expect(metricsOut.paymentsByCurrency.overduePending.EUR).toBe(300);
    expect(repExec.body.workflow.steps[1].output_payload.narrativeSource).toBe('deterministic_fallback');
  });

  it('enforces RBAC, org/user isolation, cancellation, natural-language detection, and PII redaction', async () => {
    const app = buildApp();

    // PII redaction strips emails, phones, passport keys
    const redacted = redactPiiForLlm({
      customerName: 'Amira',
      email: 'amira@example.com',
      phone: '+387 61 555 222',
      passportNumber: 'A1234567',
      nested: [{ note: 'Call +38761222333 or mail test@domain.ba' }],
    });
    expect(redacted.email).toBe('[REDACTED]');
    expect(redacted.passportNumber).toBe('[REDACTED]');
    expect(redacted.nested[0].note).not.toContain('test@domain.ba');
    expect(redacted.nested[0].note).not.toContain('38761222333');

    // Agent denied manager-only templates & financial management_report amounts
    mockState.role = 'agent';
    const agentDeniedPkg = await request(app).post('/api/ai/workflows').send({ templateKey: 'package_builder', inputs: {} });
    expect(agentDeniedPkg.status).toBe(403);
    const agentDeniedPay = await request(app).post('/api/ai/workflows').send({ templateKey: 'payment_followup', inputs: {} });
    expect(agentDeniedPay.status).toBe(403);

    const agentRep = await request(app)
      .post('/api/ai/workflows')
      .send({ templateKey: 'management_report', inputs: { includeAiNarrative: false } });
    expect(agentRep.status).toBe(201);
    const agentRepExec = await request(app).post(`/api/ai/workflows/${agentRep.body.workflow.id}/execute`).send({});
    expect(agentRepExec.body.workflow.steps[0].output_payload.roleScope).toBe('operational');
    expect(agentRepExec.body.workflow.steps[0].output_payload.paymentsByCurrency).toBeNull();

    // Natural-language workflow creation in /api/ai/assistant
    const nlRes = await request(app)
      .post('/api/ai/assistant')
      .send({ question: 'Generate a management report for the last 30 days', locale: 'en' });
    expect(nlRes.status).toBe(200);
    expect(nlRes.body.mode).toBe('workflow');
    expect(nlRes.body.workflow.template_key).toBe('management_report');

    // Cancel workflow cleanly
    const wfId = agentRep.body.workflow.id;
    mockState.role = 'manager';
    const depCreate = await request(app)
      .post('/api/ai/workflows')
      .send({ templateKey: 'departure_preparation', inputs: { departureId: DEP_ID } });
    const createdWfId = depCreate.body.workflow.id;

    // Cross-user same-org gets 404
    mockState.userId = USER_2;
    const crossUserGet = await request(app).get(`/api/ai/workflows/${createdWfId}`);
    expect(crossUserGet.status).toBe(404);

    // Cross-org gets 404
    mockState.userId = USER_1;
    mockState.orgId = ORG_B;
    const crossOrgGet = await request(app).get(`/api/ai/workflows/${createdWfId}`);
    expect(crossOrgGet.status).toBe(404);

    // Owner cancels cleanly
    mockState.orgId = ORG_A;
    const cancelRes = await request(app).post(`/api/ai/workflows/${createdWfId}/cancel`).send({ note: 'No longer needed' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.workflow.status).toBe('cancelled');
    expect(wfId).toBeTruthy();
  });
});
