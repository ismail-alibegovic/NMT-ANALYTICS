import { supabaseAdmin } from './supabase';
import { normalizeCurrency, toMoneyCents, fromMoneyCents } from './currency';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGER_ROLES = new Set(['manager', 'director', 'super_admin']);

export interface AiPageContextInput {
  module?: string;
  route?: string;
  entityType?: string;
  entityId?: string;
  selectedEntityIds?: string[];
  filters?: Record<string, unknown>;
  locale?: 'bs' | 'en';
}

export interface VerifiedEntityRef {
  type: 'reservation' | 'departure' | 'package' | 'customer' | 'quotation' | 'inquiry' | 'hotel' | 'itinerary';
  label: string;
  route: string;
}

export interface ResolvedPageContext {
  module: string;
  route: string | null;
  entityType: string | null;
  entityId: string | null;
  entityLabel: string | null;
  selectedCount: number;
  filters: Record<string, string | number | boolean>;
}

export type AiRichCard =
  | {
      type: 'entity_summary';
      entityType: string;
      title: string;
      subtitle?: string;
      route: string;
      metrics: Array<{ label: string; value: string }>;
      missingFields?: string[];
    }
  | {
      type: 'departure_capacity';
      title: string;
      items: Array<{
        id: string;
        packageName: string;
        destination?: string;
        departAt: string;
        capacity: number;
        booked: number;
        availableSeats: number;
        route: string;
      }>;
    }
  | {
      type: 'balance_table';
      title: string;
      items: Array<{
        id: string;
        customerName: string;
        packageName?: string | null;
        balanceDue: number;
        currency: string;
        route: string;
      }>;
      totalByCurrency: Record<string, number>;
    }
  | {
      type: 'financial_summary';
      title: string;
      receivedByCurrency: Record<string, number>;
      refundsByCurrency: Record<string, number>;
      unpaidObligationsByCurrency: Record<string, number>;
    }
  | {
      type: 'operational_warning';
      title: string;
      items: Array<{
        label: string;
        count: number;
        route: string;
        severity: 'high' | 'medium' | 'info';
      }>;
    }
  | {
      type: 'passenger_list';
      title: string;
      route: string;
      totalCount: number;
      items: Array<{
        id: string;
        fullName: string;
        seatNumber: string | null;
        roomAssigned: boolean;
      }>;
    };

function sanitizeFilters(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 12)) {
    if (typeof k !== 'string' || k.length > 40) continue;
    if (typeof v === 'string' && v.length <= 120) out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

export function isValidUuid(id?: string | null): id is string {
  return Boolean(id && UUID_RE.test(id));
}

export async function resolveAuthorizedPageContext(
  orgId: string,
  userRole: string,
  pageContext?: AiPageContextInput,
): Promise<{
  resolvedContext: ResolvedPageContext;
  focusedData: Record<string, any> | null;
  entityRefs: Record<string, VerifiedEntityRef>;
}> {
  const isManagerPlus = MANAGER_ROLES.has((userRole || '').toLowerCase());
  const entityType = pageContext?.entityType?.trim() || null;
  const entityId = isValidUuid(pageContext?.entityId) ? pageContext!.entityId! : null;
  const selectedIds = Array.isArray(pageContext?.selectedEntityIds)
    ? pageContext!.selectedEntityIds.filter((id) => isValidUuid(id)).slice(0, 10)
    : [];

  const resolvedContext: ResolvedPageContext = {
    module: (pageContext?.module || 'general').slice(0, 60),
    route: typeof pageContext?.route === 'string' ? pageContext.route.slice(0, 200) : null,
    entityType,
    entityId,
    entityLabel: null,
    selectedCount: selectedIds.length,
    filters: sanitizeFilters(pageContext?.filters),
  };

  const entityRefs: Record<string, VerifiedEntityRef> = {};
  let focusedData: Record<string, any> | null = null;

  try {
    if (entityType === 'customer' && entityId) {
      const [{ data: cust }, { data: resRows }] = await Promise.all([
        supabaseAdmin
          .from('customers')
          .select('id, full_name, phone, email')
          .eq('id', entityId)
          .eq('org_id', orgId)
          .maybeSingle(),
        supabaseAdmin
          .from('reservations')
          .select(
            isManagerPlus
              ? 'id, status, party_size, total_amount, paid_amount, balance_due, currency, departure_id, departures(depart_at, packages(name))'
              : 'id, status, party_size, departure_id, departures(depart_at, packages(name))',
          )
          .eq('org_id', orgId)
          .eq('customer_id', entityId)
          .neq('status', 'cancelled')
          .order('created_at', { ascending: false })
          .limit(10),
      ]);

      if (cust) {
        resolvedContext.entityLabel = cust.full_name;
        const route = `/customers/${cust.id}`;
        entityRefs[route] = { type: 'customer', label: cust.full_name, route };
        const activeRes = (resRows || []) as any[];
        const openCentsByCurrency: Record<string, number> = {};
        if (isManagerPlus) {
          for (const r of activeRes) {
            const dueCents = toMoneyCents(r.balance_due);
            if (dueCents > 0) {
              const cur = normalizeCurrency(r.currency);
              openCentsByCurrency[cur] = (openCentsByCurrency[cur] || 0) + dueCents;
            }
            entityRefs[`/reservations/${r.id}`] = {
              type: 'reservation',
              label: `${cust.full_name}${r.departures?.packages?.name ? ` · ${r.departures.packages.name}` : ''}`,
              route: `/reservations/${r.id}`,
            };
          }
        }
        const openByCurrency = Object.fromEntries(
          Object.entries(openCentsByCurrency)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([cur, cents]) => [cur, fromMoneyCents(cents)]),
        );
        focusedData = {
          entityType: 'customer',
          customer: cust,
          reservationsCount: activeRes.length,
          ...(isManagerPlus ? { openBalanceByCurrency: openByCurrency } : {}),
          reservations: activeRes,
        };
      }
    } else if (entityType === 'departure' && entityId) {
      const [{ data: dep }, { data: paxRows }, { data: roomRows }, { data: resRows }] = await Promise.all([
        supabaseAdmin
          .from('departures')
          .select('id, depart_at, return_at, capacity, booked, status, transport_type, packages(id, name, destination)')
          .eq('id', entityId)
          .eq('org_id', orgId)
          .maybeSingle(),
        supabaseAdmin
          .from('departure_passengers')
          .select('id, full_name, seat_number, reservation_id')
          .eq('org_id', orgId)
          .eq('departure_id', entityId)
          .limit(200),
        supabaseAdmin
          .from('departure_room_slot_assignments')
          .select('passenger_id')
          .eq('org_id', orgId),
        supabaseAdmin
          .from('reservations')
          .select(isManagerPlus ? 'id, party_size, status, balance_due, currency, customer_name' : 'id, party_size, status, customer_name')
          .eq('org_id', orgId)
          .eq('departure_id', entityId)
          .neq('status', 'cancelled')
          .limit(100),
      ]);

      if (dep) {
        const pkgName = (dep as any).packages?.name || 'Departure';
        resolvedContext.entityLabel = pkgName;
        const route = `/departures/${dep.id}`;
        entityRefs[route] = {
          type: 'departure',
          label: `${pkgName} (${String(dep.depart_at || '').slice(0, 10)})`,
          route,
        };

        const assignedRooms = new Set(((roomRows || []) as any[]).map((r) => r.passenger_id));
        const pax = (paxRows || []) as any[];
        const missingSeats = pax.filter((p) => p.seat_number === null || p.seat_number === undefined);
        const missingRooms = pax.filter((p) => !assignedRooms.has(p.id));
        const activeBooked = ((resRows || []) as any[]).reduce((s, r) => s + Number(r.party_size || 1), 0);

        focusedData = {
          entityType: 'departure',
          departure: {
            id: dep.id,
            packageName: pkgName,
            destination: (dep as any).packages?.destination || '',
            departAt: dep.depart_at,
            returnAt: dep.return_at,
            capacity: dep.capacity,
            booked: activeBooked || dep.booked || 0,
            availableSeats: Math.max(0, Number(dep.capacity || 0) - (activeBooked || dep.booked || 0)),
            status: dep.status,
            transportType: dep.transport_type,
          },
          passengersCount: pax.length,
          missingSeatCount: missingSeats.length,
          missingRoomCount: missingRooms.length,
          passengers: pax.slice(0, 25).map((p) => ({
            id: p.id,
            fullName: p.full_name,
            seatNumber: p.seat_number ?? null,
            roomAssigned: assignedRooms.has(p.id),
          })),
        };
      }
    } else if (entityType === 'reservation' && entityId) {
      const cols = isManagerPlus
        ? 'id, customer_name, party_size, status, total_amount, paid_amount, balance_due, currency, departure_id, departures(depart_at, packages(name, destination))'
        : 'id, customer_name, party_size, status, departure_id, departures(depart_at, packages(name, destination))';
      const [{ data: resRow }, { data: paxRows }] = await Promise.all([
        supabaseAdmin
          .from('reservations')
          .select(cols)
          .eq('id', entityId)
          .eq('org_id', orgId)
          .maybeSingle(),
        supabaseAdmin
          .from('departure_passengers')
          .select('id, full_name, seat_number')
          .eq('org_id', orgId)
          .eq('reservation_id', entityId)
          .limit(30),
      ]);

      if (resRow) {
        const r: any = resRow;
        resolvedContext.entityLabel = r.customer_name || 'Reservation';
        const route = `/reservations/${r.id}`;
        if (isManagerPlus) {
          entityRefs[route] = {
            type: 'reservation',
            label: `${r.customer_name || 'Guest'}${r.departures?.packages?.name ? ` · ${r.departures.packages.name}` : ''}`,
            route,
          };
        }
        focusedData = {
          entityType: 'reservation',
          reservation: r,
          passengers: paxRows || [],
        };
      }
    } else if (entityType === 'package' && entityId) {
      const [{ data: pkg }, { data: deps }] = await Promise.all([
        supabaseAdmin
          .from('packages')
          .select('id, name, destination, duration_days, base_price, currency, max_participants, transport_type, is_active')
          .eq('id', entityId)
          .eq('org_id', orgId)
          .maybeSingle(),
        supabaseAdmin
          .from('departures')
          .select('id, depart_at, capacity, booked, status')
          .eq('org_id', orgId)
          .eq('package_id', entityId)
          .neq('status', 'cancelled')
          .order('depart_at', { ascending: true })
          .limit(10),
      ]);

      if (pkg) {
        resolvedContext.entityLabel = pkg.name;
        entityRefs[`/packages/${pkg.id}`] = { type: 'package', label: `${pkg.name} (${pkg.destination})`, route: `/packages/${pkg.id}` };
        focusedData = {
          entityType: 'package',
          package: pkg,
          departures: deps || [],
        };
      }
    } else if (entityType === 'quotation' && entityId) {
      const { data: q } = await supabaseAdmin
        .from('quotations')
        .select('id, reference, title, status, currency, net_total, sell_total, valid_until, client_notes')
        .eq('id', entityId)
        .eq('org_id', orgId)
        .maybeSingle();

      if (q) {
        resolvedContext.entityLabel = q.reference || q.title;
        entityRefs[`/quotations/${q.id}`] = { type: 'quotation', label: q.reference || q.title || 'Quotation', route: `/quotations/${q.id}` };
        const missing: string[] = [];
        if (!q.valid_until) missing.push('validUntil');
        if (!q.client_notes) missing.push('clientNotes');
        focusedData = {
          entityType: 'quotation',
          quotation: isManagerPlus ? q : { id: q.id, reference: q.reference, title: q.title, status: q.status, currency: q.currency },
          missingFields: missing,
        };
      }
    } else if (entityType === 'inquiry' && entityId) {
      const { data: inq } = await supabaseAdmin
        .from('inquiries')
        .select('id, contact_name, phone, email, destination, travel_start, travel_end, travelers, budget, currency, stage, notes')
        .eq('id', entityId)
        .eq('org_id', orgId)
        .maybeSingle();

      if (inq) {
        resolvedContext.entityLabel = inq.contact_name;
        entityRefs['/inquiries'] = { type: 'inquiry', label: inq.contact_name, route: '/inquiries' };
        const missing: string[] = [];
        if (!inq.phone && !inq.email) missing.push('contactInfo');
        if (!inq.destination) missing.push('destination');
        if (!inq.travel_start || !inq.travel_end) missing.push('travelDates');
        if (!inq.budget) missing.push('budget');
        focusedData = {
          entityType: 'inquiry',
          inquiry: inq,
          missingFields: missing,
        };
      }
    } else if (entityType === 'hotel' && entityId) {
      const { data: hotel } = await supabaseAdmin
        .from('hotels')
        .select('id, name, destination, country, stars, total_rooms, hotel_rooms(id, room_type, total, available, capacity), hotel_allocations(id, departure_id, rooms_reserved, check_in, check_out)')
        .eq('id', entityId)
        .eq('org_id', orgId)
        .maybeSingle();

      if (hotel) {
        resolvedContext.entityLabel = hotel.name;
        entityRefs[`/operations/hotels/${hotel.id}`] = { type: 'hotel', label: hotel.name, route: `/operations/hotels/${hotel.id}` };
        focusedData = { entityType: 'hotel', hotel };
      }
    } else if (entityType === 'itinerary' && entityId) {
      const { data: itin } = await supabaseAdmin
        .from('itineraries')
        .select('id, title, destination, status, travel_start, travel_end, travelers, currency')
        .eq('id', entityId)
        .eq('org_id', orgId)
        .maybeSingle();

      if (itin) {
        resolvedContext.entityLabel = itin.title;
        entityRefs[`/itineraries/${itin.id}`] = { type: 'itinerary', label: itin.title, route: `/itineraries/${itin.id}` };
        focusedData = { entityType: 'itinerary', itinerary: itin };
      }
    } else if (selectedIds.length > 0 && resolvedContext.module === 'reservations') {
      const cols = isManagerPlus
        ? 'id, customer_name, party_size, status, balance_due, currency'
        : 'id, customer_name, party_size, status';
      const { data: selectedRows } = await supabaseAdmin
        .from('reservations')
        .select(cols)
        .eq('org_id', orgId)
        .in('id', selectedIds)
        .limit(10);
      focusedData = {
        entityType: 'reservation_selection',
        reservations: selectedRows || [],
      };
    }
  } catch {
    // Non-blocking context lookup: return best-effort metadata without crashing Q&A
  }

  return { resolvedContext, focusedData, entityRefs };
}

export function buildVerifiedRichCards(
  userRole: string,
  question: string,
  resolvedContext: ResolvedPageContext,
  focusedData: Record<string, any> | null,
  toolData: Record<string, any>,
): AiRichCard[] {
  const isManagerPlus = MANAGER_ROLES.has((userRole || '').toLowerCase());
  const q = question.toLowerCase();
  const cards: AiRichCard[] = [];

  // 1. Focused entity card when looking at a specific authorized record
  if (focusedData?.entityType === 'departure' && focusedData.departure) {
    const d = focusedData.departure;
    cards.push({
      type: 'entity_summary',
      entityType: 'departure',
      title: d.packageName,
      subtitle: d.destination || String(d.departAt || '').slice(0, 10),
      route: `/departures/${d.id}`,
      metrics: [
        { label: 'Capacity', value: `${d.booked} / ${d.capacity}` },
        { label: 'Available Seats', value: String(d.availableSeats) },
        { label: 'Unassigned Seats', value: String(focusedData.missingSeatCount ?? 0) },
        { label: 'Unassigned Rooms', value: String(focusedData.missingRoomCount ?? 0) },
      ],
    });
    if (Array.isArray(focusedData.passengers) && (focusedData.missingSeatCount > 0 || /seat|room|passenger|putnik|soba|mjesto/.test(q))) {
      const relevantPax = focusedData.passengers.filter((p: any) => !p.seatNumber || !p.roomAssigned);
      if (relevantPax.length > 0) {
        cards.push({
          type: 'passenger_list',
          title: `${d.packageName} — Unassigned Passengers`,
          route: `/departures/${d.id}`,
          totalCount: relevantPax.length,
          items: relevantPax.slice(0, 6),
        });
      }
    }
  } else if (focusedData?.entityType === 'customer' && focusedData.customer) {
    const c = focusedData.customer;
    const metrics: Array<{ label: string; value: string }> = [
      { label: 'Active Reservations', value: String(focusedData.reservationsCount ?? 0) },
    ];
    if (isManagerPlus && focusedData.openBalanceByCurrency) {
      const entries = Object.entries(focusedData.openBalanceByCurrency as Record<string, number>);
      metrics.push({
        label: 'Open Balance',
        value: entries.length > 0 ? entries.map(([cur, amt]) => `${amt} ${cur}`).join(' · ') : '0 BAM',
      });
    }
    cards.push({
      type: 'entity_summary',
      entityType: 'customer',
      title: c.full_name,
      subtitle: [c.email, c.phone].filter(Boolean).join(' · ') || undefined,
      route: `/customers/${c.id}`,
      metrics,
    });
  } else if (focusedData?.entityType === 'reservation' && focusedData.reservation) {
    const r = focusedData.reservation;
    const metrics: Array<{ label: string; value: string }> = [
      { label: 'Status', value: String(r.status || '—') },
      { label: 'Party Size', value: String(r.party_size ?? 1) },
    ];
    if (isManagerPlus) {
      metrics.push({ label: 'Balance Due', value: `${Number(r.balance_due || 0)} ${r.currency || 'BAM'}` });
    }
    cards.push({
      type: 'entity_summary',
      entityType: 'reservation',
      title: r.customer_name || 'Reservation',
      subtitle: r.departures?.packages?.name || undefined,
      route: `/reservations/${r.id}`,
      metrics,
    });
  } else if (focusedData?.entityType === 'inquiry' && focusedData.inquiry) {
    const i = focusedData.inquiry;
    cards.push({
      type: 'entity_summary',
      entityType: 'inquiry',
      title: i.contact_name,
      subtitle: i.destination || i.stage,
      route: '/inquiries',
      metrics: [
        { label: 'Stage', value: String(i.stage || 'new') },
        { label: 'Travelers', value: String(i.travelers ?? 1) },
      ],
      missingFields: focusedData.missingFields,
    });
  }

  // 2. Domain intent cards from verified tool data
  const wantsDepartures = resolvedContext.module === 'departures' || /depart|capacity|seat|polaz|kapacitet|mjesto/.test(q);
  const depItems = toolData?.search_departures_capacity?.departures;
  if (wantsDepartures && Array.isArray(depItems) && depItems.length > 0 && cards.length < 3) {
    cards.push({
      type: 'departure_capacity',
      title: 'Upcoming Departures & Capacity',
      items: depItems.slice(0, 5),
    });
  }

  const wantsBalances = isManagerPlus && (resolvedContext.module === 'payments' || /balance|owe|payment|dug|uplat|naplat|neplać/.test(q));
  const openBalances = toolData?.search_open_balances;
  if (wantsBalances && Array.isArray(openBalances?.items) && openBalances.items.length > 0 && cards.length < 3) {
    cards.push({
      type: 'balance_table',
      title: 'Outstanding Reservation Balances',
      items: openBalances.items.slice(0, 5),
      totalByCurrency: openBalances.totalOpenByCurrency || {},
    });
  }

  const wantsFinancialSummary = isManagerPlus && (resolvedContext.module === 'reports' || /revenue|financial|profit|obligation|prihod|obaveze|finansi/.test(q));
  const finData = toolData?.get_financial_summary;
  if (wantsFinancialSummary && finData && !finData.error && cards.length < 3) {
    cards.push({
      type: 'financial_summary',
      title: 'Verified Financial Ledger Summary',
      receivedByCurrency: finData.receivedByCurrency || {},
      refundsByCurrency: finData.refundsByCurrency || {},
      unpaidObligationsByCurrency: finData.unpaidSupplierObligationsByCurrency || {},
    });
  }

  const readiness = toolData?.get_operational_readiness;
  if ((resolvedContext.module === 'dashboard' || /attention|risk|readiness|spremnost|pažnju|upozoren/.test(q)) && readiness && cards.length < 3) {
    const warnings: Array<{ label: string; count: number; route: string; severity: 'high' | 'medium' | 'info' }> = [];
    if (readiness.missingSeatsCount > 0) {
      warnings.push({ label: 'Unassigned seats', count: readiness.missingSeatsCount, route: '/departures', severity: 'medium' });
    }
    if (readiness.missingRoomsCount > 0) {
      warnings.push({ label: 'Unassigned hotel rooms', count: readiness.missingRoomsCount, route: '/operations/hotels', severity: 'medium' });
    }
    if (isManagerPlus && openBalances?.openBalanceCount > 0) {
      warnings.push({ label: 'Open balance reservations', count: openBalances.openBalanceCount, route: '/payments', severity: 'high' });
    }
    if (warnings.length > 0) {
      cards.push({
        type: 'operational_warning',
        title: 'Operational & Financial Signals',
        items: warnings,
      });
    }
  }

  return cards.slice(0, 3);
}
