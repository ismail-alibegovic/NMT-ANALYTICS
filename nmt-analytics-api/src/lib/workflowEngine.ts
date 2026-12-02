import crypto from 'crypto';
import { supabaseAdmin } from './supabase';
import { logAuditEntry } from '../middleware/auditLogger';
import { hasAccess } from '../types/roles';
import {
  WORKFLOW_TEMPLATES,
  type PlannedWorkflowStep,
  type WorkflowContext,
  type WorkflowLocale,
  type WorkflowStepType,
  type WorkflowTemplateKey,
  executeTemplateStep,
  isWorkflowTemplateKey,
  planWorkflowTemplate,
  requiredRoleForOperation,
} from './workflowTemplates';

export class WorkflowError extends Error {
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

export type AiWorkflowStatus =
  | 'draft'
  | 'awaiting_information'
  | 'ready_for_review'
  | 'awaiting_approval'
  | 'running'
  | 'blocked'
  | 'partially_completed'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface HydratedWorkflow {
  id: string;
  org_id: string;
  created_by: string;
  conversation_id: string | null;
  template_key: WorkflowTemplateKey;
  template_version: number;
  title: string;
  status: AiWorkflowStatus;
  entity_type: string | null;
  entity_id: string | null;
  signal_key: string | null;
  inputs_json: Record<string, any>;
  plan_json: Record<string, any>;
  missing_fields: string[];
  proposal_version: number;
  approval_hash: string;
  version: number;
  idempotency_key: string | null;
  result_summary: Record<string, any> | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  steps: any[];
  approvals: any[];
  approvedForCurrentVersion: boolean;
  requiresApproval: boolean;
  templateMeta: (typeof WORKFLOW_TEMPLATES)[WorkflowTemplateKey];
}

function stableSortValue(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(stableSortValue);
  if (val && typeof val === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      sorted[k] = stableSortValue((val as Record<string, unknown>)[k]);
    }
    return sorted;
  }
  return val;
}

export function computeWorkflowApprovalHash(
  templateKey: string,
  proposalVersion: number,
  inputsJson: Record<string, any>,
  steps: Array<{ stepKey?: string; step_key?: string; operationKey?: string; operation_key?: string; requiresApproval?: boolean; requires_approval?: boolean; inputPayload?: any; input_payload?: any }>,
): string {
  const canonical = stableSortValue({
    templateKey,
    proposalVersion,
    inputsJson,
    steps: steps.map((s) => ({
      stepKey: s.stepKey ?? s.step_key,
      operationKey: s.operationKey ?? s.operation_key,
      requiresApproval: Boolean(s.requiresApproval ?? s.requires_approval),
      inputPayload: s.inputPayload ?? s.input_payload ?? {},
    })),
  });
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function resolvePlannedStatus(missingFields: string[], steps: PlannedWorkflowStep[]): AiWorkflowStatus {
  if (missingFields.length > 0) return 'awaiting_information';
  if (steps.some((s) => s.requiresApproval)) return 'awaiting_approval';
  return 'ready_for_review';
}

async function hydrateWorkflowRow(workflow: any): Promise<HydratedWorkflow> {
  const [stepsRes, approvalsRes] = await Promise.all([
    supabaseAdmin
      .from('ai_workflow_steps')
      .select('*')
      .eq('workflow_id', workflow.id)
      .eq('org_id', workflow.org_id)
      .order('step_order', { ascending: true }),
    supabaseAdmin
      .from('ai_workflow_approvals')
      .select('*')
      .eq('workflow_id', workflow.id)
      .eq('org_id', workflow.org_id)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  const steps = (stepsRes.data || []) as any[];
  const approvals = (approvalsRes.data || []) as any[];
  const latestApproval = approvals[0] || null;
  const requiresApproval = steps.some((s) => Boolean(s.requires_approval));
  const approvedForCurrentVersion = Boolean(
    !requiresApproval ||
      (latestApproval &&
        latestApproval.decision === 'approved' &&
        Number(latestApproval.proposal_version) === Number(workflow.proposal_version) &&
        String(latestApproval.approval_hash) === String(workflow.approval_hash)),
  );

  const templateKey = workflow.template_key as WorkflowTemplateKey;

  return {
    ...workflow,
    missing_fields: Array.isArray(workflow.missing_fields) ? workflow.missing_fields : [],
    steps,
    approvals,
    approvedForCurrentVersion,
    requiresApproval,
    templateMeta: WORKFLOW_TEMPLATES[templateKey],
  };
}

export async function createWorkflow(
  ctx: WorkflowContext,
  input: {
    templateKey: string;
    inputs?: Record<string, any>;
    conversationId?: string | null;
    entityType?: string | null;
    entityId?: string | null;
    signalKey?: string | null;
    idempotencyKey?: string | null;
  },
): Promise<{ workflow: HydratedWorkflow; idempotentReplay: boolean }> {
  if (!isWorkflowTemplateKey(input.templateKey)) {
    throw new WorkflowError(400, 'INVALID_WORKFLOW_TEMPLATE', `Unsupported workflow template "${input.templateKey}"`);
  }

  const descriptor = WORKFLOW_TEMPLATES[input.templateKey];
  if (!hasAccess(descriptor.minRole, ctx.userRole)) {
    throw new WorkflowError(
      403,
      'INSUFFICIENT_PERMISSIONS',
      `Template "${input.templateKey}" requires role "${descriptor.minRole}" or higher`,
    );
  }

  const idemKey = input.idempotencyKey?.trim() || null;
  if (idemKey) {
    const { data: existing } = await supabaseAdmin
      .from('ai_workflows')
      .select('*')
      .eq('org_id', ctx.orgId)
      .eq('created_by', ctx.userId)
      .eq('idempotency_key', idemKey)
      .maybeSingle();
    if (existing) {
      return { workflow: await hydrateWorkflowRow(existing), idempotentReplay: true };
    }
  }

  const mergedInputs: Record<string, any> = {
    ...(input.inputs || {}),
    ...(input.entityType ? { entityType: input.entityType } : {}),
    ...(input.entityId ? { entityId: input.entityId } : {}),
  };

  let planned;
  try {
    planned = await planWorkflowTemplate(input.templateKey, ctx, mergedInputs);
  } catch (planErr: any) {
    if (planErr?.message === 'INQUIRY_NOT_FOUND' || planErr?.message === 'DEPARTURE_NOT_FOUND') {
      throw new WorkflowError(404, 'NOT_FOUND', 'Target record not found in organization');
    }
    throw new WorkflowError(400, 'WORKFLOW_PLAN_FAILED', planErr?.message || 'Failed to plan workflow');
  }

  const proposalVersion = 1;
  const approvalHash = computeWorkflowApprovalHash(
    planned.templateKey,
    proposalVersion,
    planned.normalizedInputs,
    planned.steps,
  );
  const initialStatus = resolvePlannedStatus(planned.missingFields, planned.steps);
  const nowIso = new Date().toISOString();

  const { data: created, error: createErr } = await supabaseAdmin
    .from('ai_workflows')
    .insert({
      org_id: ctx.orgId,
      created_by: ctx.userId,
      conversation_id: input.conversationId || null,
      template_key: planned.templateKey,
      template_version: planned.templateVersion,
      title: planned.title,
      status: initialStatus,
      entity_type: planned.entityType || input.entityType || null,
      entity_id: planned.entityId || input.entityId || null,
      signal_key: input.signalKey || null,
      inputs_json: planned.normalizedInputs,
      plan_json: planned.planSummary,
      missing_fields: planned.missingFields,
      proposal_version: proposalVersion,
      approval_hash: approvalHash,
      version: 1,
      idempotency_key: idemKey,
      updated_at: nowIso,
    })
    .select('*')
    .single();

  if (createErr || !created) {
    if (idemKey && createErr?.code === '23505') {
      const { data: raceRow } = await supabaseAdmin
        .from('ai_workflows')
        .select('*')
        .eq('org_id', ctx.orgId)
        .eq('created_by', ctx.userId)
        .eq('idempotency_key', idemKey)
        .maybeSingle();
      if (raceRow) return { workflow: await hydrateWorkflowRow(raceRow), idempotentReplay: true };
    }
    throw new WorkflowError(500, 'WORKFLOW_CREATE_FAILED', createErr?.message || 'Failed to create workflow');
  }

  const stepRows = planned.steps.map((s) => ({
    workflow_id: created.id,
    org_id: ctx.orgId,
    step_key: s.stepKey,
    step_order: s.stepOrder,
    title: s.title,
    step_type: s.stepType,
    operation_key: s.operationKey,
    depends_on: s.dependsOn,
    requires_approval: s.requiresApproval,
    status: s.initialStatus,
    input_payload: s.inputPayload,
    output_payload: s.previewSummary || null,
    updated_at: nowIso,
  }));

  if (stepRows.length > 0) {
    const { error: stepsErr } = await supabaseAdmin.from('ai_workflow_steps').insert(stepRows);
    if (stepsErr) {
      throw new WorkflowError(500, 'WORKFLOW_STEPS_CREATE_FAILED', stepsErr.message);
    }
  }

  await logAuditEntry({
    org_id: ctx.orgId,
    user_id: ctx.userId,
    action: 'CREATE',
    entity: 'ai_workflow',
    entity_id: created.id,
    entity_name: created.title,
    metadata: {
      templateKey: created.template_key,
      status: created.status,
      signalKey: created.signal_key,
    },
  });

  return { workflow: await hydrateWorkflowRow(created), idempotentReplay: false };
}

export async function listWorkflows(
  ctx: { orgId: string; userId: string },
  options?: { status?: string; limit?: number },
): Promise<HydratedWorkflow[]> {
  let query = supabaseAdmin
    .from('ai_workflows')
    .select('*')
    .eq('org_id', ctx.orgId)
    .eq('created_by', ctx.userId)
    .gt('expires_at', new Date().toISOString())
    .order('updated_at', { ascending: false })
    .limit(Math.min(50, Math.max(1, options?.limit || 20)));

  if (options?.status) {
    query = query.eq('status', options.status);
  }

  const { data, error } = await query;
  if (error) {
    const code = String(error.code || '');
    const msg = String(error.message || '').toLowerCase();
    if (code === '42P01' || msg.includes('ai_workflows') || msg.includes('schema cache')) {
      return [];
    }
    throw new WorkflowError(500, 'WORKFLOW_LIST_FAILED', error.message);
  }

  const rows = data || [];
  return Promise.all(rows.map(hydrateWorkflowRow));
}

async function getOwnedWorkflowRow(orgId: string, userId: string, workflowId: string) {
  const { data, error } = await supabaseAdmin
    .from('ai_workflows')
    .select('*')
    .eq('id', workflowId)
    .eq('org_id', orgId)
    .eq('created_by', userId)
    .maybeSingle();

  if (error || !data) {
    throw new WorkflowError(404, 'NOT_FOUND', 'Workflow not found');
  }
  return data;
}

export async function getWorkflow(ctx: { orgId: string; userId: string }, workflowId: string): Promise<HydratedWorkflow> {
  const row = await getOwnedWorkflowRow(ctx.orgId, ctx.userId, workflowId);
  return hydrateWorkflowRow(row);
}

export async function updateWorkflowInputs(
  ctx: WorkflowContext,
  workflowId: string,
  patch: { inputs: Record<string, any>; expectedVersion?: number },
): Promise<HydratedWorkflow> {
  const row = await getOwnedWorkflowRow(ctx.orgId, ctx.userId, workflowId);

  if (['completed', 'cancelled', 'running'].includes(row.status)) {
    throw new WorkflowError(409, 'WORKFLOW_IMMUTABLE', `Cannot edit a workflow in status "${row.status}"`);
  }
  if (patch.expectedVersion !== undefined && Number(patch.expectedVersion) !== Number(row.version)) {
    throw new WorkflowError(409, 'WORKFLOW_VERSION_CONFLICT', 'Workflow was modified concurrently; please reload.');
  }

  const nextRawInputs = { ...(row.inputs_json || {}), ...(patch.inputs || {}) };
  let planned;
  try {
    planned = await planWorkflowTemplate(row.template_key, { ...ctx, workflowId: row.id }, nextRawInputs);
  } catch (planErr: any) {
    throw new WorkflowError(400, 'WORKFLOW_PLAN_FAILED', planErr?.message || 'Failed to update workflow plan');
  }

  const nextProposalVersion = Number(row.proposal_version || 1) + 1;
  const nextVersion = Number(row.version || 1) + 1;
  const nextHash = computeWorkflowApprovalHash(
    planned.templateKey,
    nextProposalVersion,
    planned.normalizedInputs,
    planned.steps,
  );
  const nextStatus = resolvePlannedStatus(planned.missingFields, planned.steps);
  const nowIso = new Date().toISOString();

  // Revoke previous active approval if one existed for prior proposal version
  const { data: priorApproved } = await supabaseAdmin
    .from('ai_workflow_approvals')
    .select('id, decision, proposal_version')
    .eq('workflow_id', row.id)
    .eq('org_id', ctx.orgId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (priorApproved?.decision === 'approved') {
    await supabaseAdmin.from('ai_workflow_approvals').insert({
      workflow_id: row.id,
      org_id: ctx.orgId,
      approved_by: ctx.userId,
      proposal_version: Number(row.proposal_version),
      approval_hash: row.approval_hash,
      decision: 'revoked',
      note: 'Automatically invalidated after workflow inputs were edited.',
    });
  }

  const { data: updated, error: updErr } = await supabaseAdmin
    .from('ai_workflows')
    .update({
      title: planned.title,
      status: nextStatus,
      entity_type: planned.entityType,
      entity_id: planned.entityId,
      inputs_json: planned.normalizedInputs,
      plan_json: planned.planSummary,
      missing_fields: planned.missingFields,
      proposal_version: nextProposalVersion,
      approval_hash: nextHash,
      version: nextVersion,
      error_message: null,
      updated_at: nowIso,
    })
    .eq('id', row.id)
    .eq('org_id', ctx.orgId)
    .eq('version', row.version)
    .select('*')
    .maybeSingle();

  if (updErr || !updated) {
    throw new WorkflowError(409, 'WORKFLOW_VERSION_CONFLICT', 'Workflow update conflicted with another request');
  }

  // Sync planned steps while preserving already completed steps (preventing duplicate execution)
  const { data: existingSteps } = await supabaseAdmin
    .from('ai_workflow_steps')
    .select('*')
    .eq('workflow_id', row.id)
    .eq('org_id', ctx.orgId);

  const existingByKey = new Map<string, any>((existingSteps || []).map((s: any) => [s.step_key, s]));
  const plannedKeys = new Set(planned.steps.map((s) => s.stepKey));

  for (const old of (existingSteps || []) as any[]) {
    if (!plannedKeys.has(old.step_key) && old.status !== 'completed') {
      await supabaseAdmin.from('ai_workflow_steps').delete().eq('id', old.id).eq('org_id', ctx.orgId);
    }
  }

  for (const s of planned.steps) {
    const prev = existingByKey.get(s.stepKey);
    if (prev?.status === 'completed') {
      continue;
    }
    if (prev) {
      await supabaseAdmin
        .from('ai_workflow_steps')
        .update({
          step_order: s.stepOrder,
          title: s.title,
          step_type: s.stepType,
          operation_key: s.operationKey,
          depends_on: s.dependsOn,
          requires_approval: s.requiresApproval,
          status: s.initialStatus,
          input_payload: s.inputPayload,
          output_payload: s.previewSummary || null,
          error_message: null,
          updated_at: nowIso,
        })
        .eq('id', prev.id)
        .eq('org_id', ctx.orgId);
    } else {
      await supabaseAdmin.from('ai_workflow_steps').insert({
        workflow_id: row.id,
        org_id: ctx.orgId,
        step_key: s.stepKey,
        step_order: s.stepOrder,
        title: s.title,
        step_type: s.stepType,
        operation_key: s.operationKey,
        depends_on: s.dependsOn,
        requires_approval: s.requiresApproval,
        status: s.initialStatus,
        input_payload: s.inputPayload,
        output_payload: s.previewSummary || null,
        updated_at: nowIso,
      });
    }
  }

  await logAuditEntry({
    org_id: ctx.orgId,
    user_id: ctx.userId,
    action: 'UPDATE',
    entity: 'ai_workflow',
    entity_id: row.id,
    entity_name: updated.title,
    metadata: {
      proposalVersion: nextProposalVersion,
      approvalRevoked: priorApproved?.decision === 'approved',
    },
  });

  return hydrateWorkflowRow(updated);
}

export async function approveWorkflow(
  ctx: WorkflowContext,
  workflowId: string,
  body: { proposalVersion: number; approvalHash: string; note?: string },
): Promise<HydratedWorkflow> {
  const row = await getOwnedWorkflowRow(ctx.orgId, ctx.userId, workflowId);

  if (['completed', 'cancelled', 'running'].includes(row.status)) {
    throw new WorkflowError(409, 'WORKFLOW_STATE_INVALID', `Workflow in status "${row.status}" cannot be approved`);
  }
  const missing = Array.isArray(row.missing_fields) ? row.missing_fields : [];
  if (missing.length > 0 || row.status === 'awaiting_information') {
    throw new WorkflowError(400, 'WORKFLOW_MISSING_INFORMATION', 'Complete all required fields before approving', {
      missingFields: missing,
    });
  }
  if (
    Number(body.proposalVersion) !== Number(row.proposal_version) ||
    String(body.approvalHash) !== String(row.approval_hash)
  ) {
    throw new WorkflowError(
      409,
      'STALE_APPROVAL',
      'Workflow plan changed after preview. Refresh and review the latest proposal before approving.',
    );
  }

  const { data: steps } = await supabaseAdmin
    .from('ai_workflow_steps')
    .select('*')
    .eq('workflow_id', row.id)
    .eq('org_id', ctx.orgId)
    .order('step_order', { ascending: true });

  for (const s of (steps || []) as any[]) {
    const reqRole = requiredRoleForOperation(s.operation_key);
    if (!hasAccess(reqRole, ctx.userRole)) {
      throw new WorkflowError(
        403,
        'INSUFFICIENT_PERMISSIONS',
        `Approving step "${s.step_key}" requires role "${reqRole}" or higher`,
      );
    }
  }

  const nowIso = new Date().toISOString();
  const { error: appErr } = await supabaseAdmin.from('ai_workflow_approvals').insert({
    workflow_id: row.id,
    org_id: ctx.orgId,
    approved_by: ctx.userId,
    proposal_version: Number(row.proposal_version),
    approval_hash: row.approval_hash,
    decision: 'approved',
    note: body.note?.trim() || null,
  });
  if (appErr) throw new WorkflowError(500, 'APPROVAL_RECORD_FAILED', appErr.message);

  for (const s of (steps || []) as any[]) {
    if (s.requires_approval && s.status !== 'completed') {
      await supabaseAdmin
        .from('ai_workflow_steps')
        .update({ status: 'approved', updated_at: nowIso })
        .eq('id', s.id)
        .eq('org_id', ctx.orgId);
    }
  }

  const { data: updated, error: updErr } = await supabaseAdmin
    .from('ai_workflows')
    .update({
      status: 'ready_for_review',
      version: Number(row.version || 1) + 1,
      updated_at: nowIso,
    })
    .eq('id', row.id)
    .eq('org_id', ctx.orgId)
    .select('*')
    .single();

  if (updErr || !updated) {
    throw new WorkflowError(500, 'WORKFLOW_APPROVE_FAILED', updErr?.message || 'Failed to update workflow');
  }

  await logAuditEntry({
    org_id: ctx.orgId,
    user_id: ctx.userId,
    action: 'STATUS_CHANGE',
    entity: 'ai_workflow',
    entity_id: row.id,
    entity_name: row.title,
    metadata: { decision: 'approved', proposalVersion: row.proposal_version },
  });

  return hydrateWorkflowRow(updated);
}

export async function executeWorkflow(ctx: WorkflowContext, workflowId: string): Promise<HydratedWorkflow> {
  const row = await getOwnedWorkflowRow(ctx.orgId, ctx.userId, workflowId);

  if (row.status === 'completed') {
    return hydrateWorkflowRow(row);
  }
  if (row.status === 'cancelled') {
    throw new WorkflowError(409, 'WORKFLOW_CANCELLED', 'Cancelled workflows cannot be executed');
  }
  if (row.status === 'running') {
    throw new WorkflowError(409, 'WORKFLOW_ALREADY_RUNNING', 'Workflow execution is already in progress');
  }
  if (row.status === 'awaiting_information' || (Array.isArray(row.missing_fields) && row.missing_fields.length > 0)) {
    throw new WorkflowError(400, 'WORKFLOW_MISSING_INFORMATION', 'Complete all required fields before executing');
  }

  const { data: steps } = await supabaseAdmin
    .from('ai_workflow_steps')
    .select('*')
    .eq('workflow_id', row.id)
    .eq('org_id', ctx.orgId)
    .order('step_order', { ascending: true });

  const stepList = (steps || []) as any[];
  const pendingApprovalSteps = stepList.filter((s) => s.requires_approval && s.status !== 'completed');

  for (const s of stepList) {
    if (s.status === 'completed') continue;
    const reqRole = requiredRoleForOperation(s.operation_key);
    if (!hasAccess(reqRole, ctx.userRole)) {
      throw new WorkflowError(
        403,
        'INSUFFICIENT_PERMISSIONS',
        `Executing step "${s.step_key}" requires role "${reqRole}" or higher`,
      );
    }
  }

  if (pendingApprovalSteps.length > 0) {
    const { data: latestApproval } = await supabaseAdmin
      .from('ai_workflow_approvals')
      .select('*')
      .eq('workflow_id', row.id)
      .eq('org_id', ctx.orgId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const approvalMatches = Boolean(
      latestApproval &&
        latestApproval.decision === 'approved' &&
        Number(latestApproval.proposal_version) === Number(row.proposal_version) &&
        String(latestApproval.approval_hash) === String(row.approval_hash),
    );
    if (!approvalMatches) {
      throw new WorkflowError(
        409,
        'APPROVAL_REQUIRED',
        'Explicit human approval matching the current proposal version is required before executing workflow mutations.',
      );
    }
  }

  // Acquire optimistic execution lock
  const lockNow = new Date().toISOString();
  const { data: locked, error: lockErr } = await supabaseAdmin
    .from('ai_workflows')
    .update({
      status: 'running',
      version: Number(row.version || 1) + 1,
      error_message: null,
      updated_at: lockNow,
    })
    .eq('id', row.id)
    .eq('org_id', ctx.orgId)
    .eq('version', row.version)
    .neq('status', 'running')
    .select('*')
    .maybeSingle();

  if (lockErr || !locked) {
    throw new WorkflowError(409, 'WORKFLOW_ALREADY_RUNNING', 'Workflow execution conflicted with another request');
  }

  const priorOutputs: Record<string, any> = {};
  for (const s of stepList) {
    if (s.status === 'completed' && s.output_payload) {
      priorOutputs[s.step_key] = s.output_payload;
    }
  }

  const failedOrBlockedKeys = new Set<string>(
    stepList.filter((s) => s.status === 'failed' || s.status === 'blocked').map((s) => s.step_key),
  );
  let lastError: string | null = null;
  let completedCount = 0;
  let failedCount = 0;
  let blockedCount = 0;
  const createdEntities: Array<{ stepKey: string; entityType: string; entityId: string; route: string }> = [];

  for (const s of stepList) {
    if (s.status === 'completed') {
      completedCount++;
      if (s.output_payload?.entityId && s.output_payload?.route) {
        createdEntities.push({
          stepKey: s.step_key,
          entityType: s.output_payload.entityType,
          entityId: s.output_payload.entityId,
          route: s.output_payload.route,
        });
      }
      continue;
    }

    const deps: string[] = Array.isArray(s.depends_on) ? s.depends_on : [];
    const blockedByDep = deps.find((d) => failedOrBlockedKeys.has(d) || !priorOutputs[d]);
    if (blockedByDep) {
      failedOrBlockedKeys.add(s.step_key);
      blockedCount++;
      await supabaseAdmin
        .from('ai_workflow_steps')
        .update({
          status: 'blocked',
          error_message: `Blocked because prerequisite step "${blockedByDep}" did not complete.`,
          updated_at: new Date().toISOString(),
        })
        .eq('id', s.id)
        .eq('org_id', ctx.orgId);
      continue;
    }

    await supabaseAdmin
      .from('ai_workflow_steps')
      .update({ status: 'running', error_message: null, updated_at: new Date().toISOString() })
      .eq('id', s.id)
      .eq('org_id', ctx.orgId);

    try {
      const output = await executeTemplateStep(
        row.template_key,
        {
          step_key: s.step_key,
          step_type: s.step_type as WorkflowStepType,
          operation_key: s.operation_key,
          input_payload: s.input_payload || {},
        },
        { ...ctx, workflowId: row.id },
        priorOutputs,
      );

      priorOutputs[s.step_key] = output;
      completedCount++;
      if (output?.entityId && output?.route) {
        createdEntities.push({
          stepKey: s.step_key,
          entityType: output.entityType,
          entityId: output.entityId,
          route: output.route,
        });
      }

      await supabaseAdmin
        .from('ai_workflow_steps')
        .update({
          status: 'completed',
          output_payload: output,
          error_message: null,
          executed_by: ctx.userId,
          executed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', s.id)
        .eq('org_id', ctx.orgId);
    } catch (stepErr: any) {
      const errMsg = stepErr?.message || 'Step execution failed';
      lastError = errMsg;
      failedCount++;
      failedOrBlockedKeys.add(s.step_key);
      await supabaseAdmin
        .from('ai_workflow_steps')
        .update({
          status: 'failed',
          error_message: errMsg,
          executed_by: ctx.userId,
          executed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', s.id)
        .eq('org_id', ctx.orgId);
    }
  }

  let finalStatus: AiWorkflowStatus = 'completed';
  if (failedCount > 0 && completedCount > 0) {
    finalStatus = 'partially_completed';
  } else if (failedCount > 0) {
    finalStatus = 'failed';
  } else if (blockedCount > 0) {
    finalStatus = completedCount > 0 ? 'partially_completed' : 'blocked';
  }

  const resultSummary = {
    completedSteps: completedCount,
    failedSteps: failedCount,
    blockedSteps: blockedCount,
    totalSteps: stepList.length,
    createdEntities,
  };

  const { data: finalized } = await supabaseAdmin
    .from('ai_workflows')
    .update({
      status: finalStatus,
      result_summary: resultSummary,
      error_message: lastError,
      updated_at: new Date().toISOString(),
    })
    .eq('id', row.id)
    .eq('org_id', ctx.orgId)
    .select('*')
    .single();

  await logAuditEntry({
    org_id: ctx.orgId,
    user_id: ctx.userId,
    action: 'UPDATE',
    entity: 'ai_workflow',
    entity_id: row.id,
    entity_name: row.title,
    metadata: { finalStatus, resultSummary, errorMessage: lastError },
  });

  return hydrateWorkflowRow(finalized || locked);
}

export async function retryWorkflow(ctx: WorkflowContext, workflowId: string): Promise<HydratedWorkflow> {
  const row = await getOwnedWorkflowRow(ctx.orgId, ctx.userId, workflowId);
  if (!['failed', 'partially_completed', 'blocked'].includes(row.status)) {
    throw new WorkflowError(409, 'WORKFLOW_RETRY_INVALID', `Only failed, blocked, or partially completed workflows can retry`);
  }

  const { data: steps } = await supabaseAdmin
    .from('ai_workflow_steps')
    .select('*')
    .eq('workflow_id', row.id)
    .eq('org_id', ctx.orgId);

  const { data: latestApproval } = await supabaseAdmin
    .from('ai_workflow_approvals')
    .select('*')
    .eq('workflow_id', row.id)
    .eq('org_id', ctx.orgId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const hasValidApproval = Boolean(
    latestApproval &&
      latestApproval.decision === 'approved' &&
      Number(latestApproval.proposal_version) === Number(row.proposal_version) &&
      String(latestApproval.approval_hash) === String(row.approval_hash),
  );

  const nowIso = new Date().toISOString();
  for (const s of (steps || []) as any[]) {
    if (s.status === 'failed' || s.status === 'blocked') {
      await supabaseAdmin
        .from('ai_workflow_steps')
        .update({
          status: s.requires_approval ? (hasValidApproval ? 'approved' : 'ready') : 'ready',
          error_message: null,
          updated_at: nowIso,
        })
        .eq('id', s.id)
        .eq('org_id', ctx.orgId);
    }
  }

  await supabaseAdmin
    .from('ai_workflows')
    .update({ status: 'ready_for_review', error_message: null, updated_at: nowIso })
    .eq('id', row.id)
    .eq('org_id', ctx.orgId);

  return executeWorkflow(ctx, workflowId);
}

export async function cancelWorkflow(
  ctx: WorkflowContext,
  workflowId: string,
  note?: string,
): Promise<HydratedWorkflow> {
  const row = await getOwnedWorkflowRow(ctx.orgId, ctx.userId, workflowId);
  if (row.status === 'completed' || row.status === 'cancelled') {
    throw new WorkflowError(409, 'WORKFLOW_CANCEL_INVALID', `Workflow in status "${row.status}" cannot be cancelled`);
  }
  if (row.status === 'running') {
    throw new WorkflowError(409, 'WORKFLOW_ALREADY_RUNNING', 'Cannot cancel while execution lock is held');
  }

  const nowIso = new Date().toISOString();
  await supabaseAdmin
    .from('ai_workflow_steps')
    .update({ status: 'cancelled', updated_at: nowIso })
    .eq('workflow_id', row.id)
    .eq('org_id', ctx.orgId)
    .neq('status', 'completed');

  const { data: updated, error: updErr } = await supabaseAdmin
    .from('ai_workflows')
    .update({ status: 'cancelled', updated_at: nowIso })
    .eq('id', row.id)
    .eq('org_id', ctx.orgId)
    .select('*')
    .single();

  if (updErr || !updated) {
    throw new WorkflowError(500, 'WORKFLOW_CANCEL_FAILED', updErr?.message || 'Failed to cancel workflow');
  }

  await supabaseAdmin.from('ai_workflow_approvals').insert({
    workflow_id: row.id,
    org_id: ctx.orgId,
    approved_by: ctx.userId,
    proposal_version: Number(row.proposal_version),
    approval_hash: row.approval_hash,
    decision: 'rejected',
    note: note?.trim() || 'Cancelled by user.',
  });

  await logAuditEntry({
    org_id: ctx.orgId,
    user_id: ctx.userId,
    action: 'STATUS_CHANGE',
    entity: 'ai_workflow',
    entity_id: row.id,
    entity_name: row.title,
    metadata: { status: 'cancelled', note: note || null },
  });

  return hydrateWorkflowRow(updated);
}

export function normalizeWorkflowLocale(raw: unknown): WorkflowLocale {
  return raw === 'en' ? 'en' : 'bs';
}
