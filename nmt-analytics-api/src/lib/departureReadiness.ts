import { supabaseAdmin } from './supabase';
import {
  TRAVEL_TIMEZONE,
  computePassengerDocumentReadiness,
  summarizeDocumentReadiness,
  toTravelDateKey,
} from './documentReadiness';
import { fromMoneyCents, normalizeCurrency, toMoneyCents } from './currency';
import { calculateRemainingAmount, resolveDepartureCapabilities } from '../utils/business';
import { hasAccess } from '../types/roles';

export type ReadinessCheckStatus = 'passed' | 'warning' | 'blocked' | 'not_applicable';

export type ReadinessCheckId =
  | 'passenger_info'
  | 'reservation_status'
  | 'payment_status'
  | 'transport_assignments'
  | 'accommodation_assignments'
  | 'travel_documentation'
  | 'manifest_readiness';

export interface DepartureReadinessCheck {
  id: ReadinessCheckId;
  applicable: boolean;
  required: boolean;
  status: ReadinessCheckStatus;
  passedCount: number;
  totalCount: number;
  summary: string;
  evidence: Record<string, any>;
  actionRoute: string;
  aiPromptEn: string;
  aiPromptBs: string;
}

export type OverallReadinessStatus =
  | 'cancelled'
  | 'completed'
  | 'not_ready'
  | 'attention_needed'
  | 'ready';

export interface DepartureReadinessReport {
  departureId: string;
  packageName: string;
  destination: string;
  departAt: string;
  returnAt: string | null;
  departureStatus: 'active' | 'cancelled' | 'completed';
  overallStatus: OverallReadinessStatus;
  readinessPercent: number;
  applicableCount: number;
  passedChecksCount: number;
  blockerCount: number;
  warningCount: number;
  booked: number;
  capacity: number;
  roleScope: 'full_financial' | 'operational';
  evaluatedAt: string;
  checks: DepartureReadinessCheck[];
}

export interface DepartureReadinessSnapshot {
  departure: {
    id: string;
    org_id: string;
    depart_at: string;
    return_at?: string | null;
    capacity: number;
    booked?: number | null;
    status: string;
    transport_type?: string | null;
    flight_id?: string | null;
    document_readiness_required?: boolean | null;
    traveler_requirements?: unknown;
    package_id?: string | null;
    packages?: {
      id?: string;
      name?: string;
      destination?: string;
      transport_type?: string | null;
      trip_type?: string | null;
      traveler_requirements?: unknown;
    } | null;
  };
  reservations: Array<{
    id: string;
    status: string;
    party_size: number | null;
    balance_due?: number | null;
    total_amount?: number | null;
    paid_amount?: number | null;
    currency?: string | null;
    customer_name?: string | null;
  }>;
  passengers: Array<{
    id: string;
    reservation_id?: string | null;
    full_name?: string | null;
    seat_number?: number | string | null;
    id_document_type?: string | null;
    id_document_number?: string | null;
    id_document_expiry?: string | null;
    nationality?: string | null;
    date_of_birth?: string | null;
  }>;
  overdueInstallments?: Array<{
    id: string;
    reservation_id: string;
    amount: number;
    currency?: string | null;
    due_date: string;
  }>;
  hasFlightSegments?: boolean;
  hasBuildings?: boolean;
  hasPackageHotels?: boolean;
  hasAllocations?: boolean;
  assignedAccommodationPassengerIds?: Iterable<string>;
  splitGroupCount?: number;
  unsignedWaiverCount?: number;
  supplierUnconfirmedCount?: number;
  supplierTotalCount?: number;
  now?: Date;
}

function addCurrencyAmount(map: Record<string, number>, currency: string | null | undefined, amount: number): void {
  const code = normalizeCurrency(currency);
  const cents = toMoneyCents(amount);
  if (cents <= 0) return;
  const currentCents = toMoneyCents(map[code] || 0);
  map[code] = fromMoneyCents(currentCents + cents);
}

function formatCurrencyTotals(byCurrency: Record<string, number>): string {
  const parts = Object.entries(byCurrency)
    .filter(([, amt]) => amt > 0)
    .map(([cur, amt]) => `${amt.toFixed(2)} ${cur}`);
  return parts.join(' + ');
}

/**
 * Pure deterministic evaluator for Departure Readiness.
 * Non-applicable checks stay marked `not_applicable` and are excluded from the score.
 * A departure is never reported as `ready` while any required check is `blocked`.
 */
export function evaluateDepartureReadinessFromSnapshot(
  snapshot: DepartureReadinessSnapshot,
  userRole: string,
): DepartureReadinessReport {
  const now = snapshot.now ?? new Date();
  const todayKey = toTravelDateKey(now.toISOString(), TRAVEL_TIMEZONE) || now.toISOString().slice(0, 10);
  const dep = snapshot.departure;
  const pkg = dep.packages || null;
  const isManager = hasAccess('manager', userRole);
  const depStatus = (dep.status === 'cancelled' || dep.status === 'completed' ? dep.status : 'active') as
    | 'active'
    | 'cancelled'
    | 'completed';
  const baseRoute = `/departures/${dep.id}`;

  const activeReservations = snapshot.reservations.filter((r) => r.status !== 'cancelled');
  const activeResIds = new Set(activeReservations.map((r) => r.id));
  const activePassengers = snapshot.passengers.filter(
    (p) => !p.reservation_id || activeResIds.has(p.reservation_id),
  );

  // Canonical booked headcount matches departureCapacity semantics
  const paxByRes = new Map<string, number>();
  for (const p of activePassengers) {
    if (p.reservation_id) {
      paxByRes.set(p.reservation_id, (paxByRes.get(p.reservation_id) || 0) + 1);
    }
  }
  let computedBooked = 0;
  for (const r of activeReservations) {
    const count = paxByRes.get(r.id);
    computedBooked += count && count > 0 ? count : Math.max(0, Number(r.party_size || 0));
  }
  const booked = Math.max(computedBooked, Number(dep.booked || 0));
  const capacity = Number(dep.capacity || 0);

  if (depStatus !== 'active') {
    const label = depStatus === 'cancelled' ? 'Departure is cancelled' : 'Departure is completed';
    return {
      departureId: dep.id,
      packageName: pkg?.name || pkg?.destination || 'Departure',
      destination: pkg?.destination || '',
      departAt: dep.depart_at,
      returnAt: dep.return_at || null,
      departureStatus: depStatus,
      overallStatus: depStatus,
      readinessPercent: depStatus === 'completed' ? 100 : 0,
      applicableCount: 0,
      passedChecksCount: 0,
      blockerCount: 0,
      warningCount: 0,
      booked,
      capacity,
      roleScope: isManager ? 'full_financial' : 'operational',
      evaluatedAt: now.toISOString(),
      checks: [
        {
          id: 'manifest_readiness',
          applicable: false,
          required: false,
          status: 'not_applicable',
          passedCount: 0,
          totalCount: 0,
          summary: label,
          evidence: { departureStatus: depStatus },
          actionRoute: baseRoute,
          aiPromptEn: `Review ${depStatus} status for ${pkg?.name || 'this departure'}.`,
          aiPromptBs: `Pregledaj status (${depStatus}) za polazak ${pkg?.name || 'ovaj polazak'}.`,
        },
      ],
    };
  }

  const hasAccommodation = Boolean(snapshot.hasBuildings || snapshot.hasPackageHotels || snapshot.hasAllocations);
  const capabilities = resolveDepartureCapabilities(
    dep,
    pkg,
    hasAccommodation,
    snapshot.hasFlightSegments ? [true] : [],
  );

  const checks: DepartureReadinessCheck[] = [];

  // 1. Passenger info completeness
  const expectedPax = activeReservations.reduce((sum, r) => sum + Math.max(1, Number(r.party_size || 1)), 0);
  const registeredPax = activePassengers.length;
  const unnamedPax = activePassengers.filter((p) => !p.full_name || !String(p.full_name).trim()).length;
  const missingPaxCount = Math.max(0, expectedPax - registeredPax);
  if (activeReservations.length === 0) {
    checks.push({
      id: 'passenger_info',
      applicable: false,
      required: false,
      status: 'not_applicable',
      passedCount: 0,
      totalCount: 0,
      summary: 'No active reservations recorded yet',
      evidence: { expectedPax: 0, registeredPax: 0 },
      actionRoute: baseRoute,
      aiPromptEn: 'Check passenger roster requirements for this departure.',
      aiPromptBs: 'Provjeri zahtjeve za spisak putnika na ovom polasku.',
    });
  } else {
    const completePax = Math.max(0, expectedPax - missingPaxCount - unnamedPax);
    const paxStatus: ReadinessCheckStatus =
      missingPaxCount > 0 || unnamedPax > 0 ? 'blocked' : 'passed';
    checks.push({
      id: 'passenger_info',
      applicable: true,
      required: true,
      status: paxStatus,
      passedCount: completePax,
      totalCount: expectedPax,
      summary:
        paxStatus === 'passed'
          ? `${registeredPax}/${expectedPax} passengers registered`
          : `${missingPaxCount} missing passenger record(s)${unnamedPax > 0 ? `, ${unnamedPax} missing name(s)` : ''}`,
      evidence: { expectedPax, registeredPax, missingPaxCount, unnamedPax },
      actionRoute: `${baseRoute}?tab=passengers`,
      aiPromptEn: 'List reservations on this departure missing passenger details.',
      aiPromptBs: 'Navedi rezervacije na ovom polasku kojima nedostaju podaci o putnicima.',
    });
  }

  // 2. Reservation status
  if (activeReservations.length === 0) {
    checks.push({
      id: 'reservation_status',
      applicable: false,
      required: false,
      status: 'not_applicable',
      passedCount: 0,
      totalCount: 0,
      summary: 'No active reservations on this departure',
      evidence: { total: 0, pending: 0 },
      actionRoute: baseRoute,
      aiPromptEn: 'Review reservation status for this departure.',
      aiPromptBs: 'Pregledaj statuse rezervacija na ovom polasku.',
    });
  } else {
    const pendingRes = activeReservations.filter((r) => r.status === 'pending');
    const confirmedCount = activeReservations.length - pendingRes.length;
    checks.push({
      id: 'reservation_status',
      applicable: true,
      required: true,
      status: pendingRes.length > 0 ? 'warning' : 'passed',
      passedCount: confirmedCount,
      totalCount: activeReservations.length,
      summary:
        pendingRes.length === 0
          ? `${confirmedCount}/${activeReservations.length} reservations confirmed`
          : `${pendingRes.length} pending reservation(s) awaiting confirmation`,
      evidence: { total: activeReservations.length, confirmed: confirmedCount, pending: pendingRes.length },
      actionRoute: baseRoute,
      aiPromptEn: 'Review pending reservations awaiting confirmation on this departure.',
      aiPromptBs: 'Pregledaj rezervacije na čekanju koje čekaju potvrdu na ovom polasku.',
    });
  }

  // 3. Payment status (manager+ only — agents receive non_applicable redacted status? Better: omit financial details cleanly!)
  if (isManager && activeReservations.length > 0) {
    const unpaidByCurrency: Record<string, number> = {};
    const overdueByCurrency: Record<string, number> = {};
    let unpaidCount = 0;
    for (const r of activeReservations) {
      const rem = calculateRemainingAmount(Number(r.total_amount ?? 0), Number(r.paid_amount ?? 0));
      const balance = Math.max(rem, Number(r.balance_due || 0));
      if (toMoneyCents(balance) > 0) {
        unpaidCount += 1;
        addCurrencyAmount(unpaidByCurrency, r.currency, balance);
      }
    }
    const overdueList = (snapshot.overdueInstallments || []).filter((inst) => inst.due_date < todayKey);
    for (const inst of overdueList) {
      addCurrencyAmount(overdueByCurrency, inst.currency, Number(inst.amount || 0));
    }
    const hasOverdue = overdueList.length > 0;
    const status: ReadinessCheckStatus = hasOverdue ? 'blocked' : unpaidCount > 0 ? 'warning' : 'passed';
    checks.push({
      id: 'payment_status',
      applicable: true,
      required: hasOverdue,
      status,
      passedCount: activeReservations.length - unpaidCount,
      totalCount: activeReservations.length,
      summary:
        status === 'passed'
          ? 'All active reservations paid in full'
          : hasOverdue
            ? `${overdueList.length} overdue installment(s) (${formatCurrencyTotals(overdueByCurrency)})`
            : `${unpaidCount} reservation(s) with open balance (${formatCurrencyTotals(unpaidByCurrency)})`,
      evidence: {
        unpaidReservationCount: unpaidCount,
        unpaidByCurrency,
        overdueInstallmentCount: overdueList.length,
        overdueByCurrency,
      },
      actionRoute: '/payments',
      aiPromptEn: 'Summarize unpaid balances and overdue installments by currency for this departure.',
      aiPromptBs: 'Prikaži otvorene bilanse i dospjele rate po valutama za ovaj polazak.',
    });
  } else {
    checks.push({
      id: 'payment_status',
      applicable: false,
      required: false,
      status: 'not_applicable',
      passedCount: 0,
      totalCount: 0,
      summary: isManager ? 'No active reservations with payment obligations' : 'Financial status visible to managers only',
      evidence: {},
      actionRoute: baseRoute,
      aiPromptEn: 'Check reservation payment status for this departure.',
      aiPromptBs: 'Provjeri status naplate rezervacija za ovaj polazak.',
    });
  }

  // 4. Transport assignments (only when departure uses bus or flight)
  if (capabilities.hasBusTransport) {
    const seatedCount = activePassengers.filter(
      (p) => p.seat_number !== null && p.seat_number !== undefined && Number(p.seat_number) > 0,
    ).length;
    const unseatedCount = Math.max(0, activePassengers.length - seatedCount);
    const busBlocked = activePassengers.length > 0 && unseatedCount > 0;
    checks.push({
      id: 'transport_assignments',
      applicable: true,
      required: true,
      status: busBlocked ? 'blocked' : 'passed',
      passedCount: seatedCount,
      totalCount: activePassengers.length,
      summary: busBlocked
        ? `${unseatedCount} of ${activePassengers.length} passenger(s) missing bus seat assignment`
        : `${seatedCount}/${activePassengers.length} bus seats assigned`,
      evidence: { mode: 'bus', seatedCount, unseatedCount, totalPassengers: activePassengers.length },
      actionRoute: `${baseRoute}?tab=seats`,
      aiPromptEn: 'Identify passengers missing bus seat assignments on this departure.',
      aiPromptBs: 'Pronađi putnike bez dodijeljenog sjedišta na ovom polasku.',
    });
  } else if (capabilities.hasFlight) {
    const configured = capabilities.flightConfigured !== false;
    checks.push({
      id: 'transport_assignments',
      applicable: true,
      required: true,
      status: configured ? 'passed' : 'blocked',
      passedCount: configured ? 1 : 0,
      totalCount: 1,
      summary: configured ? 'Flight schedule configured' : 'Flight segments not yet configured',
      evidence: { mode: 'flight', flightConfigured: configured },
      actionRoute: `${baseRoute}?tab=flights`,
      aiPromptEn: 'Check flight configuration requirements for this departure.',
      aiPromptBs: 'Provjeri konfiguraciju leta za ovaj polazak.',
    });
  } else {
    checks.push({
      id: 'transport_assignments',
      applicable: false,
      required: false,
      status: 'not_applicable',
      passedCount: 0,
      totalCount: 0,
      summary: 'No managed transport required for this trip',
      evidence: { mode: 'none' },
      actionRoute: baseRoute,
      aiPromptEn: 'Review transport setup for this departure.',
      aiPromptBs: 'Pregledaj postavke prevoza za ovaj polazak.',
    });
  }

  // 5. Accommodation assignments (only when trip includes accommodation)
  if (capabilities.hasAccommodation) {
    const assignedSet = new Set(snapshot.assignedAccommodationPassengerIds || []);
    const assignedCount = activePassengers.filter((p) => assignedSet.has(p.id)).length;
    const unassignedCount = Math.max(0, activePassengers.length - assignedCount);
    const splitGroups = Number(snapshot.splitGroupCount || 0);
    const roomsConfigured = Boolean(snapshot.hasBuildings || snapshot.hasAllocations);

    let accStatus: ReadinessCheckStatus = 'passed';
    if (!roomsConfigured && activePassengers.length > 0) accStatus = 'blocked';
    else if (unassignedCount > 0) accStatus = 'blocked';
    else if (splitGroups > 0) accStatus = 'warning';

    checks.push({
      id: 'accommodation_assignments',
      applicable: true,
      required: true,
      status: accStatus,
      passedCount: assignedCount,
      totalCount: activePassengers.length,
      summary: !roomsConfigured && activePassengers.length > 0
        ? 'Accommodation buildings/allocations not configured yet'
        : unassignedCount > 0
          ? `${unassignedCount} passenger(s) missing room assignment`
          : splitGroups > 0
            ? `${splitGroups} group(s) only partially assigned to rooms`
            : `${assignedCount}/${activePassengers.length} passengers assigned to rooms`,
      evidence: {
        roomsConfigured,
        assignedCount,
        unassignedCount,
        splitGroups,
        totalPassengers: activePassengers.length,
      },
      actionRoute: `${baseRoute}?tab=rooming`,
      aiPromptEn: 'Review hotel rooming assignments and any split passenger groups on this departure.',
      aiPromptBs: 'Pregledaj raspored soba i nepotpune grupe putnika na ovom polasku.',
    });
  } else {
    checks.push({
      id: 'accommodation_assignments',
      applicable: false,
      required: false,
      status: 'not_applicable',
      passedCount: 0,
      totalCount: 0,
      summary: 'No accommodation included for this departure',
      evidence: { hasAccommodation: false },
      actionRoute: baseRoute,
      aiPromptEn: 'Check accommodation setup for this departure.',
      aiPromptBs: 'Provjeri smještaj za ovaj polazak.',
    });
  }

  // 6. Travel documentation & issued waivers
  const unsignedWaivers = Number(snapshot.unsignedWaiverCount || 0);
  if (capabilities.needTravelDocuments || unsignedWaivers > 0) {
    const readinessCtx = {
      needTravelDocuments: capabilities.needTravelDocuments,
      travelerRequirements: capabilities.travelerRequirements,
      departDateKey: toTravelDateKey(dep.depart_at, TRAVEL_TIMEZONE),
      returnDateKey: toTravelDateKey(dep.return_at || null, TRAVEL_TIMEZONE),
    };
    const entries: Array<[string, ReturnType<typeof computePassengerDocumentReadiness>]> = activePassengers.map((p) => [
      p.id,
      computePassengerDocumentReadiness(p, readinessCtx),
    ]);
    const docSummary = summarizeDocumentReadiness(capabilities.needTravelDocuments, entries);
    const docIssues = docSummary.missing + docSummary.expiredBeforeDeparture + docSummary.expiredBeforeReturn;
    const totalChecked = (capabilities.needTravelDocuments ? activePassengers.length : 0) + (unsignedWaivers > 0 ? unsignedWaivers : 0);
    const readyCount = Math.max(0, totalChecked - docIssues - unsignedWaivers);
    const docBlocked = docIssues > 0 || unsignedWaivers > 0;
    checks.push({
      id: 'travel_documentation',
      applicable: true,
      required: true,
      status: docBlocked ? 'blocked' : 'passed',
      passedCount: readyCount,
      totalCount: totalChecked,
      summary: docBlocked
        ? `${docIssues} document issue(s)${unsignedWaivers > 0 ? `, ${unsignedWaivers} unsigned waiver(s)` : ''}`
        : 'All required passenger documents valid for trip dates',
      evidence: {
        needTravelDocuments: capabilities.needTravelDocuments,
        missing: docSummary.missing,
        expiredBeforeDeparture: docSummary.expiredBeforeDeparture,
        expiredBeforeReturn: docSummary.expiredBeforeReturn,
        unsignedWaivers,
      },
      actionRoute: `${baseRoute}?tab=passengers`,
      aiPromptEn: 'List passengers with missing or expiring travel documents on this departure.',
      aiPromptBs: 'Prikaži putnike kojima nedostaju ili ističu putni dokumenti za ovaj polazak.',
    });
  } else {
    checks.push({
      id: 'travel_documentation',
      applicable: false,
      required: false,
      status: 'not_applicable',
      passedCount: 0,
      totalCount: 0,
      summary: 'Travel documents not required for this departure',
      evidence: { needTravelDocuments: false, unsignedWaivers: 0 },
      actionRoute: baseRoute,
      aiPromptEn: 'Check traveler document rules for this departure.',
      aiPromptBs: 'Provjeri pravila za dokumente putnika na ovom polasku.',
    });
  }

  // 7. Manifest & supplier operational readiness
  const capacityExceeded = capacity > 0 && booked > capacity;
  const supplierTotal = isManager ? Number(snapshot.supplierTotalCount || 0) : 0;
  const supplierUnconfirmed = isManager ? Number(snapshot.supplierUnconfirmedCount || 0) : 0;
  const operationalSubBlockers = checks.filter(
    (c) => c.id !== 'manifest_readiness' && c.id !== 'payment_status' && c.required && c.status === 'blocked',
  ).length;
  const manifestBlocked = capacityExceeded || operationalSubBlockers > 0;
  const manifestWarning = !manifestBlocked && supplierUnconfirmed > 0;
  checks.push({
    id: 'manifest_readiness',
    applicable: activeReservations.length > 0 || supplierTotal > 0,
    required: true,
    status:
      activeReservations.length === 0 && supplierTotal === 0
        ? 'not_applicable'
        : manifestBlocked
          ? 'blocked'
          : manifestWarning
            ? 'warning'
            : 'passed',
    passedCount: manifestBlocked ? 0 : 1,
    totalCount: 1,
    summary: capacityExceeded
      ? `Capacity exceeded (${booked}/${capacity} booked)`
      : operationalSubBlockers > 0
        ? `${operationalSubBlockers} operational blocker(s) remain before manifest lock`
        : supplierUnconfirmed > 0
          ? `${supplierUnconfirmed} unconfirmed supplier cost item(s)`
          : 'Operational manifest checks clear',
    evidence: {
      booked,
      capacity,
      capacityExceeded,
      operationalSubBlockers,
      ...(isManager ? { supplierTotal, supplierUnconfirmed } : {}),
    },
    actionRoute: baseRoute,
    aiPromptEn: 'Give a pre-departure manifest readiness summary and remaining blockers.',
    aiPromptBs: 'Daj sažetak spremnosti manifesta prije polaska i preostale blokere.',
  });

  const applicableChecks = checks.filter((c) => c.status !== 'not_applicable');
  const passedChecksCount = applicableChecks.filter((c) => c.status === 'passed').length;
  const blockerCount = applicableChecks.filter((c) => c.required && c.status === 'blocked').length;
  const warningCount = applicableChecks.filter((c) => c.status === 'warning').length;
  const readinessPercent =
    applicableChecks.length > 0 ? Math.round((passedChecksCount / applicableChecks.length) * 100) : 100;

  // Never report `ready` while any required check is blocked
  const overallStatus: OverallReadinessStatus =
    blockerCount > 0 ? 'not_ready' : warningCount > 0 ? 'attention_needed' : 'ready';

  return {
    departureId: dep.id,
    packageName: pkg?.name || pkg?.destination || 'Departure',
    destination: pkg?.destination || '',
    departAt: dep.depart_at,
    returnAt: dep.return_at || null,
    departureStatus: depStatus,
    overallStatus,
    readinessPercent,
    applicableCount: applicableChecks.length,
    passedChecksCount,
    blockerCount,
    warningCount,
    booked,
    capacity,
    roleScope: isManager ? 'full_financial' : 'operational',
    evaluatedAt: now.toISOString(),
    checks,
  };
}

/**
 * Loads org-scoped departure data and computes its deterministic readiness checklist.
 * Returns null when departure does not exist in `orgId`.
 */
export async function computeDepartureReadiness(
  orgId: string,
  departureId: string,
  userRole: string,
): Promise<DepartureReadinessReport | null> {
  const { data: departure, error: depErr } = await supabaseAdmin
    .from('departures')
    .select(
      'id, org_id, package_id, depart_at, return_at, capacity, booked, status, transport_type, flight_id, document_readiness_required, traveler_requirements, packages(id, name, destination, transport_type, trip_type, traveler_requirements)',
    )
    .eq('id', departureId)
    .eq('org_id', orgId)
    .maybeSingle();

  if (depErr) throw depErr;
  if (!departure) return null;

  const isManager = hasAccess('manager', userRole);
  const depAny = departure as any;

  const [
    resOut,
    paxOut,
    flightsOut,
    buildingsOut,
    allocOut,
    pkgHotelsOut,
    slotAssignOut,
    roomAssignOut,
    groupsOut,
    waiverOut,
    supplierOut,
  ] = await Promise.all([
    supabaseAdmin
      .from('reservations')
      .select('id, status, party_size, total_amount, paid_amount, balance_due, currency, customer_name')
      .eq('org_id', orgId)
      .eq('departure_id', departureId),
    supabaseAdmin
      .from('departure_passengers')
      .select('id, reservation_id, full_name, seat_number, id_document_type, id_document_number, id_document_expiry, nationality, date_of_birth')
      .eq('org_id', orgId)
      .eq('departure_id', departureId),
    supabaseAdmin.from('departure_flights').select('id').eq('org_id', orgId).eq('departure_id', departureId).limit(1),
    supabaseAdmin.from('accommodation_buildings').select('id').eq('org_id', orgId).eq('departure_id', departureId).limit(1),
    supabaseAdmin.from('hotel_allocations').select('id').eq('org_id', orgId).eq('departure_id', departureId).limit(1),
    depAny.package_id
      ? supabaseAdmin.from('package_hotels').select('id').eq('org_id', orgId).eq('package_id', depAny.package_id).limit(1)
      : Promise.resolve({ data: [] as any[] }),
    supabaseAdmin.from('departure_room_slot_assignments').select('passenger_id').eq('org_id', orgId).eq('departure_id', departureId),
    supabaseAdmin.from('accommodation_assignments').select('passenger_id').eq('org_id', orgId).not('passenger_id', 'is', null),
    supabaseAdmin
      .from('trip_passenger_groups')
      .select('id, members:trip_passenger_group_members(passenger_id)')
      .eq('org_id', orgId)
      .eq('departure_id', departureId),
    supabaseAdmin
      .from('waiver_tokens')
      .select('id')
      .eq('org_id', orgId)
      .eq('departure_id', departureId)
      .is('consumed_at', null)
      .is('revoked_at', null),
    isManager
      ? supabaseAdmin
          .from('departure_cost_items')
          .select('id, confirmation_status')
          .eq('org_id', orgId)
          .eq('departure_id', departureId)
      : Promise.resolve({ data: [] as any[] }),
  ]);

  if (resOut.error) throw resOut.error;
  if (paxOut.error) throw paxOut.error;

  const reservations = (resOut.data || []) as any[];
  const reservationIds = reservations.filter((r) => r.status !== 'cancelled').map((r) => r.id);

  let overdueInstallments: any[] = [];
  if (isManager && reservationIds.length > 0) {
    const todayKey = toTravelDateKey(new Date().toISOString(), TRAVEL_TIMEZONE) || new Date().toISOString().slice(0, 10);
    const { data: instRows } = await supabaseAdmin
      .from('payments')
      .select('id, reservation_id, amount, currency, due_date')
      .eq('org_id', orgId)
      .eq('status', 'pending')
      .lt('due_date', todayKey)
      .not('due_date', 'is', null)
      .in('reservation_id', reservationIds);
    overdueInstallments = instRows || [];
  }

  const assignedSet = new Set<string>();
  for (const r of (slotAssignOut.data || []) as any[]) {
    if (r.passenger_id) assignedSet.add(r.passenger_id);
  }
  for (const r of (roomAssignOut.data || []) as any[]) {
    if (r.passenger_id) assignedSet.add(r.passenger_id);
  }

  let splitGroupCount = 0;
  for (const g of (groupsOut.data || []) as any[]) {
    const memberIds = (g.members || []).map((m: any) => m.passenger_id).filter(Boolean);
    if (memberIds.length < 2) continue;
    const assignedInGroup = memberIds.filter((id: string) => assignedSet.has(id)).length;
    if (assignedInGroup > 0 && assignedInGroup < memberIds.length) {
      splitGroupCount += 1;
    }
  }

  const supplierRows = (supplierOut.data || []) as any[];
  const supplierUnconfirmedCount = supplierRows.filter(
    (s) => s.confirmation_status !== 'confirmed' && s.confirmation_status !== 'cancelled',
  ).length;

  return evaluateDepartureReadinessFromSnapshot(
    {
      departure: depAny,
      reservations,
      passengers: (paxOut.data || []) as any[],
      overdueInstallments,
      hasFlightSegments: (flightsOut.data || []).length > 0,
      hasBuildings: (buildingsOut.data || []).length > 0,
      hasAllocations: (allocOut.data || []).length > 0,
      hasPackageHotels: (pkgHotelsOut.data || []).length > 0,
      assignedAccommodationPassengerIds: assignedSet,
      splitGroupCount,
      unsignedWaiverCount: (waiverOut.data || []).length,
      supplierTotalCount: supplierRows.length,
      supplierUnconfirmedCount,
    },
    userRole,
  );
}
