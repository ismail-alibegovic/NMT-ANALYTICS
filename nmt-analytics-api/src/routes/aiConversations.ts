import { Router, Request, Response } from 'express';
import { authenticateToken } from '../middleware/authenticateToken';
import { requireOrgContext } from '../middleware/requireOrgContext';
import { requireMinimumRole } from '../middleware/requireRole';
import { requireAiEntitlement } from '../middleware/requireAiEntitlement';
import { logAuditEntry } from '../middleware/auditLogger';
import { supabaseAdmin, handleSupabaseError } from '../lib/supabase';
import { apiError } from '../lib/errors';

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingTableError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === '42P01' || msg.includes('ai_conversations') || msg.includes('schema cache');
}

router.get(
  '/ai/conversations',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');

    const { data, error } = await supabaseAdmin
      .from('ai_conversations')
      .select('id, title, module, route, entity_type, entity_id, created_at, updated_at, expires_at')
      .eq('org_id', req.orgId!)
      .eq('user_id', userId)
      .gt('expires_at', new Date().toISOString())
      .order('updated_at', { ascending: false })
      .limit(40);

    if (error) {
      if (isMissingTableError(error)) {
        return res.json({ conversations: [], persistenceAvailable: false });
      }
      return handleSupabaseError(res, error, 'Failed to list AI conversations');
    }

    return res.json({ conversations: data || [], persistenceAvailable: true });
  },
);

router.get(
  '/ai/conversations/:id',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    const id = req.params.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');
    if (!UUID_RE.test(id)) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid conversation ID');

    const { data: conv, error: convErr } = await supabaseAdmin
      .from('ai_conversations')
      .select('id, title, module, route, entity_type, entity_id, created_at, updated_at, expires_at')
      .eq('id', id)
      .eq('org_id', req.orgId!)
      .eq('user_id', userId)
      .maybeSingle();

    if (convErr) {
      if (isMissingTableError(convErr)) return apiError(res, 404, 'NOT_FOUND', 'Conversation not found');
      return handleSupabaseError(res, convErr, 'Failed to load AI conversation');
    }
    if (!conv) return apiError(res, 404, 'NOT_FOUND', 'Conversation not found');

    const { data: messages, error: msgErr } = await supabaseAdmin
      .from('ai_messages')
      .select('id, role, content, structured_cards, entity_refs, proposal_id, workflow_id, document_job_id, diagnostics, created_at')
      .eq('conversation_id', id)
      .eq('org_id', req.orgId!)
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .limit(100);

    if (msgErr) return handleSupabaseError(res, msgErr, 'Failed to load AI messages');

    const proposalIds = Array.from(
      new Set((messages || []).map((m: any) => m.proposal_id).filter((pid: any) => typeof pid === 'string' && UUID_RE.test(pid))),
    );
    let proposalsById: Record<string, any> = {};
    if (proposalIds.length > 0) {
      const { data: propRows } = await supabaseAdmin
        .from('ai_action_proposals')
        .select('*')
        .eq('org_id', req.orgId!)
        .in('id', proposalIds);
      for (const p of propRows || []) {
        proposalsById[(p as any).id] = p;
      }
    }

    const workflowIds = Array.from(
      new Set((messages || []).map((m: any) => m.workflow_id).filter((wid: any) => typeof wid === 'string' && UUID_RE.test(wid))),
    );
    const hydratedWorkflows: any[] = [];
    if (workflowIds.length > 0) {
      const { data: wfRows } = await supabaseAdmin
        .from('ai_workflows')
        .select('*')
        .eq('org_id', req.orgId!)
        .eq('created_by', userId)
        .in('id', workflowIds);
      const wfIdsFound = (wfRows || []).map((w: any) => w.id);
      let stepsByWf: Record<string, any[]> = {};
      if (wfIdsFound.length > 0) {
        const { data: stepRows } = await supabaseAdmin
          .from('ai_workflow_steps')
          .select('*')
          .eq('org_id', req.orgId!)
          .in('workflow_id', wfIdsFound)
          .order('step_order', { ascending: true });
        for (const st of stepRows || []) {
          const wId = (st as any).workflow_id;
          stepsByWf[wId] = stepsByWf[wId] || [];
          stepsByWf[wId].push(st);
        }
      }
      for (const w of wfRows || []) {
        const wSteps = stepsByWf[(w as any).id] || [];
        hydratedWorkflows.push({
          ...w,
          steps: wSteps,
          requiresApproval: wSteps.some((s: any) => Boolean(s.requires_approval)),
        });
      }
    }

    const docJobIds = Array.from(
      new Set((messages || []).map((m: any) => m.document_job_id).filter((did: any) => typeof did === 'string' && UUID_RE.test(did))),
    );
    let hydratedDocJobs: any[] = [];
    if (docJobIds.length > 0) {
      const { data: docRows } = await supabaseAdmin
        .from('ai_document_jobs')
        .select('*')
        .eq('org_id', req.orgId!)
        .in('id', docJobIds);
      hydratedDocJobs = docRows || [];
    }

    return res.json({
      conversation: conv,
      messages: messages || [],
      proposals: Object.values(proposalsById),
      workflows: hydratedWorkflows,
      documentJobs: hydratedDocJobs,
    });
  },
);

router.delete(
  '/ai/conversations/:id',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    const id = req.params.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');
    if (!UUID_RE.test(id)) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid conversation ID');

    const { data: existing, error: lookupErr } = await supabaseAdmin
      .from('ai_conversations')
      .select('id, title')
      .eq('id', id)
      .eq('org_id', req.orgId!)
      .eq('user_id', userId)
      .maybeSingle();

    if (lookupErr) {
      if (isMissingTableError(lookupErr)) return apiError(res, 404, 'NOT_FOUND', 'Conversation not found');
      return handleSupabaseError(res, lookupErr, 'Failed to verify conversation ownership');
    }
    if (!existing) return apiError(res, 404, 'NOT_FOUND', 'Conversation not found');

    const { error: delErr } = await supabaseAdmin
      .from('ai_conversations')
      .delete()
      .eq('id', id)
      .eq('org_id', req.orgId!)
      .eq('user_id', userId);

    if (delErr) return handleSupabaseError(res, delErr, 'Failed to delete conversation');

    await logAuditEntry({
      org_id: req.orgId!,
      user_id: userId,
      action: 'DELETE',
      entity: 'ai_conversation',
      entity_id: id,
      entity_name: existing.title,
    });

    return res.json({ deleted: true, id });
  },
);

export default router;
