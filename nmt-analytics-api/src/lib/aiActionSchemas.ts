import { z } from 'zod';

export const AI_ACTION_TYPES = [
  'create_inquiry',
  'create_quotation_draft',
  'create_customer_draft',
  'create_package_draft',
  'create_departure_draft',
] as const;

export type AiActionType = (typeof AI_ACTION_TYPES)[number];

export const TRANSPORT_TYPES = ['flight', 'bus', 'train', 'ship', 'mixed', 'none'] as const;
export const PACKAGE_TRIP_TYPES = [
  'beach',
  'city',
  'pilgrimage',
  'honeymoon',
  'ski',
  'adventure',
  'cruise',
  'cultural',
  'wellness',
  'other',
] as const;
export const INQUIRY_TRIP_TYPES = [
  'scheduled_group',
  'tailor_made',
  'accommodation_only',
  'flight_only',
  'corporate',
  'pilgrimage',
  'excursion',
  'transfer',
  'other',
] as const;

export const numericPreprocess = (v: unknown) => {
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return null;
    const cleaned = trimmed.replace(',', '.').replace(/[^\d.-]/g, '');
    if (cleaned !== '' && !Number.isNaN(Number(cleaned))) return Number(cleaned);
  }
  return v;
};

export const nullableTrimmedString = (maxLen: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v === undefined ? null : v),
    z.string().max(maxLen).nullable(),
  );

export function normalizeDateString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const s = val.trim();
  if (!s) return null;

  let year = 0;
  let month = 0;
  let day = 0;

  // YYYY-MM-DD or YYYY/MM/DD or ISO timestamp
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|T|\s)/);
  // DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY
  const euMatch = !isoMatch ? s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/) : null;

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (euMatch) {
    day = Number(euMatch[1]);
    month = Number(euMatch[2]);
    year = Number(euMatch[3]);
  } else {
    return null;
  }

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Matches Travline's DepartureDetail duration calculation:
 * Math.max(1, Math.ceil((end - start) / 86400000)).
 */
export function computeDurationDays(startDate?: string | null, endDate?: string | null): number | null {
  const s = normalizeDateString(startDate);
  const e = normalizeDateString(endDate);
  if (!s || !e) return null;
  const startMs = Date.parse(`${s}T00:00:00Z`);
  const endMs = Date.parse(`${e}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return null;
  return Math.max(1, Math.ceil((endMs - startMs) / 86400000));
}

export function normalizeTransportType(val: unknown): (typeof TRANSPORT_TYPES)[number] | null {
  if (typeof val !== 'string') return null;
  const s = val.trim().toLowerCase();
  if (!s) return null;
  if (['flight', 'plane', 'airplane', 'air', 'avion', 'avionski', 'let'].includes(s)) return 'flight';
  if (['bus', 'autobus', 'coach', 'autobuski'].includes(s)) return 'bus';
  if (['train', 'rail', 'voz', 'željeznica', 'zeljeznica'].includes(s)) return 'train';
  if (['ship', 'boat', 'ferry', 'cruise', 'brod', 'trajekt'].includes(s)) return 'ship';
  if (['mixed', 'combo', 'combined', 'kombinovano'].includes(s)) return 'mixed';
  if (['none', 'bez', 'self', 'own'].includes(s)) return 'none';
  return null;
}

export function normalizeCurrency(val: unknown): string {
  if (typeof val !== 'string') return 'BAM';
  const s = val.trim().toUpperCase();
  if (!s || s === 'KM' || s === 'KONVERTIBILNA MARKA') return 'BAM';
  if (s === '€' || s === 'EURO') return 'EUR';
  if (s === '$') return 'USD';
  if (/^[A-Z]{3}$/.test(s)) return s;
  return 'BAM';
}

function formatDisplayDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
}

export function normalizeActionPayload(
  actionType: AiActionType,
  rawInput: unknown,
  options?: { locale?: 'bs' | 'en'; suggestName?: boolean },
): { payload: Record<string, any>; suggestedFields: string[] } {
  const r: Record<string, any> = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? (rawInput as any) : {};
  const locale = options?.locale === 'en' ? 'en' : 'bs';
  const suggestName = options?.suggestName !== false;
  const suggestedFields: string[] = [];

  if (actionType === 'create_package_draft') {
    const startDate = normalizeDateString(r.startDate ?? r.start_date ?? r.departureDate ?? r.departAt ?? r.from ?? null);
    const endDate = normalizeDateString(r.endDate ?? r.end_date ?? r.returnDate ?? r.returnAt ?? r.to ?? null);
    const rawDuration = numericPreprocess(r.durationDays ?? r.duration_days ?? r.days ?? null);
    let durationDays = typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : null;
    if (durationDays === null && startDate && endDate) {
      durationDays = computeDurationDays(startDate, endDate);
    }

    const rawPrice = numericPreprocess(r.basePrice ?? r.base_price ?? r.price ?? r.pricePerPerson ?? null);
    const basePrice = typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice >= 0 ? Number(rawPrice) : null;

    const rawMaxPax = numericPreprocess(r.maxParticipants ?? r.max_participants ?? r.capacity ?? r.travelers ?? r.people ?? r.pax ?? null);
    const maxParticipants = typeof rawMaxPax === 'number' && Number.isFinite(rawMaxPax) && rawMaxPax > 0 ? Math.round(rawMaxPax) : null;

    const destination = typeof (r.destination ?? r.place ?? r.city) === 'string' && (r.destination ?? r.place ?? r.city).trim()
      ? String(r.destination ?? r.place ?? r.city).trim()
      : null;

    let name = typeof (r.name ?? r.packageName ?? r.package_name ?? r.title) === 'string' && (r.name ?? r.packageName ?? r.package_name ?? r.title).trim()
      ? String(r.name ?? r.packageName ?? r.package_name ?? r.title).trim()
      : null;

    if (!name && suggestName && destination) {
      if (startDate && endDate) {
        name = `${destination} (${formatDisplayDate(startDate)} – ${formatDisplayDate(endDate)})`;
      } else if (durationDays) {
        name = locale === 'bs' ? `${destination} (${durationDays} dana)` : `${destination} (${durationDays} days)`;
      } else {
        name = destination;
      }
      suggestedFields.push('name');
    }

    const rawTripType = typeof (r.tripType ?? r.trip_type) === 'string' ? String(r.tripType ?? r.trip_type).trim().toLowerCase() : null;
    const tripType = rawTripType && (PACKAGE_TRIP_TYPES as readonly string[]).includes(rawTripType) ? rawTripType : null;

    return {
      payload: {
        name,
        destination,
        durationDays,
        basePrice,
        currency: normalizeCurrency(r.currency),
        maxParticipants,
        startDate,
        endDate,
        transportType: normalizeTransportType(r.transportType ?? r.transport_type ?? r.transport) ?? null,
        tripType,
        description: typeof r.description === 'string' && r.description.trim() ? r.description.trim() : null,
      },
      suggestedFields,
    };
  }

  if (actionType === 'create_departure_draft') {
    const departAt = normalizeDateString(r.departAt ?? r.depart_at ?? r.departureDate ?? r.startDate ?? null);
    const returnAt = normalizeDateString(r.returnAt ?? r.return_at ?? r.returnDate ?? r.endDate ?? null);
    const rawCap = numericPreprocess(r.capacity ?? r.maxParticipants ?? r.seats ?? r.people ?? r.pax ?? null);
    const capacity = typeof rawCap === 'number' && Number.isFinite(rawCap) && rawCap > 0 ? Math.round(rawCap) : null;

    return {
      payload: {
        packageId: typeof (r.packageId ?? r.package_id) === 'string' && (r.packageId ?? r.package_id).trim() ? String(r.packageId ?? r.package_id).trim() : null,
        packageName: typeof (r.packageName ?? r.package_name ?? r.name ?? r.destination) === 'string' && (r.packageName ?? r.package_name ?? r.name ?? r.destination).trim()
          ? String(r.packageName ?? r.package_name ?? r.name ?? r.destination).trim()
          : null,
        departAt,
        returnAt,
        capacity,
        transportType: normalizeTransportType(r.transportType ?? r.transport_type ?? r.transport) ?? 'none',
      },
      suggestedFields,
    };
  }

  if (actionType === 'create_inquiry') {
    const rawTrav = numericPreprocess(r.travelers ?? r.pax ?? r.people ?? r.passengers ?? null);
    const travelers = typeof rawTrav === 'number' && Number.isFinite(rawTrav) && rawTrav > 0 ? Math.round(rawTrav) : null;
    const rawTripType = typeof (r.tripType ?? r.trip_type) === 'string' ? String(r.tripType ?? r.trip_type).trim().toLowerCase() : 'other';
    const tripType = (INQUIRY_TRIP_TYPES as readonly string[]).includes(rawTripType) ? rawTripType : 'other';
    const rawBudget = numericPreprocess(r.budget ?? null);
    const budget = typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget >= 0 ? Number(rawBudget) : null;

    return {
      payload: {
        contactName: typeof (r.contactName ?? r.contact_name ?? r.fullName ?? r.name) === 'string' && (r.contactName ?? r.contact_name ?? r.fullName ?? r.name).trim()
          ? String(r.contactName ?? r.contact_name ?? r.fullName ?? r.name).trim()
          : null,
        phone: typeof r.phone === 'string' && r.phone.trim() ? r.phone.trim() : null,
        email: typeof r.email === 'string' && r.email.trim() ? r.email.trim() : null,
        destination: typeof r.destination === 'string' && r.destination.trim() ? r.destination.trim() : null,
        travelStart: normalizeDateString(r.travelStart ?? r.travel_start ?? r.startDate ?? null),
        travelEnd: normalizeDateString(r.travelEnd ?? r.travel_end ?? r.endDate ?? null),
        travelers,
        budget,
        currency: normalizeCurrency(r.currency),
        tripType,
        notes: typeof r.notes === 'string' && r.notes.trim() ? r.notes.trim() : null,
      },
      suggestedFields,
    };
  }

  if (actionType === 'create_customer_draft') {
    return {
      payload: {
        fullName: typeof (r.fullName ?? r.full_name ?? r.contactName ?? r.name) === 'string' && (r.fullName ?? r.full_name ?? r.contactName ?? r.name).trim()
          ? String(r.fullName ?? r.full_name ?? r.contactName ?? r.name).trim()
          : null,
        phone: typeof r.phone === 'string' && r.phone.trim() ? r.phone.trim() : null,
        email: typeof r.email === 'string' && r.email.trim() ? r.email.trim() : null,
        notes: typeof r.notes === 'string' && r.notes.trim() ? r.notes.trim() : null,
      },
      suggestedFields,
    };
  }

  // create_quotation_draft
  const rawItems = Array.isArray(r.items) ? r.items : [];
  const items = rawItems.map((it: any) => {
    const qty = numericPreprocess(it?.quantity ?? 1);
    const net = numericPreprocess(it?.netUnitPrice ?? it?.net_unit_price ?? it?.price ?? 0);
    const mk = numericPreprocess(it?.markupPercent ?? it?.markup_percent ?? 0);
    return {
      title: typeof it?.title === 'string' && it.title.trim() ? it.title.trim() : '',
      quantity: typeof qty === 'number' && Number.isFinite(qty) && qty > 0 ? qty : 1,
      netUnitPrice: typeof net === 'number' && Number.isFinite(net) && net >= 0 ? net : 0,
      markupPercent: typeof mk === 'number' && Number.isFinite(mk) && mk >= 0 ? mk : 0,
    };
  });

  return {
    payload: {
      title: typeof (r.title ?? r.name) === 'string' && (r.title ?? r.name).trim() ? String(r.title ?? r.name).trim() : null,
      currency: normalizeCurrency(r.currency),
      clientNotes: typeof (r.clientNotes ?? r.client_notes ?? r.notes) === 'string' && (r.clientNotes ?? r.client_notes ?? r.notes).trim()
        ? String(r.clientNotes ?? r.client_notes ?? r.notes).trim()
        : null,
      items,
    },
    suggestedFields,
  };
}

// Authoritative Execution Schemas (server-enforced prior to any business DB write)
export const packageExecutionSchema = z
  .object({
    name: z.string().trim().min(1, 'Package name is required').max(160),
    destination: z.string().trim().min(1, 'Destination is required').max(160),
    durationDays: z.preprocess(numericPreprocess, z.number().int().min(1, 'Duration must be at least 1 day').max(365)),
    basePrice: z.preprocess(numericPreprocess, z.number().min(0, 'Base price must be 0 or greater')),
    currency: z.preprocess(normalizeCurrency, z.string().length(3)),
    maxParticipants: z.preprocess(numericPreprocess, z.number().int().min(1).max(1000)).nullable().optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    transportType: z.enum(TRANSPORT_TYPES).nullable().optional(),
    tripType: z.enum(PACKAGE_TRIP_TYPES).nullable().optional(),
    description: z.string().max(4000).nullable().optional(),
  })
  .refine(
    (d) => !d.startDate || !d.endDate || d.endDate >= d.startDate,
    { message: 'End date must be on or after start date', path: ['endDate'] },
  );

export const departureExecutionSchema = z
  .object({
    packageId: z.string().uuid('Select a valid package'),
    packageName: z.string().trim().max(160).nullable().optional(),
    departAt: z.string().trim().min(10, 'Departure date is required').max(60),
    returnAt: z.string().trim().min(10, 'Return date is required').max(60),
    capacity: z.preprocess(numericPreprocess, z.number().int().min(1, 'Capacity must be at least 1').max(1000)),
    transportType: z.enum(TRANSPORT_TYPES).default('none'),
  })
  .refine(
    (d) => d.returnAt.slice(0, 10) >= d.departAt.slice(0, 10),
    { message: 'Return date must be on or after departure date', path: ['returnAt'] },
  );

export const inquiryExecutionSchema = z
  .object({
    contactName: z.string().trim().min(1, 'Contact name is required').max(150),
    phone: z.string().trim().max(40).nullable().optional(),
    email: z.string().email('Enter a valid email address').nullable().optional(),
    destination: z.string().trim().max(160).nullable().optional(),
    travelStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    travelEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    travelers: z.preprocess(numericPreprocess, z.number().int().min(1, 'At least 1 traveler required').max(10000)),
    budget: z.preprocess(numericPreprocess, z.number().min(0)).nullable().optional(),
    currency: z.preprocess(normalizeCurrency, z.string().length(3)).default('BAM'),
    tripType: z.enum(INQUIRY_TRIP_TYPES).default('other'),
    notes: z.string().max(4000).nullable().optional(),
  })
  .refine(
    (d) => !d.travelStart || !d.travelEnd || d.travelEnd >= d.travelStart,
    { message: 'End date must be on or after start date', path: ['travelEnd'] },
  );

export const customerExecutionSchema = z.object({
  fullName: z.string().trim().min(1, 'Full name is required').max(150),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().email('Enter a valid email address').nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export const quotationExecutionSchema = z.object({
  title: z.string().trim().min(1, 'Quotation title is required').max(200),
  currency: z.preprocess(normalizeCurrency, z.string().length(3)).default('BAM'),
  clientNotes: z.string().max(4000).nullable().optional(),
  items: z
    .array(
      z.object({
        title: z.string().trim().min(1, 'Item title is required').max(200),
        quantity: z.preprocess(numericPreprocess, z.number().positive('Quantity must be greater than 0')),
        netUnitPrice: z.preprocess(numericPreprocess, z.number().min(0, 'Net price must be 0 or greater')),
        markupPercent: z.preprocess(numericPreprocess, z.number().min(0).max(1000)),
      }),
    )
    .min(1, 'Add at least one quotation line item')
    .max(50),
});

export function validateExecutionPayload(actionType: AiActionType, raw: unknown) {
  if (actionType === 'create_package_draft') return packageExecutionSchema.safeParse(raw);
  if (actionType === 'create_departure_draft') return departureExecutionSchema.safeParse(raw);
  if (actionType === 'create_inquiry') return inquiryExecutionSchema.safeParse(raw);
  if (actionType === 'create_quotation_draft') return quotationExecutionSchema.safeParse(raw);
  return customerExecutionSchema.safeParse(raw);
}

export function evaluateProposalDraft(
  actionType: AiActionType,
  payload: unknown,
): { valid: boolean; missingFields: string[]; fieldErrors: Record<string, string> } {
  const res = validateExecutionPayload(actionType, payload);
  if (res.success) {
    return { valid: true, missingFields: [], fieldErrors: {} };
  }
  const missingFields: string[] = [];
  const fieldErrors: Record<string, string> = {};
  for (const issue of res.error.issues) {
    const key = String(issue.path[0] ?? 'payload');
    if (!missingFields.includes(key)) missingFields.push(key);
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return { valid: false, missingFields, fieldErrors };
}

export function requiredRoleForAction(actionType: AiActionType): 'agent' | 'manager' {
  if (actionType === 'create_package_draft' || actionType === 'create_departure_draft') return 'manager';
  return 'agent';
}

export function extractJsonObject(raw: string): any {
  const withoutThink = String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .trim();

  const fenced = withoutThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : withoutThink;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const sliced = firstBrace >= 0 && lastBrace > firstBrace ? candidate.slice(firstBrace, lastBrace + 1) : candidate;
  return JSON.parse(sliced);
}
