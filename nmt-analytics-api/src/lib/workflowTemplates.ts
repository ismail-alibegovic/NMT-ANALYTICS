import { supabaseAdmin } from './supabase';
import { computeDepartureReadiness } from './departureReadiness';
import { evaluateOrgProactiveSignals } from './proactiveSignals';
import { fromMoneyCents, normalizeCurrency, toMoneyCents } from './currency';
import {
  type AiActionType,
  evaluateProposalDraft,
  normalizeActionPayload,
  numericPreprocess,
  requiredRoleForAction,
  validateExecutionPayload,
} from './aiActionSchemas';
import { executeOrgAiCompletion } from './aiProviderService';
import { executeValidatedActionRecord } from '../routes/aiActions';
import { hasAccess } from '../types/roles';

export const WORKFLOW_TEMPLATE_KEYS = [
  'departure_preparation',
  'package_builder',
  'inquiry_to_quotation',
  'reservation_processing',
  'payment_followup',
  'management_report',
] as const;

export type WorkflowTemplateKey = (typeof WORKFLOW_TEMPLATE_KEYS)[number];
export type WorkflowStepType = 'read_check' | 'draft_content' | 'mutation_proposal' | 'report';
export type WorkflowLocale = 'en' | 'bs';

export interface WorkflowContext {
  orgId: string;
  userId: string;
  userRole: string;
  locale: WorkflowLocale;
  workflowId?: string;
}

export interface WorkflowFieldDescriptor {
  key: string;
  labelEn: string;
  labelBs: string;
  type: 'text' | 'number' | 'date' | 'select' | 'boolean' | 'textarea';
  required?: boolean;
  options?: string[];
}

export interface WorkflowTemplateDescriptor {
  key: WorkflowTemplateKey;
  version: number;
  minRole: 'agent' | 'manager';
  titleEn: string;
  titleBs: string;
  descriptionEn: string;
  descriptionBs: string;
  allowedOperations: readonly string[];
  editableFields: WorkflowFieldDescriptor[];
}

export interface PlannedWorkflowStep {
  stepKey: string;
  stepOrder: number;
  title: string;
  stepType: WorkflowStepType;
  operationKey: string;
  dependsOn: string[];
  requiresApproval: boolean;
  initialStatus: 'ready' | 'awaiting_information';
  inputPayload: Record<string, any>;
  previewSummary?: Record<string, any>;
}

export interface PlannedWorkflowResult {
  templateKey: WorkflowTemplateKey;
  templateVersion: number;
  title: string;
  entityType: string | null;
  entityId: string | null;
  normalizedInputs: Record<string, any>;
  missingFields: string[];
  planSummary: Record<string, any>;
  steps: PlannedWorkflowStep[];
}

const MANAGER_ROLES = new Set(['manager', 'director', 'super_admin']);

export function isWorkflowTemplateKey(val: unknown): val is WorkflowTemplateKey {
  return typeof val === 'string' && (WORKFLOW_TEMPLATE_KEYS as readonly string[]).includes(val);
}

export const WORKFLOW_TEMPLATES: Record<WorkflowTemplateKey, WorkflowTemplateDescriptor> = {
  departure_preparation: {
    key: 'departure_preparation',
    version: 1,
    minRole: 'agent',
    titleEn: 'Departure Preparation',
    titleBs: 'Priprema polaska',
    descriptionEn:
      'Audit departure readiness checks, identify passenger/room/seat/document blockers, and gather operational links.',
    descriptionBs:
      'Provjeri spremnost polaska, otkrij blokere putnika/soba/sjedišta/dokumenata i prikupi operativne linkove.',
    allowedOperations: ['audit_departure_readiness', 'compile_operational_brief', 'prepare_followup_action'],
    editableFields: [
      { key: 'departureId', labelEn: 'Departure ID', labelBs: 'ID polaska', type: 'text', required: true },
      { key: 'notes', labelEn: 'Operational Notes', labelBs: 'Operativne napomene', type: 'textarea' },
    ],
  },
  package_builder: {
    key: 'package_builder',
    version: 1,
    minRole: 'manager',
    titleEn: 'Package & Departure Builder',
    titleBs: 'Kreator paketa i polaska',
    descriptionEn:
      'Build a validated package draft and optionally chain an initial active departure once approved.',
    descriptionBs:
      'Kreiraj validiran nacrt paketa i opciono poveži početni aktivni polazak nakon odobrenja.',
    allowedOperations: ['create_package_draft', 'create_departure_draft'],
    editableFields: [
      { key: 'name', labelEn: 'Package Name', labelBs: 'Naziv paketa', type: 'text', required: true },
      { key: 'destination', labelEn: 'Destination', labelBs: 'Destinacija', type: 'text', required: true },
      { key: 'startDate', labelEn: 'Start Date', labelBs: 'Datum početka', type: 'date' },
      { key: 'endDate', labelEn: 'End Date', labelBs: 'Datum završetka', type: 'date' },
      { key: 'durationDays', labelEn: 'Duration (Days)', labelBs: 'Trajanje (dana)', type: 'number', required: true },
      { key: 'basePrice', labelEn: 'Base Price', labelBs: 'Osnovna cijena', type: 'number', required: true },
      { key: 'currency', labelEn: 'Currency', labelBs: 'Valuta', type: 'select', options: ['BAM', 'EUR', 'USD'] },
      {
        key: 'transportType',
        labelEn: 'Transport Type',
        labelBs: 'Vrsta prevoza',
        type: 'select',
        options: ['flight', 'bus', 'train', 'ship', 'mixed', 'none'],
      },
      { key: 'maxParticipants', labelEn: 'Capacity / Max Travelers', labelBs: 'Kapacitet / maks. putnika', type: 'number' },
      { key: 'includeDeparture', labelEn: 'Also Create Initial Departure', labelBs: 'Kreiraj i početni polazak', type: 'boolean' },
    ],
  },
  inquiry_to_quotation: {
    key: 'inquiry_to_quotation',
    version: 1,
    minRole: 'agent',
    titleEn: 'Inquiry to Quotation',
    titleBs: 'Upit u ponudu',
    descriptionEn:
      'Summarize customer inquiry, match real organization packages, prepare an approval-gated quotation draft, and compose a manual reply draft.',
    descriptionBs:
      'Sažmi zahtjev upita, upari postojeće pakete, pripremi nacrt ponude uz odobrenje i nacrt odgovora klijentu.',
    allowedOperations: ['analyze_inquiry_and_packages', 'create_quotation_draft', 'compose_customer_reply_draft'],
    editableFields: [
      { key: 'inquiryId', labelEn: 'Inquiry ID', labelBs: 'ID upita', type: 'text', required: true },
      { key: 'title', labelEn: 'Quotation Title', labelBs: 'Naziv ponude', type: 'text', required: true },
      { key: 'currency', labelEn: 'Currency', labelBs: 'Valuta', type: 'select', options: ['BAM', 'EUR', 'USD'] },
      { key: 'unitPrice', labelEn: 'Unit Price Override', labelBs: 'Jedinična cijena', type: 'number' },
      { key: 'travelers', labelEn: 'Travelers', labelBs: 'Broj putnika', type: 'number' },
      { key: 'clientNotes', labelEn: 'Client Notes', labelBs: 'Napomena za klijenta', type: 'textarea' },
    ],
  },
  reservation_processing: {
    key: 'reservation_processing',
    version: 1,
    minRole: 'agent',
    titleEn: 'Reservation Readiness Check',
    titleBs: 'Provjera spremnosti rezervacije',
    descriptionEn:
      'Verify customer record, departure capacity, duplicates, pricing & installment preview, and optionally stage a customer draft without bypassing booking rules.',
    descriptionBs:
      'Provjeri klijenta, kapacitet polaska, duplikate, cijenu i plan rata, uz opcioni nacrt klijenta bez zaobilaženja pravila rezervacije.',
    allowedOperations: ['verify_reservation_prerequisites', 'create_customer_draft'],
    editableFields: [
      { key: 'departureId', labelEn: 'Departure ID', labelBs: 'ID polaska', type: 'text', required: true },
      { key: 'customerId', labelEn: 'Existing Customer ID', labelBs: 'ID postojećeg klijenta', type: 'text' },
      { key: 'customerName', labelEn: 'Customer Name', labelBs: 'Ime i prezime klijenta', type: 'text' },
      { key: 'customerPhone', labelEn: 'Customer Phone', labelBs: 'Telefon klijenta', type: 'text' },
      { key: 'customerEmail', labelEn: 'Customer Email', labelBs: 'Email klijenta', type: 'text' },
      { key: 'partySize', labelEn: 'Party Size', labelBs: 'Broj putnika', type: 'number', required: true },
      { key: 'createCustomerIfMissing', labelEn: 'Draft New Customer Record', labelBs: 'Pripremi nacrt novog klijenta', type: 'boolean' },
    ],
  },
  payment_followup: {
    key: 'payment_followup',
    version: 1,
    minRole: 'manager',
    titleEn: 'Payment Follow-up',
    titleBs: 'Praćenje naplate',
    descriptionEn:
      'Review overdue and upcoming pending installments grouped strictly by currency and prepare approval-gated reminder message drafts (never modifies ledgers or auto-sends).',
    descriptionBs:
      'Pregledaj dospjele i predstojeće rate strogo odvojeno po valutama i pripremi nacrte podsjetnika za odobrenje (bez izmjene uplata ili automatskog slanja).',
    allowedOperations: ['audit_open_installments_by_currency', 'prepare_payment_reminder_drafts'],
    editableFields: [
      { key: 'horizonDays', labelEn: 'Upcoming Window (Days)', labelBs: 'Prozor narednih dana', type: 'number' },
      { key: 'currencyFilter', labelEn: 'Currency Filter (optional)', labelBs: 'Filter valute (opciono)', type: 'text' },
      { key: 'reservationId', labelEn: 'Specific Reservation ID', labelBs: 'ID specifične rezervacije', type: 'text' },
    ],
  },
  management_report: {
    key: 'management_report',
    version: 1,
    minRole: 'agent',
    titleEn: 'Management & Operations Report',
    titleBs: 'Izvještaj menadžmenta i operacija',
    descriptionEn:
      'Generate a verified period snapshot covering reservations, inquiry pipeline, currency-separated payments, departure readiness, and commercial opportunities.',
    descriptionBs:
      'Generiši verifikovani pregled rezervacija, prodajnog toka, uplata odvojenih po valutama, spremnosti polazaka i komercijalnih prilika.',
    allowedOperations: ['compile_verified_management_report', 'generate_grounded_narrative'],
    editableFields: [
      { key: 'periodDays', labelEn: 'Reporting Window (Days)', labelBs: 'Period izvještaja (dana)', type: 'number' },
      { key: 'includeAiNarrative', labelEn: 'Generate AI Executive Summary', labelBs: 'Generiši AI sažetak', type: 'boolean' },
    ],
  },
};

const SENSITIVE_KEY_PATTERN = /(passport|document_?number|id_?document|birth|dob|email|phone|password|secret|token)/i;

/**
 * Strip direct personal identifiers before forwarding workflow metrics to optional LLM narrative helpers.
 */
export function redactPiiForLlm<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => redactPiiForLlm(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactPiiForLlm(v);
      }
    }
    return out as T;
  }
  if (typeof value === 'string') {
    return value
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
      .replace(/\+?\d[\d\s-]{6,}\d/g, '[REDACTED_PHONE]') as unknown as T;
  }
  return value;
}

function addCurrencyCents(map: Record<string, number>, currency: string | null | undefined, cents: number) {
  if (cents <= 0) return;
  const cur = normalizeCurrency(currency);
  map[cur] = (map[cur] || 0) + cents;
}

function centsMapToAmounts(map: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [cur, cents] of Object.entries(map)) {
    out[cur] = Number(fromMoneyCents(cents).toFixed(2));
  }
  return out;
}

function uuidOrNull(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed) ? trimmed : null;
}

function normalizeBoolean(val: unknown, fallback: boolean): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
  }
  return fallback;
}

export function requiredRoleForOperation(operationKey: string): 'agent' | 'manager' {
  if (operationKey === 'create_package_draft' || operationKey === 'create_departure_draft') return 'manager';
  if (operationKey === 'audit_open_installments_by_currency' || operationKey === 'prepare_payment_reminder_drafts') {
    return 'manager';
  }
  return 'agent';
}

export async function planWorkflowTemplate(
  templateKey: WorkflowTemplateKey,
  ctx: WorkflowContext,
  rawInputs: Record<string, any> = {},
): Promise<PlannedWorkflowResult> {
  const desc = WORKFLOW_TEMPLATES[templateKey];
  const isBs = ctx.locale === 'bs';

  let mergedInputs = { ...rawInputs };
  if (typeof rawInputs.documentJobId === 'string' && uuidOrNull(rawInputs.documentJobId)) {
    const { data: docJob } = await supabaseAdmin
      .from('ai_document_jobs')
      .select('id, document_type, edited_data, target_entity_type, target_entity_id')
      .eq('id', rawInputs.documentJobId)
      .eq('org_id', ctx.orgId)
      .maybeSingle();
    if (docJob && (docJob as any).edited_data) {
      const ed = (docJob as any).edited_data as Record<string, any>;
      mergedInputs = {
        name: ed.title || ed.hotel_name || mergedInputs.name,
        destination: ed.destination || mergedInputs.destination,
        startDate: ed.start_date || ed.check_in || mergedInputs.startDate,
        endDate: ed.end_date || ed.check_out || mergedInputs.endDate,
        durationDays: ed.duration_days || mergedInputs.durationDays,
        departureId: (docJob as any).target_entity_type === 'departure' ? (docJob as any).target_entity_id : mergedInputs.departureId,
        reservationId: (docJob as any).target_entity_type === 'reservation' ? (docJob as any).target_entity_id : mergedInputs.reservationId,
        notes: ed.included_services || mergedInputs.notes,
        ...mergedInputs,
      };
    }
  }
  rawInputs = mergedInputs;

  if (templateKey === 'departure_preparation') {
    const departureId = uuidOrNull(rawInputs.departureId ?? rawInputs.entityId);
    const notes = typeof rawInputs.notes === 'string' ? rawInputs.notes.trim().slice(0, 1000) : null;

    if (!departureId) {
      return {
        templateKey,
        templateVersion: desc.version,
        title: isBs ? 'Priprema polaska (potreban odabir)' : 'Departure Preparation (select departure)',
        entityType: 'departure',
        entityId: null,
        normalizedInputs: { departureId: null, notes },
        missingFields: ['departureId'],
        planSummary: {
          mode: 'awaiting_departure_selection',
          note: isBs ? 'Unesite ID polaska da izvršim provjeru spremnosti.' : 'Provide a valid departureId to run readiness audit.',
        },
        steps: [
          {
            stepKey: 'audit_readiness',
            stepOrder: 1,
            title: isBs ? 'Provjera operativne spremnosti polaska' : 'Audit departure operational readiness',
            stepType: 'read_check',
            operationKey: 'audit_departure_readiness',
            dependsOn: [],
            requiresApproval: false,
            initialStatus: 'awaiting_information',
            inputPayload: { departureId: null, notes },
          },
          {
            stepKey: 'compile_brief',
            stepOrder: 2,
            title: isBs ? 'Operativna lista i linkovi dokumenata' : 'Operational checklist & document links',
            stepType: 'report',
            operationKey: 'compile_operational_brief',
            dependsOn: ['audit_readiness'],
            requiresApproval: false,
            initialStatus: 'awaiting_information',
            inputPayload: { departureId: null },
          },
        ],
      };
    }

    const readiness = await computeDepartureReadiness(ctx.orgId, departureId, ctx.userRole);
    if (!readiness) {
      throw new Error('DEPARTURE_NOT_FOUND');
    }
    const depTitle = `${readiness.packageName} (${String(readiness.departAt).slice(0, 10)})`;
    const blockers = readiness.checks.filter((c) => c.status === 'blocked' || c.status === 'warning');

    return {
      templateKey,
      templateVersion: desc.version,
      title: isBs ? `Priprema polaska: ${depTitle}` : `Departure Prep: ${depTitle}`,
      entityType: 'departure',
      entityId: departureId,
      normalizedInputs: { departureId, notes },
      missingFields: [],
      planSummary: {
        overallStatus: readiness.overallStatus,
        readinessPercent: readiness.readinessPercent,
        blockerCount: readiness.blockerCount,
        warningCount: readiness.warningCount,
        booked: readiness.booked,
        capacity: readiness.capacity,
      },
      steps: [
        {
          stepKey: 'audit_readiness',
          stepOrder: 1,
          title: isBs ? 'Provjera putnika, dokumenata, sjedišta, soba i naplate' : 'Verify passengers, documents, seats, rooms & payments',
          stepType: 'read_check',
          operationKey: 'audit_departure_readiness',
          dependsOn: [],
          requiresApproval: false,
          initialStatus: 'ready',
          inputPayload: { departureId, notes },
          previewSummary: {
            overallStatus: readiness.overallStatus,
            readinessPercent: readiness.readinessPercent,
            checks: readiness.checks,
          },
        },
        {
          stepKey: 'compile_brief',
          stepOrder: 2,
          title: isBs ? 'Generiši operativnu checklistu i linkove' : 'Compile operational checklist & document links',
          stepType: 'report',
          operationKey: 'compile_operational_brief',
          dependsOn: ['audit_readiness'],
          requiresApproval: false,
          initialStatus: 'ready',
          inputPayload: {
            departureId,
            blockerCheckIds: blockers.map((b) => b.id),
            notes,
          },
        },
      ],
    };
  }

  if (templateKey === 'package_builder') {
    const includeDeparture = normalizeBoolean(rawInputs.includeDeparture, Boolean(rawInputs.departAt || rawInputs.startDate || rawInputs.capacity));
    const { payload: pkgPayload } = normalizeActionPayload('create_package_draft', rawInputs, {
      locale: ctx.locale,
      suggestName: true,
    });
    const pkgEval = evaluateProposalDraft('create_package_draft', pkgPayload);

    const steps: PlannedWorkflowStep[] = [
      {
        stepKey: 'create_package',
        stepOrder: 1,
        title: isBs ? 'Kreiraj odobreni paket' : 'Create approved package',
        stepType: 'mutation_proposal',
        operationKey: 'create_package_draft',
        dependsOn: [],
        requiresApproval: true,
        initialStatus: pkgEval.valid ? 'ready' : 'awaiting_information',
        inputPayload: pkgPayload,
        previewSummary: { valid: pkgEval.valid, missingFields: pkgEval.missingFields },
      },
    ];

    const missing = [...pkgEval.missingFields];
    const normalizedInputs: Record<string, any> = {
      ...pkgPayload,
      includeDeparture,
    };

    if (includeDeparture) {
      const rawDepInput = {
        packageName: pkgPayload.name,
        departAt: rawInputs.departAt ?? pkgPayload.startDate,
        returnAt: rawInputs.returnAt ?? pkgPayload.endDate,
        capacity: rawInputs.capacity ?? pkgPayload.maxParticipants ?? 20,
        transportType: rawInputs.transportType ?? pkgPayload.transportType ?? 'none',
      };
      const { payload: depPayload } = normalizeActionPayload('create_departure_draft', rawDepInput, { locale: ctx.locale });
      const depMissing: string[] = [];
      if (!depPayload.departAt) depMissing.push('startDate');
      if (!depPayload.returnAt) depMissing.push('endDate');
      if (!depPayload.capacity) depMissing.push('maxParticipants');
      for (const m of depMissing) {
        if (!missing.includes(m)) missing.push(m);
      }

      normalizedInputs.departAt = depPayload.departAt;
      normalizedInputs.returnAt = depPayload.returnAt;
      normalizedInputs.capacity = depPayload.capacity;

      steps.push({
        stepKey: 'create_departure',
        stepOrder: 2,
        title: isBs ? 'Kreiraj povezani aktivni polazak' : 'Create linked active departure',
        stepType: 'mutation_proposal',
        operationKey: 'create_departure_draft',
        dependsOn: ['create_package'],
        requiresApproval: true,
        initialStatus: depMissing.length === 0 ? 'ready' : 'awaiting_information',
        inputPayload: {
          packageId: '__FROM_PREVIOUS_PACKAGE__',
          packageName: pkgPayload.name,
          departAt: depPayload.departAt,
          returnAt: depPayload.returnAt,
          capacity: depPayload.capacity,
          transportType: depPayload.transportType,
        },
        previewSummary: { valid: depMissing.length === 0, missingFields: depMissing },
      });
    }

    const titleDest = pkgPayload.name || pkgPayload.destination || (isBs ? 'Novi aranžman' : 'New Package');
    return {
      templateKey,
      templateVersion: desc.version,
      title: isBs ? `Kreator paketa: ${titleDest}` : `Package Builder: ${titleDest}`,
      entityType: 'package',
      entityId: null,
      normalizedInputs,
      missingFields: missing,
      planSummary: { includeDeparture, destination: pkgPayload.destination, currency: pkgPayload.currency },
      steps,
    };
  }

  if (templateKey === 'inquiry_to_quotation') {
    const inquiryId = uuidOrNull(rawInputs.inquiryId ?? rawInputs.entityId);
    if (!inquiryId) {
      return {
        templateKey,
        templateVersion: desc.version,
        title: isBs ? 'Upit u ponudu (odaberite upit)' : 'Inquiry to Quotation (select inquiry)',
        entityType: 'inquiry',
        entityId: null,
        normalizedInputs: { inquiryId: null },
        missingFields: ['inquiryId'],
        planSummary: {},
        steps: [
          {
            stepKey: 'analyze_inquiry',
            stepOrder: 1,
            title: isBs ? 'Analiza zahtjeva upita i paketa' : 'Analyze inquiry & matching packages',
            stepType: 'read_check',
            operationKey: 'analyze_inquiry_and_packages',
            dependsOn: [],
            requiresApproval: false,
            initialStatus: 'awaiting_information',
            inputPayload: { inquiryId: null },
          },
        ],
      };
    }

    const { data: inq, error: inqErr } = await supabaseAdmin
      .from('inquiries')
      .select('id, contact_name, destination, travel_start, travel_end, travelers, budget, currency, trip_type, notes, stage')
      .eq('id', inquiryId)
      .eq('org_id', ctx.orgId)
      .maybeSingle();

    if (inqErr || !inq) {
      throw new Error('INQUIRY_NOT_FOUND');
    }

    const destKeyword = typeof inq.destination === 'string' && inq.destination.trim() ? inq.destination.trim() : null;
    let pkgQuery = supabaseAdmin
      .from('packages')
      .select('id, name, destination, base_price, currency, duration_days, start_date, end_date, max_participants')
      .eq('org_id', ctx.orgId)
      .eq('is_active', true)
      .limit(8);
    if (destKeyword) {
      pkgQuery = pkgQuery.ilike('destination', `%${destKeyword}%`);
    }
    const { data: matchedPackages } = await pkgQuery;
    const pkgs = matchedPackages || [];
    const primaryPkg = pkgs[0] || null;

    const unitPriceRaw = numericPreprocess(rawInputs.unitPrice ?? rawInputs.netUnitPrice ?? primaryPkg?.base_price ?? inq.budget ?? null);
    const unitPrice = typeof unitPriceRaw === 'number' && Number.isFinite(unitPriceRaw) && unitPriceRaw > 0 ? unitPriceRaw : null;
    const travelersRaw = numericPreprocess(rawInputs.travelers ?? inq.travelers ?? 1);
    const travelers = typeof travelersRaw === 'number' && Number.isFinite(travelersRaw) && travelersRaw > 0 ? Math.round(travelersRaw) : 1;
    const currency = normalizeCurrency(rawInputs.currency || primaryPkg?.currency || inq.currency || 'BAM');
    const title =
      typeof rawInputs.title === 'string' && rawInputs.title.trim()
        ? rawInputs.title.trim()
        : `${inq.destination || primaryPkg?.destination || 'Travel'} — ${inq.contact_name}`;
    const clientNotes =
      typeof rawInputs.clientNotes === 'string'
        ? rawInputs.clientNotes.trim()
        : (inq.notes ? String(inq.notes) : null);

    const missingFields: string[] = [];
    if (!inq.destination && !primaryPkg?.destination) missingFields.push('destination');
    if (unitPrice === null) missingFields.push('unitPrice');

    const quotationPayload = {
      title,
      currency,
      clientNotes,
      items:
        unitPrice !== null
          ? [
              {
                title: primaryPkg ? `${primaryPkg.name} (${primaryPkg.destination})` : `${inq.destination || 'Travel'} package`,
                quantity: travelers,
                netUnitPrice: unitPrice,
                markupPercent: 0,
              },
            ]
          : [],
    };
    const quoEval = evaluateProposalDraft('create_quotation_draft', quotationPayload);

    return {
      templateKey,
      templateVersion: desc.version,
      title: isBs ? `Ponuda za upit: ${inq.contact_name}` : `Inquiry to Quotation: ${inq.contact_name}`,
      entityType: 'inquiry',
      entityId: inq.id,
      normalizedInputs: {
        inquiryId: inq.id,
        title,
        currency,
        unitPrice,
        travelers,
        clientNotes,
        matchedPackageId: primaryPkg?.id || null,
      },
      missingFields,
      planSummary: {
        contactName: inq.contact_name,
        destination: inq.destination,
        matchedPackagesCount: pkgs.length,
        currency,
        unitPrice,
        travelers,
      },
      steps: [
        {
          stepKey: 'analyze_inquiry',
          stepOrder: 1,
          title: isBs ? 'Sumiraj upit i dostupne pakete' : 'Summarize inquiry & matching packages',
          stepType: 'read_check',
          operationKey: 'analyze_inquiry_and_packages',
          dependsOn: [],
          requiresApproval: false,
          initialStatus: 'ready',
          inputPayload: { inquiryId: inq.id, destination: inq.destination, matchedPackageId: primaryPkg?.id || null },
          previewSummary: {
            inquiry: {
              id: inq.id,
              contactName: inq.contact_name,
              destination: inq.destination,
              travelStart: inq.travel_start,
              travelEnd: inq.travel_end,
              travelers,
              budget: inq.budget,
              currency: inq.currency,
            },
            matchedPackages: pkgs.map((p: any) => ({
              id: p.id,
              name: p.name,
              destination: p.destination,
              basePrice: p.base_price,
              currency: p.currency,
              route: `/packages/${p.id}`,
            })),
          },
        },
        {
          stepKey: 'create_quotation',
          stepOrder: 2,
          title: isBs ? 'Kreiraj odobreni nacrt ponude' : 'Create approved quotation draft',
          stepType: 'mutation_proposal',
          operationKey: 'create_quotation_draft',
          dependsOn: ['analyze_inquiry'],
          requiresApproval: true,
          initialStatus: quoEval.valid && missingFields.length === 0 ? 'ready' : 'awaiting_information',
          inputPayload: quotationPayload,
        },
        {
          stepKey: 'reply_draft',
          stepOrder: 3,
          title: isBs ? 'Pripremi nacrt odgovora klijentu (ručno slanje)' : 'Prepare customer reply draft (manual send only)',
          stepType: 'draft_content',
          operationKey: 'compose_customer_reply_draft',
          dependsOn: ['analyze_inquiry'],
          requiresApproval: true,
          initialStatus: missingFields.length === 0 ? 'ready' : 'awaiting_information',
          inputPayload: {
            inquiryId: inq.id,
            contactName: inq.contact_name,
            destination: inq.destination || primaryPkg?.destination || null,
            travelers,
            unitPrice,
            currency,
            locale: ctx.locale,
          },
        },
      ],
    };
  }

  if (templateKey === 'reservation_processing') {
    const departureId = uuidOrNull(rawInputs.departureId ?? (rawInputs.entityType === 'departure' ? rawInputs.entityId : null));
    const customerId = uuidOrNull(rawInputs.customerId);
    const customerName = typeof rawInputs.customerName === 'string' && rawInputs.customerName.trim() ? rawInputs.customerName.trim() : null;
    const customerPhone = typeof rawInputs.customerPhone === 'string' && rawInputs.customerPhone.trim() ? rawInputs.customerPhone.trim() : null;
    const customerEmail = typeof rawInputs.customerEmail === 'string' && rawInputs.customerEmail.trim() ? rawInputs.customerEmail.trim() : null;
    const partyRaw = numericPreprocess(rawInputs.partySize ?? rawInputs.travelers ?? 1);
    const partySize = typeof partyRaw === 'number' && Number.isFinite(partyRaw) && partyRaw > 0 ? Math.round(partyRaw) : 1;
    const createCustomerIfMissing = normalizeBoolean(rawInputs.createCustomerIfMissing, Boolean(!customerId && customerName));

    const missingFields: string[] = [];
    if (!departureId) missingFields.push('departureId');
    if (!customerId && !customerName) missingFields.push('customerName');

    const steps: PlannedWorkflowStep[] = [
      {
        stepKey: 'verify_prerequisites',
        stepOrder: 1,
        title: isBs ? 'Provjeri kapacitet polaska, duplikate i cijenu' : 'Verify departure capacity, duplicates & pricing',
        stepType: 'read_check',
        operationKey: 'verify_reservation_prerequisites',
        dependsOn: [],
        requiresApproval: false,
        initialStatus: departureId ? 'ready' : 'awaiting_information',
        inputPayload: { departureId, customerId, customerName, partySize },
      },
    ];

    if (createCustomerIfMissing && !customerId) {
      const { payload: custPayload } = normalizeActionPayload(
        'create_customer_draft',
        { fullName: customerName, phone: customerPhone, email: customerEmail },
        { locale: ctx.locale },
      );
      const custEval = evaluateProposalDraft('create_customer_draft', custPayload);
      steps.push({
        stepKey: 'create_customer',
        stepOrder: 2,
        title: isBs ? 'Kreiraj profil novog klijenta (uz odobrenje)' : 'Create new customer record (approval required)',
        stepType: 'mutation_proposal',
        operationKey: 'create_customer_draft',
        dependsOn: ['verify_prerequisites'],
        requiresApproval: true,
        initialStatus: custEval.valid && missingFields.length === 0 ? 'ready' : 'awaiting_information',
        inputPayload: custPayload,
      });
    }

    return {
      templateKey,
      templateVersion: desc.version,
      title: isBs ? 'Provjera rezervacije' : 'Reservation Readiness Check',
      entityType: departureId ? 'departure' : 'reservation',
      entityId: departureId,
      normalizedInputs: {
        departureId,
        customerId,
        customerName,
        customerPhone,
        customerEmail,
        partySize,
        createCustomerIfMissing,
      },
      missingFields,
      planSummary: { departureId, customerId, customerName, partySize },
      steps,
    };
  }

  if (templateKey === 'payment_followup') {
    const horizonRaw = numericPreprocess(rawInputs.horizonDays ?? 14);
    const horizonDays = typeof horizonRaw === 'number' && Number.isFinite(horizonRaw) ? Math.min(90, Math.max(1, Math.round(horizonRaw))) : 14;
    const currencyFilter =
      typeof rawInputs.currencyFilter === 'string' && rawInputs.currencyFilter.trim()
        ? normalizeCurrency(rawInputs.currencyFilter)
        : null;
    const reservationId = uuidOrNull(rawInputs.reservationId ?? (rawInputs.entityType === 'reservation' ? rawInputs.entityId : null));

    return {
      templateKey,
      templateVersion: desc.version,
      title: isBs ? 'Praćenje naplate i podsjetnici' : 'Payment Follow-up & Reminders',
      entityType: reservationId ? 'reservation' : 'payments',
      entityId: reservationId,
      normalizedInputs: { horizonDays, currencyFilter, reservationId },
      missingFields: [],
      planSummary: { horizonDays, currencyFilter, reservationId },
      steps: [
        {
          stepKey: 'audit_installments',
          stepOrder: 1,
          title: isBs ? 'Razvrstaj dospjele i buduće rate po valutama' : 'Classify overdue & upcoming balances by currency',
          stepType: 'read_check',
          operationKey: 'audit_open_installments_by_currency',
          dependsOn: [],
          requiresApproval: false,
          initialStatus: 'ready',
          inputPayload: { horizonDays, currencyFilter, reservationId },
        },
        {
          stepKey: 'prepare_reminders',
          stepOrder: 2,
          title: isBs ? 'Pripremi nacrte podsjetnika klijentima (bez auto-slanja)' : 'Prepare customer payment reminder drafts (no auto-send)',
          stepType: 'draft_content',
          operationKey: 'prepare_payment_reminder_drafts',
          dependsOn: ['audit_installments'],
          requiresApproval: true,
          initialStatus: 'ready',
          inputPayload: { horizonDays, currencyFilter, reservationId, locale: ctx.locale },
        },
      ],
    };
  }

  // management_report
  const periodRaw = numericPreprocess(rawInputs.periodDays ?? 30);
  const periodDays = typeof periodRaw === 'number' && Number.isFinite(periodRaw) ? Math.min(365, Math.max(7, Math.round(periodRaw))) : 30;
  const includeAiNarrative = normalizeBoolean(rawInputs.includeAiNarrative, true);

  const steps: PlannedWorkflowStep[] = [
    {
      stepKey: 'compile_metrics',
      stepOrder: 1,
      title: isBs ? 'Izračunaj verifikovane pokazatelje agencije' : 'Compile verified agency metrics & readiness summary',
      stepType: 'report',
      operationKey: 'compile_verified_management_report',
      dependsOn: [],
      requiresApproval: false,
      initialStatus: 'ready',
      inputPayload: { periodDays },
    },
  ];
  if (includeAiNarrative) {
    steps.push({
      stepKey: 'narrative_summary',
      stepOrder: 2,
      title: isBs ? 'Generiši sažetak za menadžment (bez izmišljenih brojki)' : 'Generate executive summary (strictly grounded)',
      stepType: 'report',
      operationKey: 'generate_grounded_narrative',
      dependsOn: ['compile_metrics'],
      requiresApproval: false,
      initialStatus: 'ready',
      inputPayload: { periodDays, locale: ctx.locale },
    });
  }

  return {
    templateKey,
    templateVersion: desc.version,
    title: isBs ? `Izvještaj menadžmenta (${periodDays}d)` : `Management Report (${periodDays}d)`,
    entityType: 'report',
    entityId: null,
    normalizedInputs: { periodDays, includeAiNarrative },
    missingFields: [],
    planSummary: { periodDays, includeAiNarrative },
    steps,
  };
}

export async function executeTemplateStep(
  templateKey: WorkflowTemplateKey,
  step: {
    step_key: string;
    step_type: WorkflowStepType;
    operation_key: string;
    input_payload: Record<string, any>;
  },
  ctx: WorkflowContext,
  priorOutputs: Record<string, any>,
): Promise<Record<string, any>> {
  const op = step.operation_key;
  const payload = step.input_payload || {};
  const isBs = ctx.locale === 'bs';
  const isManager = MANAGER_ROLES.has((ctx.userRole || '').toLowerCase());

  if (!WORKFLOW_TEMPLATES[templateKey]?.allowedOperations.includes(op)) {
    throw new Error(`Disallowed operation "${op}" for template "${templateKey}"`);
  }

  // Shared validated business mutations (reusing M9 aiActionSchemas + executeValidatedActionRecord)
  if (
    op === 'create_package_draft' ||
    op === 'create_departure_draft' ||
    op === 'create_quotation_draft' ||
    op === 'create_customer_draft' ||
    op === 'create_inquiry'
  ) {
    const actionType = op as AiActionType;
    if (!hasAccess(requiredRoleForAction(actionType), ctx.userRole)) {
      throw new Error(`Insufficient role to execute ${actionType}`);
    }

    const mergedPayload = { ...payload };
    if (actionType === 'create_departure_draft' && mergedPayload.packageId === '__FROM_PREVIOUS_PACKAGE__') {
      const createdPkgId = priorOutputs?.create_package?.entityId;
      if (!createdPkgId) throw new Error('Package creation did not produce a packageId for the linked departure');
      mergedPayload.packageId = createdPkgId;
    }

    const { payload: normalized } = normalizeActionPayload(actionType, mergedPayload, {
      locale: ctx.locale,
      suggestName: false,
    });
    const validated = validateExecutionPayload(actionType, normalized);
    if (!validated.success) {
      const firstIssue = validated.error.issues[0];
      throw new Error(firstIssue ? `${String(firstIssue.path.join('.'))}: ${firstIssue.message}` : 'Validation failed');
    }

    const result = await executeValidatedActionRecord({
      orgId: ctx.orgId,
      userId: ctx.userId,
      actionType,
      validatedData: validated.data,
      source: 'ai_workflow',
      sourceId: ctx.workflowId || '',
    });
    return result;
  }

  if (op === 'audit_departure_readiness') {
    const depId = uuidOrNull(payload.departureId);
    if (!depId) throw new Error('Valid departureId is required');
    const report = await computeDepartureReadiness(ctx.orgId, depId, ctx.userRole);
    if (!report) throw new Error('Departure not found in organization');
    return {
      departureId: depId,
      packageName: report.packageName,
      destination: report.destination,
      departAt: report.departAt,
      overallStatus: report.overallStatus,
      readinessPercent: report.readinessPercent,
      blockerCount: report.blockerCount,
      warningCount: report.warningCount,
      booked: report.booked,
      capacity: report.capacity,
      checks: report.checks,
    };
  }

  if (op === 'compile_operational_brief') {
    const depId = uuidOrNull(payload.departureId);
    if (!depId) throw new Error('Valid departureId is required');
    const audit = priorOutputs?.audit_readiness || (await computeDepartureReadiness(ctx.orgId, depId, ctx.userRole));
    const unresolved = (audit.checks || []).filter((c: any) => c.status === 'blocked' || c.status === 'warning');

    return {
      departureId: depId,
      readyToOperate: audit.blockerCount === 0,
      unresolvedBlockers: unresolved.map((c: any) => ({
        id: c.id,
        status: c.status,
        summary: c.summary,
        actionRoute: c.actionRoute,
      })),
      operationalLinks: [
        { label: isBs ? 'Detalji polaska' : 'Departure Overview', route: `/departures/${depId}` },
        { label: isBs ? 'Lista putnika i dokumenti' : 'Passenger Roster & Docs', route: `/departures/${depId}?tab=passengers` },
        { label: isBs ? 'Raspored soba (Rooming)' : 'Rooming Assignments', route: `/departures/${depId}?tab=rooming` },
        { label: isBs ? 'Raspored sjedišta' : 'Seat Map', route: `/departures/${depId}?tab=seats` },
        { label: isBs ? 'Operativni dokumenti' : 'Departure Documents', route: `/departures/${depId}?tab=documents` },
      ],
      notes: payload.notes || null,
    };
  }

  if (op === 'analyze_inquiry_and_packages') {
    const inqId = uuidOrNull(payload.inquiryId);
    if (!inqId) throw new Error('Valid inquiryId is required');
    const { data: inq } = await supabaseAdmin
      .from('inquiries')
      .select('id, contact_name, destination, travel_start, travel_end, travelers, budget, currency, stage, notes')
      .eq('id', inqId)
      .eq('org_id', ctx.orgId)
      .single();
    if (!inq) throw new Error('Inquiry not found in organization');

    let pkgQuery = supabaseAdmin
      .from('packages')
      .select('id, name, destination, base_price, currency, duration_days')
      .eq('org_id', ctx.orgId)
      .eq('is_active', true)
      .limit(6);
    if (inq.destination) {
      pkgQuery = pkgQuery.ilike('destination', `%${inq.destination}%`);
    }
    const { data: pkgs } = await pkgQuery;

    return {
      inquiry: {
        id: inq.id,
        contactName: inq.contact_name,
        destination: inq.destination,
        travelStart: inq.travel_start,
        travelEnd: inq.travel_end,
        travelers: inq.travelers,
        budget: inq.budget,
        currency: normalizeCurrency(inq.currency),
        route: '/inquiries',
      },
      matchedPackages: (pkgs || []).map((p: any) => ({
        id: p.id,
        name: p.name,
        destination: p.destination,
        basePrice: p.base_price,
        currency: normalizeCurrency(p.currency),
        route: `/packages/${p.id}`,
      })),
    };
  }

  if (op === 'compose_customer_reply_draft') {
    const createdQuo = priorOutputs?.create_quotation?.record;
    const contactName = payload.contactName || (isBs ? 'Poštovani' : 'Hello');
    const dest = payload.destination || (isBs ? 'vašeg putovanja' : 'your upcoming trip');
    const priceText =
      payload.unitPrice !== null && payload.unitPrice !== undefined
        ? `${Number(payload.unitPrice).toFixed(2)} ${normalizeCurrency(payload.currency)} × ${payload.travelers || 1}`
        : isBs
        ? 'po dogovoru'
        : 'upon confirmation';
    const refLine = createdQuo?.reference ? ` (${createdQuo.reference})` : '';

    const draftText = isBs
      ? `Poštovani/a ${contactName},\n\nHvala Vam na upitu za destinaciju ${dest}. Pripremili smo preliminarnu ponudu${refLine} za ${payload.travelers || 1} putnika (okvirna kalkulacija: ${priceText}).\n\nMolimo Vas da nam potvrdite da li Vam odgovara predloženi termin i struktura aranžmana kako bismo finalizirali rezervaciju.\n\nSrdačan pozdrav,\nVaša turistička agencija`
      : `Dear ${contactName},\n\nThank you for your inquiry regarding ${dest}. We have prepared a preliminary quotation${refLine} for ${payload.travelers || 1} traveler(s) (${priceText}).\n\nPlease let us know if the proposed dates and package details match your expectations so we can proceed with formal booking.\n\nKind regards,\nYour Travel Team`;

    return {
      manualSendOnly: true,
      autoSent: false,
      quotationId: priorOutputs?.create_quotation?.entityId || null,
      quotationRoute: priorOutputs?.create_quotation?.route || null,
      draftSubject: isBs ? `Ponuda za putovanje — ${dest}` : `Travel Quotation — ${dest}`,
      draftMessage: draftText,
    };
  }

  if (op === 'verify_reservation_prerequisites') {
    const depId = uuidOrNull(payload.departureId);
    if (!depId) throw new Error('Valid departureId is required');

    const [depRes, activeResRes] = await Promise.all([
      supabaseAdmin
        .from('departures')
        .select('id, capacity, booked, status, depart_at, return_at, packages(id, name, destination, base_price, currency)')
        .eq('id', depId)
        .eq('org_id', ctx.orgId)
        .single(),
      supabaseAdmin
        .from('reservations')
        .select('id, customer_id, customer_name, party_size, status')
        .eq('org_id', ctx.orgId)
        .eq('departure_id', depId)
        .neq('status', 'cancelled'),
    ]);

    if (depRes.error || !depRes.data) throw new Error('Departure not found in organization');
    const dep: any = depRes.data;
    const activeReservations = (activeResRes.data || []) as any[];
    const bookedSeats = activeReservations.reduce((s, r) => s + Math.max(1, Number(r.party_size || 1)), 0);
    const capacity = Number(dep.capacity || 0);
    const remainingSeats = Math.max(0, capacity - bookedSeats);
    const requestedParty = Math.max(1, Number(payload.partySize || 1));

    const duplicateMatches = activeReservations.filter(
      (r) =>
        (payload.customerId && r.customer_id === payload.customerId) ||
        (payload.customerName && String(r.customer_name || '').toLowerCase() === String(payload.customerName).toLowerCase()),
    );

    const pkg: any = dep.packages || {};
    const basePrice = Number(pkg.base_price || 0);
    const currency = normalizeCurrency(pkg.currency || 'BAM');
    const estimatedTotal = Number((basePrice * requestedParty).toFixed(2));
    const capacityOk = capacity === 0 || remainingSeats >= requestedParty;

    return {
      departureId: dep.id,
      packageName: pkg.name || 'Departure',
      departureRoute: `/departures/${dep.id}`,
      capacity,
      bookedSeats,
      remainingSeats,
      requestedPartySize: requestedParty,
      capacitySufficient: capacityOk,
      duplicateReservationDetected: duplicateMatches.length > 0,
      duplicateReservationIds: duplicateMatches.map((d) => d.id),
      pricingPreview: {
        basePricePerPerson: basePrice,
        estimatedTotal,
        currency,
      },
      bookingPolicyNote: isBs
        ? 'Konačni upis rezervacije i plana rata vrši se kroz standardnu formu Rezervacije radi zaštite kapaciteta i finansijskog dnevnika.'
        : 'Final reservation & installment creation must be completed via the guided New Reservation flow to preserve atomic capacity and ledger invariants.',
      recommendedRoute: '/reservations',
    };
  }

  if (op === 'audit_open_installments_by_currency') {
    if (!isManager) throw new Error('Manager role required for financial follow-up audits');
    const horizonDays = Number(payload.horizonDays || 14);
    const todayKey = new Date().toISOString().slice(0, 10);
    const horizonDate = new Date(Date.now() + horizonDays * 86400000).toISOString().slice(0, 10);

    let resQuery = supabaseAdmin
      .from('reservations')
      .select('id, customer_id, customer_name, departure_id, total_amount, paid_amount, balance_due, currency, payment_status, status, departure:departures(depart_at, package:packages(name))')
      .eq('org_id', ctx.orgId)
      .neq('status', 'cancelled')
      .gt('balance_due', 0)
      .limit(300);
    if (payload.reservationId) resQuery = resQuery.eq('id', payload.reservationId);

    const { data: resRows, error: resErr } = await resQuery;
    if (resErr) throw new Error(resErr.message);

    const openReservations = (resRows || []) as any[];
    const resIds = openReservations.map((r) => r.id);

    let pendingInstallments: any[] = [];
    if (resIds.length > 0) {
      const { data: payRows, error: payErr } = await supabaseAdmin
        .from('payments')
        .select('id, reservation_id, amount, currency, status, due_date, installment_number')
        .eq('org_id', ctx.orgId)
        .eq('status', 'pending')
        .in('reservation_id', resIds)
        .limit(500);
      if (payErr) throw new Error(payErr.message);
      pendingInstallments = payRows || [];
    }

    const overdueByCurrencyCents: Record<string, number> = {};
    const upcomingByCurrencyCents: Record<string, number> = {};
    const totalOpenByCurrencyCents: Record<string, number> = {};

    const overdueByRes = new Map<string, any[]>();
    const upcomingByRes = new Map<string, any[]>();

    for (const p of pendingInstallments) {
      const due = p.due_date ? String(p.due_date).slice(0, 10) : null;
      const cur = normalizeCurrency(p.currency);
      if (payload.currencyFilter && cur !== payload.currencyFilter) continue;
      const cents = toMoneyCents(p.amount);
      if (due && due < todayKey) {
        addCurrencyCents(overdueByCurrencyCents, cur, cents);
        const list = overdueByRes.get(p.reservation_id) || [];
        list.push({ id: p.id, amount: Number(p.amount), currency: cur, dueDate: due, installmentNumber: p.installment_number });
        overdueByRes.set(p.reservation_id, list);
      } else if (due && due <= horizonDate) {
        addCurrencyCents(upcomingByCurrencyCents, cur, cents);
        const list = upcomingByRes.get(p.reservation_id) || [];
        list.push({ id: p.id, amount: Number(p.amount), currency: cur, dueDate: due, installmentNumber: p.installment_number });
        upcomingByRes.set(p.reservation_id, list);
      }
    }

    const prioritizedFollowups = openReservations
      .filter((r) => !payload.currencyFilter || normalizeCurrency(r.currency) === payload.currencyFilter)
      .map((r) => {
        const cur = normalizeCurrency(r.currency);
        const bal = Number(r.balance_due || 0);
        addCurrencyCents(totalOpenByCurrencyCents, cur, toMoneyCents(bal));
        const overdue = overdueByRes.get(r.id) || [];
        const upcoming = upcomingByRes.get(r.id) || [];
        return {
          reservationId: r.id,
          route: `/reservations/${r.id}`,
          customerName: r.customer_name || 'Guest',
          packageName: r.departure?.package?.name || null,
          departAt: r.departure?.depart_at || null,
          currency: cur,
          balanceDue: bal,
          overdueInstallmentCount: overdue.length,
          upcomingInstallmentCount: upcoming.length,
          nextDueDate: overdue[0]?.dueDate || upcoming[0]?.dueDate || null,
          priorityScore: (overdue.length > 0 ? 1000 : 0) + (upcoming.length > 0 ? 100 : 0) + bal,
        };
      })
      .sort((a, b) => b.priorityScore - a.priorityScore)
      .slice(0, 15);

    return {
      currencySeparated: true,
      totalsByCurrency: {
        overdueInstallments: centsMapToAmounts(overdueByCurrencyCents),
        upcomingInstallments: centsMapToAmounts(upcomingByCurrencyCents),
        openReservationBalances: centsMapToAmounts(totalOpenByCurrencyCents),
      },
      prioritizedFollowups,
    };
  }

  if (op === 'prepare_payment_reminder_drafts') {
    if (!isManager) throw new Error('Manager role required for payment reminder drafts');
    const audit = priorOutputs?.audit_installments || { prioritizedFollowups: [], totalsByCurrency: {} };
    const targets = (audit.prioritizedFollowups || []).slice(0, 5);
    const drafts = targets.map((t: any) => ({
      reservationId: t.reservationId,
      route: t.route,
      customerName: t.customerName,
      currency: t.currency,
      balanceDue: t.balanceDue,
      nextDueDate: t.nextDueDate,
      isOverdue: t.overdueInstallmentCount > 0,
      message: isBs
        ? `Poštovani/a ${t.customerName},\n\nPodsjećamo Vas na preostali bilans za Vašu rezervaciju${t.packageName ? ` (${t.packageName})` : ''} u iznosu od ${Number(t.balanceDue).toFixed(2)} ${t.currency}${t.nextDueDate ? ` (rok: ${t.nextDueDate})` : ''}.\n\nMolimo javite nam ukoliko ste već izvršili uplatu ili trebate link za plaćanje.\n\nSrdačan pozdrav,\nVaša agencija`
        : `Dear ${t.customerName},\n\nThis is a friendly reminder regarding the open balance on your reservation${t.packageName ? ` (${t.packageName})` : ''} of ${Number(t.balanceDue).toFixed(2)} ${t.currency}${t.nextDueDate ? ` (due: ${t.nextDueDate})` : ''}.\n\nPlease let us know if you have already settled this payment or require a payment link.\n\nKind regards,\nYour Travel Agency`,
    }));

    return {
      manualSendOnly: true,
      autoSent: false,
      ledgerModified: false,
      totalsByCurrency: audit.totalsByCurrency || {},
      drafts,
    };
  }

  if (op === 'compile_verified_management_report') {
    const periodDays = Number(payload.periodDays || 30);
    const cutoffIso = new Date(Date.now() - periodDays * 86400000).toISOString();
    const todayKey = new Date().toISOString().slice(0, 10);

    const [resOut, inqOut, quoOut, depOut, payOut, signalsOut] = await Promise.all([
      supabaseAdmin
        .from('reservations')
        .select('id, status, party_size, total_amount, paid_amount, balance_due, currency, created_at')
        .eq('org_id', ctx.orgId)
        .gte('created_at', cutoffIso)
        .limit(500),
      supabaseAdmin.from('inquiries').select('id, stage, created_at').eq('org_id', ctx.orgId).limit(500),
      supabaseAdmin
        .from('quotations')
        .select('id, status, sell_total, currency, created_at')
        .eq('org_id', ctx.orgId)
        .limit(500),
      supabaseAdmin
        .from('departures')
        .select('id, depart_at, capacity, booked, status, packages(name, destination)')
        .eq('org_id', ctx.orgId)
        .eq('status', 'active')
        .gte('depart_at', todayKey)
        .order('depart_at', { ascending: true })
        .limit(20),
      isManager
        ? supabaseAdmin
            .from('payments')
            .select('id, amount, currency, status, due_date, payment_date, created_at')
            .eq('org_id', ctx.orgId)
            .gte('created_at', cutoffIso)
            .limit(800)
        : Promise.resolve({ data: [] as any[], error: null }),
      evaluateOrgProactiveSignals(ctx.orgId, ctx.userRole, { includeAcknowledged: false }),
    ]);

    const reservations = (resOut.data || []) as any[];
    const inquiries = (inqOut.data || []) as any[];
    const quotations = (quoOut.data || []) as any[];
    const departures = (depOut.data || []) as any[];
    const payments = (payOut.data || []) as any[];

    const resByStatus: Record<string, number> = {};
    for (const r of reservations) {
      resByStatus[r.status || 'unknown'] = (resByStatus[r.status || 'unknown'] || 0) + 1;
    }

    const inqByStage: Record<string, number> = {};
    for (const i of inquiries) {
      inqByStage[i.stage || 'new'] = (inqByStage[i.stage || 'new'] || 0) + 1;
    }

    const collectedByCurrencyCents: Record<string, number> = {};
    const overduePendingByCurrencyCents: Record<string, number> = {};
    if (isManager) {
      for (const p of payments) {
        const cents = toMoneyCents(p.amount);
        if (p.status === 'succeeded') addCurrencyCents(collectedByCurrencyCents, p.currency, cents);
        else if (p.status === 'pending' && p.due_date && String(p.due_date).slice(0, 10) < todayKey) {
          addCurrencyCents(overduePendingByCurrencyCents, p.currency, cents);
        }
      }
    }

    const readinessSamples = await Promise.all(
      departures.slice(0, 5).map(async (d: any) => {
        try {
          const r = await computeDepartureReadiness(ctx.orgId, d.id, ctx.userRole);
          if (!r) return null;
          return {
            departureId: d.id,
            packageName: r.packageName,
            departAt: String(r.departAt).slice(0, 10),
            overallStatus: r.overallStatus,
            readinessPercent: r.readinessPercent,
            blockerCount: r.blockerCount,
          };
        } catch {
          return null;
        }
      }),
    );

    const signals = signalsOut.signals || [];
    const lowOccupancy = signals.filter((s) => s.signalType === 'low_occupancy_departures');

    return {
      periodDays,
      roleScope: isManager ? 'full_financial' : 'operational',
      currencySeparated: true,
      reservations: {
        totalInPeriod: reservations.length,
        byStatus: resByStatus,
      },
      pipeline: {
        totalInquiries: inquiries.length,
        inquiriesByStage: inqByStage,
        totalQuotations: quotations.length,
        acceptedQuotations: quotations.filter((q) => q.status === 'accepted').length,
      },
      paymentsByCurrency: isManager
        ? {
            collectedInPeriod: centsMapToAmounts(collectedByCurrencyCents),
            overduePending: centsMapToAmounts(overduePendingByCurrencyCents),
          }
        : null,
      upcomingDepartures: readinessSamples.filter(Boolean),
      activeSignalSummary: signalsOut.summary,
      commercialOpportunitiesCount: lowOccupancy.reduce((s, x) => s + Number(x.count || 0), 0),
    };
  }

  if (op === 'generate_grounded_narrative') {
    const metrics = priorOutputs?.compile_metrics || {};
    const redacted = redactPiiForLlm(metrics);

    try {
      const completion = await executeOrgAiCompletion(
        ctx.orgId,
        ctx.userId,
        'read_only_assistant',
        {
          messages: [
            {
              role: 'system',
              content:
                `You are summarizing a verified Travline management report in ${isBs ? 'Bosnian' : 'English'}. ` +
                'Use ONLY numbers present in VERIFIED_REPORT_METRICS. Keep currencies separate. Never invent statistics.',
            },
            {
              role: 'user',
              content: `VERIFIED_REPORT_METRICS: ${JSON.stringify(redacted)}`,
            },
          ],
          temperature: 0.2,
          maxTokens: 700,
        },
        fetch,
        undefined,
        'chat',
      );
      return {
        narrativeSource: 'ai',
        provider: completion.provider,
        model: completion.model,
        narrative: completion.text,
        metrics: redacted,
      };
    } catch {
      const resTotal = Number(redacted?.reservations?.totalInPeriod || 0);
      const activeAlerts = Number(redacted?.activeSignalSummary?.totalActive || 0);
      return {
        narrativeSource: 'deterministic_fallback',
        narrative: isBs
          ? `U proteklih ${redacted.periodDays || 30} dana zabilježeno je ${resTotal} rezervacija i trenutno je aktivno ${activeAlerts} operativno/komercijalnih signala.`
          : `Over the last ${redacted.periodDays || 30} days, ${resTotal} reservations were recorded and ${activeAlerts} operational/commercial signals remain active.`,
        metrics: redacted,
      };
    }
  }

  throw new Error(`Unsupported workflow operation "${op}"`);
}
