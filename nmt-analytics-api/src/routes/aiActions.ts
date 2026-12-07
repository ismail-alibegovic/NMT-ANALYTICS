import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/authenticateToken';
import { requireOrgContext } from '../middleware/requireOrgContext';
import { requireMinimumRole } from '../middleware/requireRole';
import { requireAiEntitlement } from '../middleware/requireAiEntitlement';
import { auditLog, logAuditEntry } from '../middleware/auditLogger';
import { hasAccess } from '../types/roles';
import { supabaseAdmin, handleSupabaseError } from '../lib/supabase';
import { apiError } from '../lib/errors';
import { executeOrgAiCompletion, parseEncryptedCustomHeaders, type ResolvedAiProvider } from '../lib/aiProviderService';
import { decryptSecret } from '../lib/secretVault';
import {
  AI_ACTION_TYPES,
  type AiActionType,
  normalizeActionPayload,
  validateExecutionPayload,
  evaluateProposalDraft,
  requiredRoleForAction,
  extractJsonObject,
} from '../lib/aiActionSchemas';
import { materializeDepartureAccommodationFromPackage } from '../lib/departureAccommodation';
import { materializeDepartureCostsFromPackage } from '../lib/packageCostSnapshots';

export { extractJsonObject };

const router = Router();

export class AiProposalError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const createProposalSchema = z.object({
  actionType: z.enum(AI_ACTION_TYPES),
  prompt: z.string().trim().min(3).max(2000),
  locale: z.enum(['bs', 'en']).default('bs'),
  providerId: z.string().uuid().optional(),
  modelId: z.string().trim().min(1).max(160).optional(),
});

const patchProposalSchema = z.object({
  editedPayload: z.record(z.string(), z.any()).optional(),
  instruction: z.string().trim().min(1).max(2000).optional(),
  currentPayload: z.record(z.string(), z.any()).optional(),
  locale: z.enum(['bs', 'en']).default('bs'),
  providerId: z.string().uuid().optional(),
  modelId: z.string().trim().min(1).max(160).optional(),
});

const confirmSchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(120),
  editedPayload: z.record(z.string(), z.any()).optional(),
});

function computePayloadHash(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload ?? {})).digest('hex').slice(0, 32);
}

export async function resolvePlatformOverrideProvider(
  providerId: string | undefined,
  modelId: string | undefined,
  userId: string | undefined,
): Promise<ResolvedAiProvider | undefined> {
  if (!providerId) return undefined;
  const { data: adminRow } = await supabaseAdmin
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', userId || '')
    .eq('is_active', true)
    .maybeSingle();
  if (!adminRow) {
    throw new AiProposalError(403, 'PLATFORM_ADMIN_REQUIRED', 'Only platform administrators can override AI provider routing');
  }
  const { data: pRow } = await supabaseAdmin.from('ai_providers').select('*').eq('id', providerId).single();
  if (!pRow) {
    throw new AiProposalError(404, 'NOT_FOUND', 'Selected AI provider not found');
  }
  return {
    id: pRow.id,
    scope: pRow.scope,
    providerType: pRow.provider_type,
    protocol: pRow.protocol || 'openai_chat_completions',
    authMethod: pRow.auth_method || 'bearer',
    apiKey: decryptSecret(pRow.encrypted_api_key),
    model: modelId || pRow.default_model,
    fallbackModel: pRow.fallback_model ?? null,
    baseUrl: pRow.base_url ?? null,
    customHeaders: typeof parseEncryptedCustomHeaders === 'function' ? parseEncryptedCustomHeaders(pRow.custom_headers_encrypted) : undefined,
    timeoutMs: Number(pRow.request_timeout_ms ?? 30000),
  };
}

function getSchemaHint(actionType: AiActionType): string {
  if (actionType === 'create_inquiry') {
    return '{"contactName":string|null,"phone":string|null,"email":string|null,"destination":string|null,"travelStart":"YYYY-MM-DD"|null,"travelEnd":"YYYY-MM-DD"|null,"travelers":number|null,"budget":number|null,"currency":"BAM"|"EUR"|"USD","tripType":"scheduled_group"|"tailor_made"|"corporate"|"other","notes":string|null}';
  }
  if (actionType === 'create_quotation_draft') {
    return '{"title":string|null,"currency":"BAM"|"EUR"|"USD","clientNotes":string|null,"items":[{"title":string,"quantity":number|null,"netUnitPrice":number|null,"markupPercent":number|null}]}';
  }
  if (actionType === 'create_package_draft') {
    return '{"name":string|null,"destination":string|null,"durationDays":number|null,"basePrice":number|null,"currency":"BAM"|"EUR"|"USD","maxParticipants":number|null,"startDate":"YYYY-MM-DD"|null,"endDate":"YYYY-MM-DD"|null,"transportType":"flight"|"bus"|"train"|"ship"|"mixed"|"none"|null,"tripType":"beach"|"city"|"pilgrimage"|"honeymoon"|"ski"|"adventure"|"cruise"|"cultural"|"wellness"|"other"|null,"description":string|null}';
  }
  if (actionType === 'create_departure_draft') {
    return '{"packageName":string|null,"departAt":"YYYY-MM-DD"|null,"returnAt":"YYYY-MM-DD"|null,"capacity":number|null,"transportType":"flight"|"bus"|"train"|"ship"|"mixed"|"none"}';
  }
  return '{"fullName":string|null,"phone":string|null,"email":string|null,"notes":string|null}';
}

export async function generateAndSaveProposalDraft(params: {
  orgId: string;
  userId: string | null;
  userRole: string | undefined;
  actionType: AiActionType;
  prompt: string;
  locale: 'bs' | 'en';
  overrideProvider?: ResolvedAiProvider;
}) {
  const { orgId, userId, userRole, actionType, prompt, locale, overrideProvider } = params;
  const minRole = requiredRoleForAction(actionType);
  if (!hasAccess(minRole, userRole)) {
    throw new AiProposalError(403, 'INSUFFICIENT_PERMISSIONS', `Action ${actionType} requires ${minRole} role or higher`);
  }

  const schemaHint = getSchemaHint(actionType);
  let rawAiPayload: any;
  let completionMeta: { provider?: string; model?: string; routedModel?: string; usage?: any; latencyMs?: number } = {};

  try {
    const completion = await executeOrgAiCompletion(
      orgId,
      userId,
      `proposal_${actionType}`,
      {
        messages: [
          {
            role: 'system',
            content: [
              'Extract ONLY information explicitly present in the user prompt into a single raw JSON object (no markdown, no explanation, no <think> tags).',
              'Use ISO YYYY-MM-DD dates when dates are present. Convert KM to BAM. Map plane/airplane/avion to "flight", autobus to "bus".',
              'For any field NOT mentioned by the user (such as price, email, phone, dates, capacity, or count), set it to null — NEVER invent prices, counts, or names.',
              `Language: ${locale}.`,
              `Target schema: ${schemaHint}`,
            ].join(' '),
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.1,
        maxTokens: 1500,
        responseFormat: 'json_object',
      },
      fetch,
      overrideProvider,
      'tools',
    );
    completionMeta = {
      provider: completion.provider,
      model: completion.model,
      routedModel: completion.routedModel || completion.model,
      usage: completion.usage,
      latencyMs: completion.latencyMs,
    };

    try {
      rawAiPayload = extractJsonObject(completion.text);
    } catch {
      // Controlled recovery: ask once for strict raw JSON repair
      const repair = await executeOrgAiCompletion(
        orgId,
        userId,
        `proposal_${actionType}_repair`,
        {
          messages: [
            {
              role: 'system',
              content: `Return ONLY a single valid JSON object matching this exact schema (no markdown, no prose): ${schemaHint}`,
            },
            {
              role: 'user',
              content: `Original request: ${prompt}\nPrevious invalid output: ${String(completion.text || '').slice(0, 600)}`,
            },
          ],
          temperature: 0,
          maxTokens: 900,
          responseFormat: 'json_object',
        },
        fetch,
        overrideProvider,
        'tools',
      );
      rawAiPayload = extractJsonObject(repair.text);
    }
  } catch (err: any) {
    if (err?.message === 'NO_ACTIVE_AI_PROVIDER') {
      throw new AiProposalError(503, 'NO_ACTIVE_AI_PROVIDER', 'No active AI provider is configured to generate structured drafts.');
    }
    if (err instanceof SyntaxError) {
      throw new AiProposalError(422, 'AI_DRAFT_GENERATION_FAILED', 'AI provider did not return valid structured JSON. Please refine your prompt and retry.');
    }
    throw new AiProposalError(502, 'AI_PROVIDER_ERROR', err?.message || 'AI provider failed while generating draft.');
  }

  if (!rawAiPayload || typeof rawAiPayload !== 'object' || Array.isArray(rawAiPayload)) {
    throw new AiProposalError(422, 'AI_DRAFT_INCOMPLETE', 'Generated draft structure is invalid; please include clearer details in your prompt.');
  }

  const { payload: draftData, suggestedFields } = normalizeActionPayload(actionType, rawAiPayload, {
    locale,
    suggestName: true,
  });

  if (actionType === 'create_departure_draft' && !draftData.packageId && draftData.packageName) {
    try {
      const { data: matchedPkg } = await supabaseAdmin
        .from('packages')
        .select('id, name')
        .eq('org_id', orgId)
        .ilike('name', `%${String(draftData.packageName).trim()}%`)
        .limit(1)
        .maybeSingle();
      if (matchedPkg?.id) {
        draftData.packageId = matchedPkg.id;
        draftData.packageName = matchedPkg.name;
      }
    } catch {
      // Non-blocking package hint lookup
    }
  }

  const evaluation = evaluateProposalDraft(actionType, draftData);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const payloadHash = computePayloadHash(draftData);

  const { data, error } = await supabaseAdmin
    .from('ai_action_proposals')
    .insert({
      org_id: orgId,
      created_by: userId,
      action_type: actionType,
      status: 'draft',
      prompt,
      proposed_payload: draftData,
      missing_fields: evaluation.missingFields,
      expires_at: expiresAt,
      payload_hash: payloadHash,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new AiProposalError(500, 'DATABASE_ERROR', error?.message || 'Failed to save AI proposal draft');
  }

  return {
    proposal: data,
    missingFields: evaluation.missingFields,
    fieldErrors: evaluation.fieldErrors,
    suggestedFields,
    diagnostics: completionMeta,
  };
}

export async function updatePendingProposalDraft(params: {
  orgId: string;
  userId: string | null;
  userRole: string | undefined;
  proposalId: string;
  editedPayload?: Record<string, any>;
  instruction?: string;
  currentPayload?: Record<string, any>;
  locale: 'bs' | 'en';
  overrideProvider?: ResolvedAiProvider;
}) {
  const { orgId, userId, userRole, proposalId, editedPayload, instruction, currentPayload, locale, overrideProvider } = params;

  const { data: proposal, error: fetchErr } = await supabaseAdmin
    .from('ai_action_proposals')
    .select('*')
    .eq('id', proposalId)
    .eq('org_id', orgId)
    .single();

  if (fetchErr || !proposal) {
    throw new AiProposalError(404, 'NOT_FOUND', 'Proposal not found');
  }
  if (!hasAccess(requiredRoleForAction(proposal.action_type), userRole)) {
    throw new AiProposalError(403, 'INSUFFICIENT_PERMISSIONS', `Modifying ${proposal.action_type} requires higher role privileges`);
  }
  if (proposal.status !== 'draft') {
    throw new AiProposalError(409, 'PROPOSAL_NOT_DRAFT', 'Only pending draft proposals can be modified');
  }
  if (proposal.expires_at && new Date(proposal.expires_at).getTime() < Date.now()) {
    throw new AiProposalError(410, 'PROPOSAL_EXPIRED', 'This AI proposal has expired. Please generate a fresh draft.');
  }

  const basePayload = {
    ...(proposal.proposed_payload || {}),
    ...(proposal.edited_payload || {}),
    ...(currentPayload || {}),
  };

  let patchObj: Record<string, any> = editedPayload ? { ...editedPayload } : {};
  let diagnostics: any = undefined;

  if (instruction) {
    const schemaHint = getSchemaHint(proposal.action_type);
    try {
      const completion = await executeOrgAiCompletion(
        orgId,
        userId,
        `proposal_${proposal.action_type}_patch`,
        {
          messages: [
            {
              role: 'system',
              content: [
                'Update an existing JSON draft based ONLY on the user instruction.',
                'Return ONLY a raw JSON object containing ONLY the fields that should change (no markdown, no prose, no <think> tags).',
                'Convert KM to BAM, plane/airplane to "flight", autobus to "bus", and dates to YYYY-MM-DD.',
                `Allowed schema keys: ${schemaHint}`,
                `Current draft JSON: ${JSON.stringify(basePayload)}`,
              ].join(' '),
            },
            { role: 'user', content: instruction },
          ],
          temperature: 0.1,
          maxTokens: 700,
          responseFormat: 'json_object',
        },
        fetch,
        overrideProvider,
        'tools',
      );
      diagnostics = {
        provider: completion.provider,
        model: completion.model,
        routedModel: completion.routedModel || completion.model,
        usage: completion.usage,
        latencyMs: completion.latencyMs,
      };
      const aiPatch = extractJsonObject(completion.text);
      if (aiPatch && typeof aiPatch === 'object' && !Array.isArray(aiPatch)) {
        patchObj = { ...patchObj, ...aiPatch };
      }
    } catch (err: any) {
      if (err?.message === 'NO_ACTIVE_AI_PROVIDER') {
        throw new AiProposalError(503, 'NO_ACTIVE_AI_PROVIDER', 'No active AI provider is configured.');
      }
      throw new AiProposalError(422, 'AI_DRAFT_UPDATE_FAILED', err?.message || 'Failed to apply conversational update to draft.');
    }
  }

  const mergedRaw = { ...basePayload, ...patchObj };
  // If dates changed without explicitly changing durationDays in this patch, let normalizeActionPayload recompute durationDays
  if (
    proposal.action_type === 'create_package_draft' &&
    (patchObj.startDate !== undefined || patchObj.endDate !== undefined || patchObj.start_date !== undefined || patchObj.end_date !== undefined) &&
    patchObj.durationDays === undefined &&
    patchObj.duration_days === undefined
  ) {
    delete mergedRaw.durationDays;
  }

  const { payload: normalized } = normalizeActionPayload(proposal.action_type, mergedRaw, {
    locale,
    suggestName: false,
  });

  if (proposal.action_type === 'create_departure_draft' && !normalized.packageId && normalized.packageName) {
    try {
      const { data: matchedPkg } = await supabaseAdmin
        .from('packages')
        .select('id, name')
        .eq('org_id', orgId)
        .ilike('name', `%${String(normalized.packageName).trim()}%`)
        .limit(1)
        .maybeSingle();
      if (matchedPkg?.id) {
        normalized.packageId = matchedPkg.id;
        normalized.packageName = matchedPkg.name;
      }
    } catch {
      // Non-blocking
    }
  }

  const evaluation = evaluateProposalDraft(proposal.action_type, normalized);
  const payloadHash = computePayloadHash(normalized);

  const { data: updated, error: updateErr } = await supabaseAdmin
    .from('ai_action_proposals')
    .update({
      edited_payload: normalized,
      missing_fields: evaluation.missingFields,
      payload_hash: payloadHash,
      updated_at: new Date().toISOString(),
    })
    .eq('id', proposal.id)
    .eq('org_id', orgId)
    .eq('status', 'draft')
    .select('*')
    .single();

  if (updateErr || !updated) {
    throw new AiProposalError(500, 'DATABASE_ERROR', updateErr?.message || 'Failed to save proposal edits');
  }

  await logAuditEntry({
    org_id: orgId,
    user_id: userId || '00000000-0000-0000-0000-000000000000',
    action: 'UPDATE',
    entity: 'ai_action_proposal',
    entity_id: proposal.id,
    metadata: { instruction: instruction || null, missingFields: evaluation.missingFields },
  });

  return {
    proposal: updated,
    missingFields: evaluation.missingFields,
    fieldErrors: evaluation.fieldErrors,
    diagnostics,
  };
}

router.get(
  '/ai/proposals',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const { data, error } = await supabaseAdmin
      .from('ai_action_proposals')
      .select('*')
      .eq('org_id', req.orgId!)
      .order('created_at', { ascending: false })
      .limit(25);

    if (error) return handleSupabaseError(res, error, 'Failed to list AI proposals');
    return res.json({ proposals: data || [] });
  },
);

router.post(
  '/ai/proposals',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  auditLog('CREATE', 'ai_action_proposal'),
  async (req: Request, res: Response) => {
    const parsed = createProposalSchema.safeParse(req.body);
    if (!parsed.success) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid proposal request', parsed.error.issues);

    const { actionType, prompt, locale, providerId, modelId } = parsed.data;
    try {
      const overrideProvider = await resolvePlatformOverrideProvider(providerId, modelId, req.user?.id);
      const out = await generateAndSaveProposalDraft({
        orgId: req.orgId!,
        userId: req.user?.id || null,
        userRole: req.user?.role,
        actionType,
        prompt,
        locale,
        overrideProvider,
      });
      return res.status(201).json({
        ...out.proposal,
        missingFields: out.missingFields,
        fieldErrors: out.fieldErrors,
        suggestedFields: out.suggestedFields,
      });
    } catch (err: any) {
      if (err instanceof AiProposalError) {
        return apiError(res, err.status, err.code, err.message, err.details);
      }
      return apiError(res, 500, 'INTERNAL_ERROR', err?.message || 'Failed to generate proposal');
    }
  },
);

router.patch(
  '/ai/proposals/:id',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = patchProposalSchema.safeParse(req.body);
    if (!parsed.success) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid proposal update payload', parsed.error.issues);

    const { editedPayload, instruction, currentPayload, locale, providerId, modelId } = parsed.data;
    if (!editedPayload && !instruction) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Either editedPayload or instruction is required');
    }

    try {
      const overrideProvider = await resolvePlatformOverrideProvider(providerId, modelId, req.user?.id);
      const out = await updatePendingProposalDraft({
        orgId: req.orgId!,
        userId: req.user?.id || null,
        userRole: req.user?.role,
        proposalId: req.params.id,
        editedPayload,
        instruction,
        currentPayload,
        locale,
        overrideProvider,
      });
      return res.json({
        ...out.proposal,
        missingFields: out.missingFields,
        fieldErrors: out.fieldErrors,
      });
    } catch (err: any) {
      if (err instanceof AiProposalError) {
        return apiError(res, err.status, err.code, err.message, err.details);
      }
      return apiError(res, 500, 'INTERNAL_ERROR', err?.message || 'Failed to update proposal');
    }
  },
);

export function deterministicActionRecordId(orgId: string, source: string, sourceId: string): string {
  const digest = crypto.createHash('sha256').update(`travline-action:${orgId}:${source}:${sourceId}`).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function isDuplicateKeyError(err: any): boolean {
  return Boolean(err && (err.code === '23505' || /duplicate key/i.test(String(err.message || ''))));
}

export async function executeValidatedActionRecord(params: {
  orgId: string;
  userId: string;
  actionType: AiActionType;
  validatedData: any;
  source?: 'ai_proposal' | 'ai_workflow';
  sourceId?: string;
  recoverExisting?: boolean;
}): Promise<Record<string, any>> {
  const { orgId, userId, actionType, validatedData: b, source = 'ai_proposal', sourceId = '', recoverExisting = false } = params;
  const auditUserId = userId || '00000000-0000-0000-0000-000000000000';
  const sourceMeta = source === 'ai_workflow' ? { source, workflowId: sourceId } : { source, proposalId: sourceId };
  const recordId = sourceId ? deterministicActionRecordId(orgId, source, sourceId) : undefined;

  if (actionType === 'create_inquiry') {
    if (recoverExisting && recordId) {
      const { data: existingInq } = await supabaseAdmin
        .from('inquiries')
        .select('id, contact_name, stage')
        .eq('id', recordId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (existingInq) {
        return { entityType: 'inquiry', entityId: existingInq.id, route: '/inquiries', record: existingInq };
      }
    }

    const { data: inq, error: inqErr } = await supabaseAdmin
      .from('inquiries')
      .insert({
        ...(recordId ? { id: recordId } : {}),
        org_id: orgId,
        contact_name: b.contactName,
        phone: b.phone || null,
        email: b.email || null,
        destination: b.destination || null,
        travel_start: b.travelStart || null,
        travel_end: b.travelEnd || null,
        travelers: b.travelers,
        budget: b.budget ?? null,
        currency: b.currency || 'BAM',
        trip_type: b.tripType,
        source: 'other',
        notes: b.notes || null,
        assigned_to: userId || null,
      })
      .select('id, contact_name, stage')
      .single();
    if (inqErr || !inq) {
      if (recordId && isDuplicateKeyError(inqErr)) {
        const { data: recoveredInq, error: recErr } = await supabaseAdmin
          .from('inquiries')
          .select('id, contact_name, stage')
          .eq('id', recordId)
          .eq('org_id', orgId)
          .single();
        if (!recErr && recoveredInq) {
          return { entityType: 'inquiry', entityId: recoveredInq.id, route: '/inquiries', record: recoveredInq };
        }
      }
      throw new Error(inqErr?.message || 'Inquiry insert failed');
    }
    await logAuditEntry({
      org_id: orgId,
      user_id: auditUserId,
      action: 'CREATE',
      entity: 'inquiry' as any,
      entity_id: inq.id,
      entity_name: inq.contact_name,
      metadata: sourceMeta,
    });
    return { entityType: 'inquiry', entityId: inq.id, route: '/inquiries', record: inq };
  }

  if (actionType === 'create_customer_draft') {
    if (recoverExisting && recordId) {
      const { data: existingCust } = await supabaseAdmin
        .from('customers')
        .select('id, full_name')
        .eq('id', recordId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (existingCust) {
        return { entityType: 'customer', entityId: existingCust.id, route: `/customers/${existingCust.id}`, record: existingCust };
      }
    }

    const { data: cust, error: custErr } = await supabaseAdmin
      .from('customers')
      .insert({
        ...(recordId ? { id: recordId } : {}),
        org_id: orgId,
        full_name: b.fullName,
        phone: b.phone || null,
        email: b.email || null,
        notes: b.notes || null,
      })
      .select('id, full_name')
      .single();
    if (custErr || !cust) {
      if (recordId && isDuplicateKeyError(custErr)) {
        const { data: recoveredCust, error: recErr } = await supabaseAdmin
          .from('customers')
          .select('id, full_name')
          .eq('id', recordId)
          .eq('org_id', orgId)
          .single();
        if (!recErr && recoveredCust) {
          return { entityType: 'customer', entityId: recoveredCust.id, route: `/customers/${recoveredCust.id}`, record: recoveredCust };
        }
      }
      throw new Error(custErr?.message || 'Customer insert failed');
    }
    await logAuditEntry({
      org_id: orgId,
      user_id: auditUserId,
      action: 'CREATE',
      entity: 'customer',
      entity_id: cust.id,
      entity_name: cust.full_name,
      metadata: sourceMeta,
    });
    return { entityType: 'customer', entityId: cust.id, route: `/customers/${cust.id}`, record: cust };
  }

  if (actionType === 'create_package_draft') {
    if (recoverExisting && recordId) {
      const { data: existingPkg } = await supabaseAdmin
        .from('packages')
        .select('id, name, destination')
        .eq('id', recordId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (existingPkg) {
        return { entityType: 'package', entityId: existingPkg.id, route: `/packages/${existingPkg.id}`, record: existingPkg };
      }
    }

    const { data: pkg, error: pkgErr } = await supabaseAdmin
      .from('packages')
      .insert({
        ...(recordId ? { id: recordId } : {}),
        org_id: orgId,
        name: b.name,
        destination: b.destination,
        duration_days: b.durationDays,
        base_price: b.basePrice,
        currency: b.currency,
        max_participants: b.maxParticipants ?? null,
        start_date: b.startDate ?? null,
        end_date: b.endDate ?? null,
        transport_type: b.transportType ?? null,
        trip_type: b.tripType ?? 'other',
        description: b.description || null,
        is_active: true,
      })
      .select('id, name, destination')
      .single();
    if (pkgErr || !pkg) {
      if (recordId && isDuplicateKeyError(pkgErr)) {
        const { data: recoveredPkg, error: recErr } = await supabaseAdmin
          .from('packages')
          .select('id, name, destination')
          .eq('id', recordId)
          .eq('org_id', orgId)
          .single();
        if (!recErr && recoveredPkg) {
          return { entityType: 'package', entityId: recoveredPkg.id, route: `/packages/${recoveredPkg.id}`, record: recoveredPkg };
        }
      }
      throw new Error(pkgErr?.message || 'Package insert failed');
    }
    await logAuditEntry({
      org_id: orgId,
      user_id: auditUserId,
      action: 'CREATE',
      entity: 'package',
      entity_id: pkg.id,
      entity_name: pkg.name,
      metadata: sourceMeta,
    });
    return { entityType: 'package', entityId: pkg.id, route: `/packages/${pkg.id}`, record: pkg };
  }

  if (actionType === 'create_departure_draft') {
    if (recoverExisting && recordId) {
      const { data: existingDep } = await supabaseAdmin
        .from('departures')
        .select('id, depart_at, capacity, status')
        .eq('id', recordId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (existingDep) {
        return { entityType: 'departure', entityId: existingDep.id, route: `/departures/${existingDep.id}`, record: existingDep };
      }
    }

    const { data: pkgOwner, error: pkgLookupErr } = await supabaseAdmin
      .from('packages')
      .select('id, name, currency, transport_type')
      .eq('id', b.packageId)
      .eq('org_id', orgId)
      .single();
    if (pkgLookupErr || !pkgOwner) throw new Error('Referenced package not found in organization');

    const departAtIso = b.departAt.length === 10 ? `${b.departAt}T08:00:00Z` : b.departAt;
    const returnAtIso = b.returnAt.length === 10 ? `${b.returnAt}T20:00:00Z` : b.returnAt;
    const effectiveTransport = b.transportType && b.transportType !== 'none' ? b.transportType : (pkgOwner.transport_type || 'none');

    const { data: dep, error: depErr } = await supabaseAdmin
      .from('departures')
      .insert({
        ...(recordId ? { id: recordId } : {}),
        org_id: orgId,
        package_id: pkgOwner.id,
        depart_at: departAtIso,
        return_at: returnAtIso,
        capacity: b.capacity,
        booked: 0,
        status: 'active',
        transport_type: effectiveTransport,
      })
      .select('id, depart_at, capacity, status')
      .single();
    if (depErr || !dep) {
      if (recordId && isDuplicateKeyError(depErr)) {
        const { data: recoveredDep, error: recErr } = await supabaseAdmin
          .from('departures')
          .select('id, depart_at, capacity, status')
          .eq('id', recordId)
          .eq('org_id', orgId)
          .single();
        if (!recErr && recoveredDep) {
          return { entityType: 'departure', entityId: recoveredDep.id, route: `/departures/${recoveredDep.id}`, record: recoveredDep };
        }
      }
      throw new Error(depErr?.message || 'Departure insert failed');
    }

    try {
      if (typeof materializeDepartureAccommodationFromPackage === 'function') {
        await materializeDepartureAccommodationFromPackage({
          orgId,
          departureId: dep.id,
          packageId: pkgOwner.id,
          departAt: departAtIso,
          returnAt: returnAtIso,
        });
      }
      if (typeof materializeDepartureCostsFromPackage === 'function') {
        await materializeDepartureCostsFromPackage({
          orgId,
          departureId: dep.id,
          packageId: pkgOwner.id,
          currency: pkgOwner.currency || 'BAM',
        });
      }
    } catch (matErr: any) {
      await supabaseAdmin.from('departures').delete().eq('id', dep.id).eq('org_id', orgId);
      throw new Error(matErr?.message || 'Failed to initialize departure accommodations or costs');
    }

    await logAuditEntry({
      org_id: orgId,
      user_id: auditUserId,
      action: 'CREATE',
      entity: 'departure',
      entity_id: dep.id,
      entity_name: pkgOwner.name,
      metadata: sourceMeta,
    });
    return { entityType: 'departure', entityId: dep.id, route: `/departures/${dep.id}`, record: dep };
  }

  // create_quotation_draft
  if (recoverExisting && recordId) {
    const { data: existingQuo } = await supabaseAdmin
      .from('quotations')
      .select('id, reference, title, status')
      .eq('id', recordId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (existingQuo) {
      return { entityType: 'quotation', entityId: existingQuo.id, route: `/quotations/${existingQuo.id}`, record: existingQuo };
    }
  }

  const netTotal = b.items.reduce((s: number, it: any) => s + it.quantity * it.netUnitPrice, 0);
  const sellTotal = b.items.reduce(
    (s: number, it: any) => s + it.quantity * it.netUnitPrice * (1 + it.markupPercent / 100),
    0,
  );
  const ref = `QT-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
  const { data: quo, error: quoErr } = await supabaseAdmin
    .from('quotations')
    .insert({
      ...(recordId ? { id: recordId } : {}),
      org_id: orgId,
      reference: ref,
      title: b.title,
      status: 'draft',
      currency: b.currency,
      net_total: Number(netTotal.toFixed(2)),
      sell_total: Number(sellTotal.toFixed(2)),
      margin_total: Number((sellTotal - netTotal).toFixed(2)),
      client_notes: b.clientNotes || null,
    })
    .select('id, reference, title, status')
    .single();
  if (quoErr || !quo) {
    if (recordId && isDuplicateKeyError(quoErr)) {
      const { data: recoveredQuo, error: recErr } = await supabaseAdmin
        .from('quotations')
        .select('id, reference, title, status')
        .eq('id', recordId)
        .eq('org_id', orgId)
        .single();
      if (!recErr && recoveredQuo) {
        return { entityType: 'quotation', entityId: recoveredQuo.id, route: `/quotations/${recoveredQuo.id}`, record: recoveredQuo };
      }
    }
    throw new Error(quoErr?.message || 'Quotation insert failed');
  }

  const itemRows = b.items.map((it: any, idx: number) => ({
    org_id: orgId,
    quotation_id: quo.id,
    day_number: 1,
    sort_order: idx,
    title: it.title,
    category: 'other',
    quantity: it.quantity,
    unit: 'fixed',
    net_unit_price: it.netUnitPrice,
    markup_percent: it.markupPercent,
    currency: b.currency,
    included: true,
  }));
  if (recoverExisting && recordId) {
    const { data: existingItems } = await supabaseAdmin
      .from('quotation_items')
      .select('id')
      .eq('quotation_id', quo.id)
      .eq('org_id', orgId)
      .limit(1);
    if (!existingItems || existingItems.length === 0) {
      const { error: itemsErr } = await supabaseAdmin.from('quotation_items').insert(itemRows);
      if (itemsErr) throw new Error(itemsErr.message);
    }
  } else {
    const { error: itemsErr } = await supabaseAdmin.from('quotation_items').insert(itemRows);
    if (itemsErr) throw new Error(itemsErr.message);
  }

  await logAuditEntry({
    org_id: orgId,
    user_id: auditUserId,
    action: 'CREATE',
    entity: 'quotation' as any,
    entity_id: quo.id,
    entity_name: quo.reference,
    metadata: { ...sourceMeta, itemCount: itemRows.length },
  });
  return { entityType: 'quotation', entityId: quo.id, route: `/quotations/${quo.id}`, record: quo };
}

export const PROPOSAL_EXECUTION_LEASE_MS = 60_000;

function hasDurableExecutionResult(proposal: any): boolean {
  return Boolean(
    proposal?.execution_result &&
      typeof proposal.execution_result === 'object' &&
      !Array.isArray(proposal.execution_result) &&
      Object.keys(proposal.execution_result).length > 0,
  );
}

function isProposalExecutionStale(proposal: any, nowMs: number = Date.now()): boolean {
  const startedAtRaw = proposal?.execution_started_at || proposal?.executed_at || proposal?.updated_at;
  if (!startedAtRaw) return true;
  const startedMs = new Date(startedAtRaw).getTime();
  if (!Number.isFinite(startedMs)) return true;
  return nowMs - startedMs >= PROPOSAL_EXECUTION_LEASE_MS;
}

router.post(
  '/ai/proposals/:id/confirm',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = confirmSchema.safeParse(req.body);
    if (!parsed.success) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid confirmation payload', parsed.error.issues);

    const orgId = req.orgId!;
    const { idempotencyKey, editedPayload } = parsed.data;

    const { data: proposal, error: fetchErr } = await supabaseAdmin
      .from('ai_action_proposals')
      .select('*')
      .eq('id', req.params.id)
      .eq('org_id', orgId)
      .single();

    if (fetchErr || !proposal) return apiError(res, 404, 'NOT_FOUND', 'Proposal not found');
    if (!hasAccess(requiredRoleForAction(proposal.action_type), req.user?.role)) {
      return apiError(res, 403, 'INSUFFICIENT_PERMISSIONS', `Executing ${proposal.action_type} requires higher role privileges`);
    }
    if (proposal.status === 'rejected') return apiError(res, 409, 'PROPOSAL_REJECTED', 'Rejected proposal cannot be executed');

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (proposal.status === 'executed') {
      if (hasDurableExecutionResult(proposal)) {
        return res.json({
          executed: true,
          idempotentReplay: true,
          status: 'executed',
          proposal,
          result: proposal.execution_result,
        });
      }
      // Guard against legacy/interrupted rows marked executed without a persisted execution_result
      if (!isProposalExecutionStale(proposal, nowMs)) {
        return apiError(
          res,
          409,
          'PROPOSAL_EXECUTION_IN_PROGRESS',
          'This AI proposal is currently being executed. Please wait a moment and check its status.',
          { status: 'executing', retryAfterMs: 1500, proposalId: proposal.id },
        );
      }
    }

    if (proposal.status === 'executing' && !isProposalExecutionStale(proposal, nowMs)) {
      return apiError(
        res,
        409,
        'PROPOSAL_EXECUTION_IN_PROGRESS',
        'This AI proposal is currently being executed. Please wait a moment and check its status.',
        { status: 'executing', retryAfterMs: 1500, proposalId: proposal.id },
      );
    }

    const isStaleRecovery =
      (proposal.status === 'executing' || (proposal.status === 'executed' && !hasDurableExecutionResult(proposal))) &&
      isProposalExecutionStale(proposal, nowMs);

    if (!isStaleRecovery && proposal.expires_at && new Date(proposal.expires_at).getTime() < nowMs) {
      return apiError(res, 410, 'PROPOSAL_EXPIRED', 'This AI proposal has expired. Please generate a fresh draft.');
    }

    const mergedRaw = { ...(proposal.proposed_payload || {}), ...(proposal.edited_payload || {}), ...(editedPayload || {}) };
    const { payload: normalizedPayload } = normalizeActionPayload(proposal.action_type, mergedRaw, { suggestName: false });
    const validated = validateExecutionPayload(proposal.action_type, normalizedPayload);
    if (!validated.success) {
      const evaluation = evaluateProposalDraft(proposal.action_type, normalizedPayload);
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        'Please complete all required fields before confirming execution.',
        { issues: validated.error.issues, missingFields: evaluation.missingFields, fieldErrors: evaluation.fieldErrors },
      );
    }

    // Concurrency guard: atomically transition draft/failed (or stale executing lease) -> 'executing'
    // BEFORE creating business records, fenced by a unique execution_token.
    const executionToken = crypto.randomUUID();
    let claimQuery = supabaseAdmin
      .from('ai_action_proposals')
      .update({
        status: 'executing',
        edited_payload: editedPayload ? normalizedPayload : proposal.edited_payload || null,
        idempotency_key: idempotencyKey,
        payload_hash: computePayloadHash(validated.data),
        executed_by: req.user?.id || null,
        execution_started_at: nowIso,
        execution_error: null,
        execution_token: executionToken,
        updated_at: nowIso,
      })
      .eq('id', proposal.id)
      .eq('org_id', orgId)
      .eq('status', proposal.status);

    if (isStaleRecovery && proposal.updated_at) {
      claimQuery = claimQuery.eq('updated_at', proposal.updated_at);
    }

    const { data: claimed, error: claimErr } = await claimQuery.select('*').maybeSingle();

    if (claimErr) return handleSupabaseError(res, claimErr, 'Failed to claim proposal for execution');
    if (!claimed) {
      const { data: latest } = await supabaseAdmin
        .from('ai_action_proposals')
        .select('*')
        .eq('id', proposal.id)
        .eq('org_id', orgId)
        .single();
      if (latest?.status === 'executed' && hasDurableExecutionResult(latest)) {
        return res.json({
          executed: true,
          idempotentReplay: true,
          status: 'executed',
          proposal: latest,
          result: latest.execution_result,
        });
      }
      if (latest?.status === 'executing' || (latest?.status === 'executed' && !hasDurableExecutionResult(latest))) {
        return apiError(
          res,
          409,
          'PROPOSAL_EXECUTION_IN_PROGRESS',
          'This AI proposal is currently being executed. Please wait a moment and check its status.',
          { status: 'executing', retryAfterMs: 1500, proposalId: proposal.id },
        );
      }
      return apiError(res, 409, 'PROPOSAL_CONFLICT', 'Proposal state changed concurrently');
    }

    let executionResult: Record<string, any> = {};

    try {
      executionResult = await executeValidatedActionRecord({
        orgId,
        userId: req.user?.id || '00000000-0000-0000-0000-000000000000',
        actionType: proposal.action_type,
        validatedData: validated.data,
        source: 'ai_proposal',
        sourceId: proposal.id,
        recoverExisting: isStaleRecovery,
      });
    } catch (execErr: any) {
      const failureMsg = execErr?.message || 'Failed to execute proposal';
      await supabaseAdmin
        .from('ai_action_proposals')
        .update({
          status: 'draft',
          idempotency_key: null,
          executed_at: null,
          executed_by: null,
          execution_started_at: null,
          execution_token: null,
          execution_error: failureMsg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', proposal.id)
        .eq('org_id', orgId)
        .eq('status', 'executing')
        .eq('execution_token', executionToken);
      return apiError(res, 500, 'PROPOSAL_EXECUTION_FAILED', failureMsg);
    }

    const finalizedAt = new Date().toISOString();
    let { data: finalized, error: finalizeErr } = await supabaseAdmin
      .from('ai_action_proposals')
      .update({
        status: 'executed',
        execution_result: executionResult,
        executed_at: finalizedAt,
        execution_error: null,
        updated_at: finalizedAt,
      })
      .eq('id', proposal.id)
      .eq('org_id', orgId)
      .eq('status', 'executing')
      .eq('execution_token', executionToken)
      .select('*')
      .maybeSingle();

    if (finalizeErr || !finalized) {
      // Check whether another recovery worker already took over / finalized before retrying
      const { data: currentBeforeRetry } = await supabaseAdmin
        .from('ai_action_proposals')
        .select('*')
        .eq('id', proposal.id)
        .eq('org_id', orgId)
        .maybeSingle();

      if (currentBeforeRetry?.status === 'executed' && hasDurableExecutionResult(currentBeforeRetry)) {
        return res.json({
          executed: true,
          idempotentReplay: true,
          status: 'executed',
          proposal: currentBeforeRetry,
          result: currentBeforeRetry.execution_result,
        });
      }

      if (currentBeforeRetry && currentBeforeRetry.execution_token && currentBeforeRetry.execution_token !== executionToken) {
        return apiError(res, 409, 'PROPOSAL_CONFLICT', 'Proposal execution was superseded by a newer recovery attempt');
      }

      // Single retry for transient persistence failure while we still hold execution_token
      const retry = await supabaseAdmin
        .from('ai_action_proposals')
        .update({
          status: 'executed',
          execution_result: executionResult,
          executed_at: finalizedAt,
          execution_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', proposal.id)
        .eq('org_id', orgId)
        .eq('status', 'executing')
        .eq('execution_token', executionToken)
        .select('*')
        .maybeSingle();
      finalized = retry.data;
      finalizeErr = retry.error;
    }

    if (finalizeErr || !finalized) {
      const { data: latestAfterFinalize } = await supabaseAdmin
        .from('ai_action_proposals')
        .select('*')
        .eq('id', proposal.id)
        .eq('org_id', orgId)
        .maybeSingle();
      if (latestAfterFinalize?.status === 'executed' && hasDurableExecutionResult(latestAfterFinalize)) {
        return res.json({
          executed: true,
          idempotentReplay: true,
          status: 'executed',
          proposal: latestAfterFinalize,
          result: latestAfterFinalize.execution_result,
        });
      }
      if (latestAfterFinalize && latestAfterFinalize.execution_token && latestAfterFinalize.execution_token !== executionToken) {
        return apiError(res, 409, 'PROPOSAL_CONFLICT', 'Proposal execution was superseded by a newer recovery attempt');
      }
      await logAuditEntry({
        org_id: orgId,
        user_id: req.user?.id || '00000000-0000-0000-0000-000000000000',
        action: 'UPDATE',
        entity: 'ai_action_proposal',
        entity_id: proposal.id,
        metadata: { executionResult, recoveredStaleExecution: isStaleRecovery, finalizeError: finalizeErr?.message || 'finalization returned no row' },
      });
      return apiError(
        res,
        500,
        'PROPOSAL_FINALIZATION_FAILED',
        'Business record was created, but finalizing the proposal state failed. Retry will recover idempotently without duplicate records.',
        { executionResult },
      );
    }

    await logAuditEntry({
      org_id: orgId,
      user_id: req.user?.id || '00000000-0000-0000-0000-000000000000',
      action: 'UPDATE',
      entity: 'ai_action_proposal',
      entity_id: proposal.id,
      metadata: { executionResult, recoveredStaleExecution: isStaleRecovery },
    });

    return res.json({
      executed: true,
      idempotentReplay: false,
      status: 'executed',
      proposal: finalized,
      result: executionResult,
    });
  },
);

router.post(
  '/ai/proposals/:id/reject',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  auditLog('UPDATE', 'ai_action_proposal', (req) => req.params.id),
  async (req: Request, res: Response) => {
    const { data, error } = await supabaseAdmin
      .from('ai_action_proposals')
      .update({ status: 'rejected', updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .eq('org_id', req.orgId!)
      .eq('status', 'draft')
      .select('*')
      .single();

    if (error || !data) return apiError(res, 404, 'NOT_FOUND', 'Draft proposal not found');
    return res.json(data);
  },
);

export default router;
