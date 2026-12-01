import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockExecuteCompletion = vi.fn();

let currentRole = 'manager';
let currentOrgId = '11111111-1111-4111-8111-111111111111';
let currentUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

vi.mock('../lib/supabase', () => ({
  supabaseAdmin: {
    from: (...args: any[]) => mockFrom(...args),
    rpc: (...args: any[]) => mockRpc(...args),
  },
  handleSupabaseError: (res: any, err: any, msg: string) =>
    res.status(500).json({ error: 'DB_ERROR', message: err?.message || msg }),
}));

vi.mock('../middleware/authenticateToken', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: currentUserId, email: 'tester@travline.test', role: currentRole };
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

vi.mock('../lib/audit', () => ({
  logAction: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../lib/aiProviderService', () => ({
  executeOrgAiCompletion: (...args: any[]) => mockExecuteCompletion(...args),
}));

import { evaluateProactiveSignalsFromData } from '../lib/proactiveSignals';
import { evaluateDepartureReadinessFromSnapshot } from '../lib/departureReadiness';
import { clearAllBriefingCache } from '../lib/dailyBriefing';
import proactiveRouter from '../routes/proactiveIntelligence';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const DEP_1 = '33333333-3333-4333-8333-333333333333';
const RES_1 = '44444444-4444-4444-8444-444444444444';

function buildChain(rows: any[] = [], error: any = null, singleRow: any = undefined) {
  const resultList = { data: rows, error };
  const resultSingle = { data: singleRow !== undefined ? singleRow : rows[0] || null, error };
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    neq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    is: vi.fn(() => chain),
    not: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(async () => resultList),
    upsert: vi.fn(async () => ({ error })),
    delete: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => resultSingle),
    single: vi.fn(async () => resultSingle),
    then: (resolve: any, reject: any) => Promise.resolve(resultList).then(resolve, reject),
  };
  return chain;
}

describe('M11 Proactive Intelligence — Signal Registry, Readiness & Daily Briefing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAllBriefingCache();
    currentRole = 'manager';
    currentOrgId = ORG_A;
    currentUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  });

  it('distinguishes overdue installments from future installments, separates currencies without mixing, and detects ledger discrepancies & refund exceptions', () => {
    // 2026-12-01 23:30 UTC is already 2026-12-02 00:30 in Europe/Sarajevo (UTC+1)
    const sarajevoNextDayNow = new Date('2026-12-01T23:30:00.000Z');

    const result = evaluateProactiveSignalsFromData(
      {
        orgId: ORG_A,
        now: sarajevoNextDayNow,
        departures: [
          {
            id: DEP_1,
            org_id: ORG_A,
            depart_at: '2026-12-10T08:00:00.000Z',
            capacity: 40,
            booked: 2,
            status: 'active',
            transport_type: 'none',
            packages: { name: 'Winter Promo', destination: 'Mostar', transport_type: 'none' },
          },
        ],
        reservations: [
          {
            id: RES_1,
            departure_id: DEP_1,
            customer_name: 'Amira K.',
            party_size: 2,
            total_amount: 500,
            paid_amount: 100,
            balance_due: 400,
            currency: 'BAM',
            status: 'confirmed',
          },
          {
            id: 'res-eur',
            departure_id: DEP_1,
            customer_name: 'Marko P.',
            party_size: 1,
            total_amount: 200,
            paid_amount: 0,
            balance_due: 200,
            currency: 'EUR',
            status: 'confirmed',
          },
          {
            id: 'res-cancelled-paid',
            departure_id: DEP_1,
            customer_name: 'Cancelled Paid',
            party_size: 1,
            total_amount: 200,
            paid_amount: 150,
            balance_due: 0,
            currency: 'EUR',
            status: 'cancelled',
          },
        ],
        payments: [
          // Overdue under Sarajevo date 2026-12-02
          { id: 'pay-ov-1', reservation_id: RES_1, amount: 150, currency: 'BAM', status: 'pending', due_date: '2026-12-01' },
          // Due on Sarajevo todayKey 2026-12-02 -> upcoming deadline, NOT overdue!
          { id: 'pay-fut-1', reservation_id: 'res-eur', amount: 100, currency: 'EUR', status: 'pending', due_date: '2026-12-02' },
          // Paid payment on RES_1 = 50 BAM whereas reservation.paid_amount = 100 BAM -> discrepancy!
          { id: 'pay-ok-1', reservation_id: RES_1, amount: 50, currency: 'BAM', status: 'succeeded', payment_date: '2026-11-20' },
          // Failed payment
          { id: 'pay-fail-1', reservation_id: 'res-eur', amount: 80, currency: 'EUR', status: 'failed' },
          // Pending installment on cancelled reservation must NOT trigger overdue warning
          { id: 'pay-can', reservation_id: 'res-cancelled-paid', amount: 50, currency: 'EUR', status: 'pending', due_date: '2026-11-01' },
        ],
        passengers: [
          { id: 'p-1', reservation_id: RES_1, departure_id: DEP_1, full_name: 'Amira K.' },
          { id: 'p-2', reservation_id: RES_1, departure_id: DEP_1, full_name: 'Tarik K.' },
          { id: 'p-3', reservation_id: 'res-eur', departure_id: DEP_1, full_name: 'Marko P.' },
        ],
        buildings: [],
        allocations: [],
        packageHotels: [],
        flightSegments: [],
        slotAssignments: [],
        roomAssignments: [],
        passengerGroups: [],
        waivers: [],
        costItems: [],
        inquiries: [],
        quotations: [],
      },
      'manager',
    );

    expect(result.todayKey).toBe('2026-12-02');

    const overdue = result.signals.find((s) => s.signalType === 'overdue_installments');
    expect(overdue).toBeDefined();
    expect(overdue!.count).toBe(1);
    expect(overdue!.evidence.byCurrency).toEqual({ BAM: 150 });

    const upcoming = result.signals.find((s) => s.signalType === 'upcoming_payment_deadlines');
    expect(upcoming).toBeDefined();
    expect(upcoming!.count).toBe(1);
    expect(upcoming!.evidence.byCurrency).toEqual({ EUR: 100 });

    const unpaidPreDep = result.signals.find((s) => s.signalType === 'unpaid_before_departure');
    expect(unpaidPreDep).toBeDefined();
    expect(unpaidPreDep!.evidence.byCurrency).toEqual({ BAM: 400, EUR: 200 });

    const failed = result.signals.find((s) => s.signalType === 'failed_payments');
    expect(failed?.count).toBe(1);

    const refunds = result.signals.find((s) => s.signalType === 'refund_exceptions');
    expect(refunds?.count).toBe(1);

    const discrepancy = result.signals.find((s) => s.signalType === 'payment_ledger_discrepancy');
    expect(discrepancy).toBeDefined();
    expect(discrepancy!.severity).toBe('critical');
    expect(discrepancy!.count).toBe(1);
  });

  it('prevents false operational warnings on cancelled/completed/past departures and non-applicable trips, and detects capacity conflicts', () => {
    const now = new Date('2026-12-01T10:00:00.000Z');

    const result = evaluateProactiveSignalsFromData(
      {
        orgId: ORG_A,
        now,
        departures: [
          // Cancelled departure: must NOT raise missing seats/rooms/low occupancy
          {
            id: 'dep-cancelled',
            depart_at: '2026-12-05T08:00:00.000Z',
            capacity: 40,
            booked: 2,
            status: 'cancelled',
            transport_type: 'bus',
            packages: { name: 'Cancelled Trip', transport_type: 'bus' },
          },
          // Completed departure: must NOT raise operational warnings
          {
            id: 'dep-completed',
            depart_at: '2026-12-05T08:00:00.000Z',
            capacity: 40,
            booked: 2,
            status: 'completed',
            transport_type: 'bus',
            packages: { name: 'Done Trip', transport_type: 'bus' },
          },
          // Active flight-only excursion with NO accommodation and NO bus transport, but over capacity!
          {
            id: 'dep-flight-over',
            depart_at: '2026-12-08T08:00:00.000Z',
            capacity: 2,
            booked: 3,
            status: 'active',
            transport_type: 'flight',
            packages: { name: 'Dubai Flight', transport_type: 'flight', trip_type: 'excursion' },
          },
        ],
        reservations: [
          { id: 'res-cancelled', departure_id: 'dep-cancelled', party_size: 2, status: 'confirmed' },
          { id: 'res-completed', departure_id: 'dep-completed', party_size: 2, status: 'confirmed' },
          { id: 'res-f1', departure_id: 'dep-flight-over', party_size: 3, status: 'confirmed', customer_name: 'Emina' },
        ],
        passengers: [
          { id: 'px-c1', departure_id: 'dep-cancelled', reservation_id: 'res-cancelled', full_name: 'Skip Me' },
          { id: 'px-d1', departure_id: 'dep-completed', reservation_id: 'res-completed', full_name: 'Skip Done' },
          { id: 'px-f1', departure_id: 'dep-flight-over', reservation_id: 'res-f1', full_name: 'Emina 1' },
          { id: 'px-f2', departure_id: 'dep-flight-over', reservation_id: 'res-f1', full_name: 'Emina 2' },
          { id: 'px-f3', departure_id: 'dep-flight-over', reservation_id: 'res-f1', full_name: 'Emina 3' },
        ],
        payments: [],
        buildings: [],
        allocations: [],
        packageHotels: [],
        flightSegments: [{ id: 'fl-1', departure_id: 'dep-flight-over' }],
        slotAssignments: [],
        roomAssignments: [],
        passengerGroups: [],
        waivers: [],
        costItems: [],
        inquiries: [],
        quotations: [],
      },
      'agent',
    );

    // No false seat or room warnings when departure is flight-only with no accommodation
    expect(result.signals.find((s) => s.signalType === 'missing_seat_assignments')).toBeUndefined();
    expect(result.signals.find((s) => s.signalType === 'missing_room_assignments')).toBeUndefined();
    // No financial signals leaked to agent role
    expect(result.signals.filter((s) => s.visibilityScope === 'manager')).toHaveLength(0);
    // Capacity conflict IS detected
    const capConflict = result.signals.find((s) => s.signalType === 'departure_capacity_conflict');
    expect(capConflict?.count).toBe(1);
    expect(capConflict?.severity).toBe('critical');
  });

  it('tracks signal lifecycle states and automatically reopens expired snoozes without marking active conditions resolved', () => {
    const now = new Date('2026-12-01T12:00:00.000Z');
    const result = evaluateProactiveSignalsFromData(
      {
        orgId: ORG_A,
        now,
        departures: [],
        reservations: [],
        payments: [],
        passengers: [],
        buildings: [],
        allocations: [],
        packageHotels: [],
        flightSegments: [],
        slotAssignments: [],
        roomAssignments: [],
        passengerGroups: [],
        waivers: [],
        costItems: [],
        inquiries: [
          { id: 'inq-stale', contact_name: 'Edin', stage: 'new', updated_at: '2026-11-20T10:00:00.000Z' },
        ],
        quotations: [
          { id: 'q-exp', title: 'Sarajevo Tour', status: 'sent', valid_until: '2026-12-03', updated_at: '2026-11-29T10:00:00.000Z' },
        ],
        signalStates: [
          { signal_key: 'commercial:stale_inquiries:org', status: 'acknowledged', snoozed_until: null },
          // Expired snooze must automatically reopen to 'open'
          { signal_key: 'commercial:expiring_quotations:org', status: 'snoozed', snoozed_until: '2026-12-01T10:00:00.000Z' },
        ],
      },
      'agent',
    );

    const stale = result.signals.find((s) => s.id === 'commercial:stale_inquiries:org');
    expect(stale?.resolutionStatus).toBe('acknowledged');
    expect(stale?.conditionActive).toBe(true);

    const expiring = result.signals.find((s) => s.id === 'commercial:expiring_quotations:org');
    expect(expiring?.resolutionStatus).toBe('open');
  });

  it('computes explainable Departure Readiness checklist using applicable checks only and never reports ready when a required check is blocked', () => {
    const report = evaluateDepartureReadinessFromSnapshot(
      {
        now: new Date('2026-12-01T10:00:00.000Z'),
        departure: {
          id: DEP_1,
          org_id: ORG_A,
          depart_at: '2026-12-20T08:00:00.000Z',
          return_at: '2026-12-23T20:00:00.000Z',
          capacity: 30,
          booked: 2,
          status: 'active',
          transport_type: 'bus',
          document_readiness_required: false,
          packages: { name: 'Jahorina Weekend', destination: 'Jahorina', transport_type: 'bus' },
        },
        reservations: [
          { id: RES_1, status: 'confirmed', party_size: 2, total_amount: 400, paid_amount: 400, balance_due: 0, currency: 'BAM' },
        ],
        passengers: [
          { id: 'p1', reservation_id: RES_1, full_name: 'Hana B.', seat_number: 1 },
          { id: 'p2', reservation_id: RES_1, full_name: 'Nedim B.', seat_number: null }, // Blocked bus seat!
        ],
        hasBuildings: false,
        hasAllocations: false,
        hasPackageHotels: false,
      },
      'agent',
    );

    expect(report.overallStatus).toBe('not_ready');
    expect(report.blockerCount).toBeGreaterThan(0);
    // Accommodation and travel_documentation are not applicable and must not inflate/penalize score denominator
    const accCheck = report.checks.find((c) => c.id === 'accommodation_assignments');
    const docCheck = report.checks.find((c) => c.id === 'travel_documentation');
    expect(accCheck?.status).toBe('not_applicable');
    expect(docCheck?.status).toBe('not_applicable');
    expect(report.applicableCount).toBe(4); // passenger_info, reservation_status, transport_assignments, manifest_readiness
  });

  it('enforces cross-tenant isolation, RBAC (403 on viewer & agent financial mutations), Daily Briefing cache deduplication, and deterministic fallback when AI provider fails', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', proactiveRouter);

    // 1. Viewer role rejected on proactive endpoints
    currentRole = 'viewer';
    const viewerRes = await request(app).get('/api/ai/proactive-signals');
    expect(viewerRes.status).toBe(403);

    // 2. Agent blocked from mutating financial signal state or threshold settings
    currentRole = 'agent';
    const agentFinMut = await request(app)
      .post('/api/ai/proactive-signals/financial:overdue_installments:org/state')
      .send({ action: 'acknowledge' });
    expect(agentFinMut.status).toBe(403);

    const agentSettings = await request(app).get('/api/ai/signals/settings');
    expect(agentSettings.status).toBe(403);

    // 3. Cross-tenant departure readiness returns 404 when departure belongs to another org
    currentRole = 'manager';
    currentOrgId = ORG_B;
    mockFrom.mockImplementation(() => buildChain([], null, null));
    const crossTenant = await request(app).get(`/api/ai/departures/${DEP_1}/readiness`);
    expect(crossTenant.status).toBe(404);

    // 4. Daily Briefing deterministic cache + deduplication + provider fallback
    currentOrgId = ORG_A;
    mockRpc.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'inquiries') {
        return buildChain([
          { id: 'inq-1', contact_name: 'Jasmin', destination: 'Istanbul', stage: 'new', updated_at: '2026-11-10T10:00:00.000Z' },
        ]);
      }
      if (table === 'ai_signal_settings') {
        return buildChain([], null, null);
      }
      return buildChain([]);
    });

    const firstBriefing = await request(app).get('/api/ai/briefing');
    expect(firstBriefing.status).toBe(200);
    expect(firstBriefing.body.cached).toBe(false);
    expect(firstBriefing.body.headline.pendingReservationsCount).toBe(0);
    expect(mockExecuteCompletion).not.toHaveBeenCalled(); // Zero LLM calls on dashboard briefing load!

    const secondBriefing = await request(app).get('/api/ai/briefing');
    expect(secondBriefing.status).toBe(200);
    expect(secondBriefing.body.cached).toBe(true);

    // Provider error triggers graceful deterministic BS fallback narrative
    mockExecuteCompletion.mockRejectedValueOnce(new Error('NO_ACTIVE_AI_PROVIDER'));
    const narrativeRes = await request(app).post('/api/ai/briefing/narrative').send({ locale: 'bs' });
    expect(narrativeRes.status).toBe(200);
    expect(narrativeRes.body.fallback).toBe(true);
    expect(narrativeRes.body.narrative).toContain('Dnevni pregled agencije');
  });
});
