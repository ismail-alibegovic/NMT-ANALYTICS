import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/authenticateToken';
import { requireOrgContext } from '../middleware/requireOrgContext';
import { requireMinimumRole } from '../middleware/requireRole';
import { requireAiEntitlement } from '../middleware/requireAiEntitlement';
import { apiError } from '../lib/errors';
import { hasAccess } from '../types/roles';
import { WORKFLOW_TEMPLATES, WORKFLOW_TEMPLATE_KEYS } from '../lib/workflowTemplates';
import {
  WorkflowError,
  approveWorkflow,
  cancelWorkflow,
  createWorkflow,
  executeWorkflow,
  getWorkflow,
  listWorkflows,
  normalizeWorkflowLocale,
  retryWorkflow,
  updateWorkflowInputs,
} from '../lib/workflowEngine';

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createWorkflowSchema = z.object({
  templateKey: z.enum(WORKFLOW_TEMPLATE_KEYS),
  inputs: z.record(z.string(), z.any()).optional().default({}),
  conversationId: z.string().uuid().optional().nullable(),
  entityType: z.string().max(60).optional().nullable(),
  entityId: z.string().max(120).optional().nullable(),
  signalKey: z.string().max(160).optional().nullable(),
  idempotencyKey: z.string().trim().min(4).max(128).optional().nullable(),
  locale: z.enum(['en', 'bs']).optional().default('bs'),
});

const patchWorkflowSchema = z.object({
  inputs: z.record(z.string(), z.any()),
  expectedVersion: z.number().int().positive().optional(),
  locale: z.enum(['en', 'bs']).optional().default('bs'),
});

const approveWorkflowSchema = z.object({
  proposalVersion: z.number().int().positive(),
  approvalHash: z.string().trim().min(16).max(128),
  note: z.string().trim().max(500).optional(),
  locale: z.enum(['en', 'bs']).optional().default('bs'),
});

const executeWorkflowSchema = z.object({
  locale: z.enum(['en', 'bs']).optional().default('bs'),
});

const cancelWorkflowSchema = z.object({
  note: z.string().trim().max(500).optional(),
  locale: z.enum(['en', 'bs']).optional().default('bs'),
});

function handleWorkflowError(res: Response, err: unknown) {
  if (err instanceof WorkflowError) {
    return apiError(res, err.status, err.code, err.message, err.details);
  }
  const msg = err instanceof Error ? err.message : 'Workflow operation failed';
  return apiError(res, 500, 'WORKFLOW_ERROR', msg);
}

router.get(
  '/ai/workflows/templates',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  (req: Request, res: Response) => {
    const role = req.user?.role || 'agent';
    const templates = WORKFLOW_TEMPLATE_KEYS.map((key) => ({
      ...WORKFLOW_TEMPLATES[key],
      permitted: hasAccess(WORKFLOW_TEMPLATES[key].minRole, role),
    }));
    return res.json({ templates });
  },
);

router.get(
  '/ai/workflows',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');

    const status = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;

    try {
      const workflows = await listWorkflows(
        { orgId: req.orgId!, userId },
        { status, limit: Number.isFinite(limit) ? limit : 20 },
      );
      return res.json({ workflows });
    } catch (err) {
      return handleWorkflowError(res, err);
    }
  },
);

router.post(
  '/ai/workflows',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');

    const parsed = createWorkflowSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow creation request', parsed.error.issues);
    }

    try {
      const out = await createWorkflow(
        {
          orgId: req.orgId!,
          userId,
          userRole: req.user?.role || 'agent',
          locale: normalizeWorkflowLocale(parsed.data.locale),
        },
        parsed.data,
      );
      return res.status(out.idempotentReplay ? 200 : 201).json(out);
    } catch (err) {
      return handleWorkflowError(res, err);
    }
  },
);

router.get(
  '/ai/workflows/:id',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');
    if (!UUID_RE.test(req.params.id)) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow ID');

    try {
      const workflow = await getWorkflow({ orgId: req.orgId!, userId }, req.params.id);
      return res.json({ workflow });
    } catch (err) {
      return handleWorkflowError(res, err);
    }
  },
);

router.patch(
  '/ai/workflows/:id',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');
    if (!UUID_RE.test(req.params.id)) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow ID');

    const parsed = patchWorkflowSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow patch request', parsed.error.issues);
    }

    try {
      const workflow = await updateWorkflowInputs(
        {
          orgId: req.orgId!,
          userId,
          userRole: req.user?.role || 'agent',
          locale: normalizeWorkflowLocale(parsed.data.locale),
        },
        req.params.id,
        { inputs: parsed.data.inputs, expectedVersion: parsed.data.expectedVersion },
      );
      return res.json({ workflow });
    } catch (err) {
      return handleWorkflowError(res, err);
    }
  },
);

router.post(
  '/ai/workflows/:id/approve',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');
    if (!UUID_RE.test(req.params.id)) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow ID');

    const parsed = approveWorkflowSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid approval payload', parsed.error.issues);
    }

    try {
      const workflow = await approveWorkflow(
        {
          orgId: req.orgId!,
          userId,
          userRole: req.user?.role || 'agent',
          locale: normalizeWorkflowLocale(parsed.data.locale),
        },
        req.params.id,
        {
          proposalVersion: parsed.data.proposalVersion,
          approvalHash: parsed.data.approvalHash,
          note: parsed.data.note,
        },
      );
      return res.json({ workflow });
    } catch (err) {
      return handleWorkflowError(res, err);
    }
  },
);

router.post(
  '/ai/workflows/:id/execute',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');
    if (!UUID_RE.test(req.params.id)) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow ID');

    const parsed = executeWorkflowSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid execution payload', parsed.error.issues);
    }

    try {
      const workflow = await executeWorkflow(
        {
          orgId: req.orgId!,
          userId,
          userRole: req.user?.role || 'agent',
          locale: normalizeWorkflowLocale(parsed.data.locale),
        },
        req.params.id,
      );
      return res.json({ workflow });
    } catch (err) {
      return handleWorkflowError(res, err);
    }
  },
);

router.post(
  '/ai/workflows/:id/retry',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');
    if (!UUID_RE.test(req.params.id)) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow ID');

    const parsed = executeWorkflowSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid retry payload', parsed.error.issues);
    }

    try {
      const workflow = await retryWorkflow(
        {
          orgId: req.orgId!,
          userId,
          userRole: req.user?.role || 'agent',
          locale: normalizeWorkflowLocale(parsed.data.locale),
        },
        req.params.id,
      );
      return res.json({ workflow });
    } catch (err) {
      return handleWorkflowError(res, err);
    }
  },
);

router.post(
  '/ai/workflows/:id/cancel',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const userId = req.user?.id;
    if (!userId) return apiError(res, 401, 'UNAUTHORIZED', 'User identity required');
    if (!UUID_RE.test(req.params.id)) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow ID');

    const parsed = cancelWorkflowSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid cancellation payload', parsed.error.issues);
    }

    try {
      const workflow = await cancelWorkflow(
        {
          orgId: req.orgId!,
          userId,
          userRole: req.user?.role || 'agent',
          locale: normalizeWorkflowLocale(parsed.data.locale),
        },
        req.params.id,
        parsed.data.note,
      );
      return res.json({ workflow });
    } catch (err) {
      return handleWorkflowError(res, err);
    }
  },
);

export default router;
