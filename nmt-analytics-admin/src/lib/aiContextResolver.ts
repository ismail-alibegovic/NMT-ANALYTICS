import type { AiPageContext } from '../api/aiAssistant';
import { hasAccess, type UserRole } from '../types/roles';

export type TravlineModuleKey =
  | 'dashboard'
  | 'inquiries'
  | 'quotations'
  | 'packages'
  | 'reservations'
  | 'departures'
  | 'hotels'
  | 'payments'
  | 'reports'
  | 'communication'
  | 'customers'
  | 'itineraries'
  | 'ai_workspace'
  | 'general';

const UUID_SEGMENT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolveAiContextFromLocation(
  pathname: string,
  search = '',
  registeredOverride?: Partial<AiPageContext> | null,
): AiPageContext {
  const cleanPath = pathname.split('?')[0] || '/';
  const inlineSearch = pathname.includes('?') ? pathname.slice(pathname.indexOf('?')) : '';
  const effectiveSearch = search || inlineSearch;
  const segments = cleanPath.split('/').filter(Boolean);
  const filters: Record<string, string> = {};

  if (effectiveSearch) {
    const params = new URLSearchParams(effectiveSearch);
    params.forEach((v, k) => {
      if (v && Object.keys(filters).length < 8) filters[k] = v.slice(0, 80);
    });
  }

  let mod: TravlineModuleKey = 'general';
  let entityType: string | undefined;
  let entityId: string | undefined;

  if (cleanPath === '/' || cleanPath === '/home') {
    mod = 'general';
  } else if (cleanPath === '/dashboard' || cleanPath === '/sales' || cleanPath === '/operations' || cleanPath === '/finance') {
    mod = 'dashboard';
  } else if (cleanPath.startsWith('/ai-assistant')) {
    mod = 'ai_workspace';
  } else if (cleanPath.startsWith('/inquiries')) {
    mod = 'inquiries';
    if (segments[1] && UUID_SEGMENT_RE.test(segments[1])) {
      entityType = 'inquiry';
      entityId = segments[1];
    }
  } else if (cleanPath.startsWith('/quotations')) {
    mod = 'quotations';
    if (segments[1] && UUID_SEGMENT_RE.test(segments[1])) {
      entityType = 'quotation';
      entityId = segments[1];
    }
  } else if (cleanPath.startsWith('/packages')) {
    mod = 'packages';
    if (segments[1] && UUID_SEGMENT_RE.test(segments[1])) {
      entityType = 'package';
      entityId = segments[1];
    }
  } else if (cleanPath.startsWith('/reservations')) {
    mod = 'reservations';
    if (segments[1] && UUID_SEGMENT_RE.test(segments[1])) {
      entityType = 'reservation';
      entityId = segments[1];
    }
  } else if (cleanPath.startsWith('/departures')) {
    mod = 'departures';
    if (segments[1] && UUID_SEGMENT_RE.test(segments[1])) {
      entityType = 'departure';
      entityId = segments[1];
    }
  } else if (cleanPath.startsWith('/operations/hotels') || cleanPath.startsWith('/operations/availability')) {
    mod = 'hotels';
    if (segments[1] === 'hotels' && segments[2] && UUID_SEGMENT_RE.test(segments[2])) {
      entityType = 'hotel';
      entityId = segments[2];
    }
  } else if (cleanPath.startsWith('/payments') || cleanPath.startsWith('/operations/receipts')) {
    mod = 'payments';
  } else if (cleanPath.startsWith('/reports')) {
    mod = 'reports';
  } else if (cleanPath.startsWith('/communication')) {
    mod = 'communication';
  } else if (cleanPath.startsWith('/customers')) {
    mod = 'customers';
    if (segments[1] && UUID_SEGMENT_RE.test(segments[1])) {
      entityType = 'customer';
      entityId = segments[1];
    }
  } else if (cleanPath.startsWith('/itineraries')) {
    mod = 'itineraries';
    if (segments[1] && UUID_SEGMENT_RE.test(segments[1])) {
      entityType = 'itinerary';
      entityId = segments[1];
    }
  }

  return {
    module: registeredOverride?.module || mod,
    route: cleanPath,
    entityType: registeredOverride?.entityType || entityType,
    entityId: registeredOverride?.entityId || entityId,
    entityLabel: registeredOverride?.entityLabel,
    selectedEntityIds: registeredOverride?.selectedEntityIds,
    filters: Object.keys(filters).length > 0 ? { ...filters, ...(registeredOverride?.filters || {}) } : registeredOverride?.filters,
  };
}

export interface SuggestedPromptItem {
  id: string;
  label: string;
  prompt: string;
  requiresManager?: boolean;
}

export function getModuleSuggestedPrompts(
  module: string,
  entityType: string | undefined,
  userRole: UserRole | string | undefined,
  lang: 'bs' | 'en',
): SuggestedPromptItem[] {
  const isManagerPlus = hasAccess('manager', (userRole as UserRole) || 'agent');
  const bs = lang === 'bs';

  const make = (id: string, enLabel: string, bsLabel: string, enPrompt: string, bsPrompt: string, requiresManager = false): SuggestedPromptItem => ({
    id,
    label: bs ? bsLabel : enLabel,
    prompt: bs ? bsPrompt : enPrompt,
    requiresManager,
  });

  const catalog: Record<string, SuggestedPromptItem[]> = {
    dashboard: [
      make('dash-briefing', "Today's agency briefing", 'Današnji brifing agencije', "Give me today's concise agency briefing across departures, inquiries, and readiness.", 'Daj mi kratki današnji brifing agencije za polaske, upite i spremnost.'),
      make('dash-balances', 'Outstanding payments', 'Neplaćeni bilansi', 'Show reservations with outstanding open balances grouped by currency.', 'Prikaži rezervacije sa otvorenim bilansima grupisane po valuti.', true),
      make('dash-departures', 'Upcoming departures', 'Naredni polasci', 'Review our upcoming departures and available seat capacities.', 'Pregledaj naredne polaske i slobodna mjesta.'),
      make('dash-attention', 'What needs my attention?', 'Šta traži pažnju?', 'What operational or commercial items need urgent attention today?', 'Koje operativne ili komercijalne stavke danas traže hitnu pažnju?'),
      make('dash-inquiry', 'Create inquiry draft', 'Kreiraj nacrt upita', 'Create a new inquiry draft so I can review and confirm the details.', 'Kreiraj novi nacrt upita kako bih pregledao i potvrdio detalje.'),
    ],
    customers: [
      ...(entityType === 'customer'
        ? [
            make('cust-owe', 'Customer balance', 'Stanje duga klijenta', 'How much does this customer still owe across active reservations?', 'Koliko ovaj klijent još duguje po aktivnim rezervacijama?', true),
            make('cust-reminder', 'Prepare payment reminder', 'Pripremi podsjetnik', 'Prepare a polite payment reminder draft for this customer.', 'Pripremi ljubazan nacrt podsjetnika za uplatu za ovog klijenta.', true),
          ]
        : []),
      make('cust-new', 'New customer draft', 'Novi nacrt klijenta', 'Create a customer draft — prepare the editable form so I can fill missing details.', 'Kreiraj nacrt klijenta — pripremi formu za unos podataka.'),
      make('cust-search', 'Recent inquiries', 'Nedavni upiti', 'Summarize recent customer inquiries and their current stage.', 'Sažmi nedavne upite klijenata i njihove trenutne faze.'),
    ],
    departures: [
      make('dep-seats', 'Unassigned passengers', 'Putnici bez sjedišta', entityType === 'departure' ? 'Which passengers on this departure do not have assigned seats or rooms?' : 'Which upcoming passengers are missing seat or room assignments?', entityType === 'departure' ? 'Koji putnici na ovom polasku nemaju dodijeljeno sjedište ili sobu?' : 'Koji putnici na narednim polascima nemaju dodijeljeno sjedište ili sobu?'),
      make('dep-cap', 'Check capacity', 'Provjeri kapacitet', entityType === 'departure' ? 'Summarize capacity, booked seats, and readiness for this departure.' : 'Compare occupancy and remaining seats across upcoming departures.', entityType === 'departure' ? 'Sažmi kapacitet, zauzeta mjesta i spremnost ovog polaska.' : 'Uporedi popunjenost i preostala mjesta na narednim polascima.'),
      make('dep-draft', 'Draft departure', 'Nacrt polaska', 'Create a departure draft so I can choose the package, dates, and capacity.', 'Kreiraj nacrt polaska tako da mogu odabrati paket, datume i kapacitet.', true),
    ],
    packages: [
      make('pkg-dubrovnik', 'Draft Dubrovnik package', 'Nacrt Dubrovnik paketa', 'Create a package draft for Dubrovnik from 30.12.2026 to 05.01.2027, flight transport, 30 travelers, 299 BAM.', 'Kreiraj nacrt paketa za Dubrovnik od 30.12.2026 do 05.01.2027, avionom, 30 putnika, cijena 299 BAM.', true),
      make('pkg-list', 'Review active packages', 'Pregled paketa', 'Summarize active packages with destinations, prices, and capacities.', 'Sažmi aktivne pakete sa destinacijama, cijenama i kapacitetima.'),
    ],
    reservations: [
      make('res-bal', 'Open reservation balances', 'Otvoreni bilansi', entityType === 'reservation' ? 'Summarize this reservation status, passengers, and remaining balance.' : 'Show active reservations with open balances by currency.', entityType === 'reservation' ? 'Sažmi status ove rezervacije, putnike i preostali dug.' : 'Prikaži aktivne rezervacije sa otvorenim bilansima po valuti.', true),
      make('res-pax', 'Check passenger readiness', 'Spremnost putnika', 'Which upcoming departure passengers still need seats or room assignments?', 'Kojim putnicima na narednim polascima nedostaje sjedište ili soba?'),
    ],
    inquiries: [
      make('inq-missing', 'Missing inquiry info', 'Nedostajući podaci', entityType === 'inquiry' ? 'What information is missing from this inquiry before preparing a quotation?' : 'Which open inquiries need follow-up and what details are missing?', entityType === 'inquiry' ? 'Koji podaci nedostaju u ovom upitu prije izrade ponude?' : 'Koji otvoreni upiti traže kontakt i koji podaci nedostaju?'),
      make('inq-quote', 'Draft quotation from inquiry', 'Nacrt ponude iz upita', 'Create a quotation draft so I can fill line items and pricing.', 'Kreiraj nacrt ponude kako bih popunio stavke i cijene.'),
    ],
    quotations: [
      make('quo-explain', 'Review quotation', 'Analiza ponude', entityType === 'quotation' ? 'Review this quotation breakdown and flag any missing client details or validity date.' : 'Summarize our recent quotations and pending sales pipeline.', entityType === 'quotation' ? 'Pregledaj strukturu ove ponude i provjeri da li nedostaju napomene ili rok važenja.' : 'Sažmi nedavne ponude i prodajni pipeline.'),
      make('quo-new', 'Create quotation draft', 'Novi nacrt ponude', 'Create a new quotation draft in BAM so I can edit items and markup.', 'Kreiraj novi nacrt ponude u BAM tako da mogu urediti stavke i maržu.'),
    ],
    hotels: [
      make('hot-rooms', 'Check room assignments', 'Provjera soba', 'Check how many upcoming passengers still need room slot assignments.', 'Provjeri koliko putnika na narednim polascima još nema dodijeljenu sobu.'),
      make('hot-avail', 'Review hotel allocations', 'Pregled alokacija', entityType === 'hotel' ? 'Summarize rooms and departure allocations configured for this hotel.' : 'Summarize upcoming departures and passenger accommodation readiness.', entityType === 'hotel' ? 'Sažmi sobe i alokacije po polascima za ovaj hotel.' : 'Sažmi naredne polaske i spremnost smještaja putnika.'),
    ],
    payments: [
      make('pay-open', 'Summarize open balances', 'Otvoreni bilansi', 'Summarize all open reservation balances grouped strictly by currency.', 'Sažmi sve otvorene bilanse rezervacija strogo grupisane po valuti.', true),
      make('pay-ledger', 'Payments & supplier dues', 'Uplate i obaveze', 'Summarize received payments, refunds, and unpaid supplier obligations by currency.', 'Sažmi primljene uplate, povrate i neplaćene obaveze dobavljačima po valuti.', true),
    ],
    reports: [
      make('rep-summary', 'Financial & ops briefing', 'Finansijski i operativni izvještaj', 'Give an executive summary of revenue ledger totals, supplier obligations, and departure occupancy.', 'Pripremi sažetak prihoda, obaveza dobavljačima i popunjenosti polazaka.', true),
      make('rep-occ', 'Departure occupancy', 'Popunjenost polazaka', 'Which departures have the lowest occupancy over the next 30 days?', 'Koji polasci imaju najmanju popunjenost u narednih 30 dana?'),
    ],
    communication: [
      make('com-reminder', 'Draft client follow-up', 'Nacrt poruke klijentu', 'Prepare a polite payment and departure readiness follow-up message text I can review before sending.', 'Pripremi ljubazan prijedlog poruke za podsjetnik o uplati i spremnosti putnika prije slanja.'),
      make('com-inquiries', 'Leads needing reply', 'Upiti za odgovor', 'List recent inquiries in the sales pipeline that may need a client reply.', 'Navedi nedavne upite u prodajnom toku koji trebaju odgovor klijentu.'),
    ],
  };

  const list = catalog[module] || catalog.dashboard;
  return list.filter((item) => !item.requiresManager || isManagerPlus);
}
