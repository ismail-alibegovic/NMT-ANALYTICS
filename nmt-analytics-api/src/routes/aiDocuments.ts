import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authenticateToken } from '../middleware/authenticateToken';
import { requireOrgContext } from '../middleware/requireOrgContext';
import { requireMinimumRole } from '../middleware/requireRole';
import { requireAiEntitlement } from '../middleware/requireAiEntitlement';
import { apiError } from '../lib/errors';
import { getOrgDocumentSettings, resolveOrgDocumentAiCapabilities } from '../lib/aiProviderCapabilities';
import { AI_DOCUMENT_TYPES, type AiDocumentType } from '../lib/documentParsers';
import { HARD_MAX_UPLOAD_BYTES } from '../lib/documentSecurity';
import {
  approveDocumentJob,
  compareDocumentJobs,
  deleteDocumentJob,
  DocumentServiceError,
  getDocumentJob,
  importApprovedDocument,
  listDocumentJobs,
  rejectOrCancelDocumentJob,
  retryDocumentJob,
  updateDocumentJob,
  updateOrgDocumentSettings,
  uploadAndProcessDocument,
} from '../lib/documentIntelligenceService';

const router = Router();

const uploadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => (req.orgId ? `ai-doc-upload:${req.orgId}` : 'ai-doc-upload:anon'),
  message: { error: { code: 'RATE_LIMITED', message: 'Too many document uploads. Please try again shortly.' } },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: HARD_MAX_UPLOAD_BYTES,
    files: 1,
  },
});

function handleUploadMiddleware(req: Request, res: Response, next: NextFunction) {
  upload.single('file')(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return apiError(res, 413, 'FILE_TOO_LARGE', 'Uploaded file exceeds the 15 MB size limit.');
    }
    return apiError(res, 400, 'UPLOAD_ERROR', err?.message || 'Invalid multipart upload.');
  });
}

function handleServiceError(res: Response, err: unknown) {
  if (err instanceof DocumentServiceError) {
    return apiError(res, err.statusCode, err.code, err.message, err.details);
  }
  const msg = err instanceof Error ? err.message : 'Document intelligence request failed.';
  return apiError(res, 500, 'INTERNAL_ERROR', msg);
}

router.get(
  '/ai/documents/capabilities',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    try {
      const capabilities = await resolveOrgDocumentAiCapabilities(req.orgId!);
      return res.json({ capabilities });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.get(
  '/ai/documents/settings',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    try {
      const settings = await getOrgDocumentSettings(req.orgId!);
      return res.json({ settings });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.patch(
  '/ai/documents/settings',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('manager'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = z
      .object({
        allowExternalVisionProcessing: z.boolean().optional(),
        retentionDays: z.number().int().min(1).max(3650).optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid document settings payload.', parsed.error.issues);
    }
    try {
      const settings = await updateOrgDocumentSettings({
        orgId: req.orgId!,
        userId: req.user!.id,
        ...parsed.data,
      });
      return res.json({ settings });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.post(
  '/ai/documents/upload',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  uploadRateLimiter,
  handleUploadMiddleware,
  async (req: Request, res: Response) => {
    if (!req.file?.buffer) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'No document file uploaded.');
    }
    const body = (req.body || {}) as Record<string, any>;
    const disclosureAck =
      body.providerDisclosureAcknowledged === true || body.providerDisclosureAcknowledged === 'true';

    try {
      const result = await uploadAndProcessDocument({
        orgId: req.orgId!,
        userId: req.user!.id,
        fileBuffer: req.file.buffer,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        documentTypeHint: typeof body.documentTypeHint === 'string' ? body.documentTypeHint : undefined,
        targetEntityType: typeof body.targetEntityType === 'string' && body.targetEntityType ? body.targetEntityType : null,
        targetEntityId: typeof body.targetEntityId === 'string' && body.targetEntityId ? body.targetEntityId : null,
        conversationId: typeof body.conversationId === 'string' && body.conversationId ? body.conversationId : null,
        workflowId: typeof body.workflowId === 'string' && body.workflowId ? body.workflowId : null,
        providerDisclosureAcknowledged: disclosureAck,
      });
      return res.status(201).json(result);
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.get(
  '/ai/documents',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const documentType = typeof req.query.documentType === 'string' ? req.query.documentType : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 40;
      const documents = await listDocumentJobs(req.orgId!, { status, documentType, limit });
      return res.json({ documents });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.post(
  '/ai/documents/compare',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = z.object({ leftJobId: z.string().uuid(), rightJobId: z.string().uuid() }).strict().safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Provide two valid document job IDs to compare.');
    }
    try {
      const comparison = await compareDocumentJobs(req.orgId!, parsed.data.leftJobId, parsed.data.rightJobId);
      return res.json(comparison);
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.get(
  '/ai/documents/:id',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    try {
      const job = await getDocumentJob(req.orgId!, req.params.id, true);
      return res.json({ job });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.patch(
  '/ai/documents/:id',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = z
      .object({
        documentType: z.enum(AI_DOCUMENT_TYPES).optional(),
        targetEntityType: z.string().nullable().optional(),
        targetEntityId: z.string().uuid().nullable().optional(),
        editedData: z.record(z.string(), z.any()).optional(),
        columnMapping: z.record(z.string(), z.string()).optional(),
        expectedVersion: z.number().int().positive().optional(),
      })
      .strict()
      .safeParse(req.body);

    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid document update payload.', parsed.error.issues);
    }

    try {
      const job = await updateDocumentJob({
        orgId: req.orgId!,
        userId: req.user!.id,
        jobId: req.params.id,
        documentType: parsed.data.documentType as AiDocumentType | undefined,
        targetEntityType: parsed.data.targetEntityType,
        targetEntityId: parsed.data.targetEntityId,
        editedData: parsed.data.editedData,
        columnMapping: parsed.data.columnMapping,
        expectedVersion: parsed.data.expectedVersion,
      });
      return res.json({ job });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.post(
  '/ai/documents/:id/approve',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = z
      .object({
        extractionVersion: z.number().int().positive().optional(),
        note: z.string().max(500).optional(),
      })
      .strict()
      .safeParse(req.body || {});
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid approval payload.');
    }
    try {
      const job = await approveDocumentJob({
        orgId: req.orgId!,
        userId: req.user!.id,
        jobId: req.params.id,
        extractionVersion: parsed.data.extractionVersion,
        note: parsed.data.note,
      });
      return res.json({ job });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.post(
  '/ai/documents/:id/import',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = z
      .object({
        idempotencyKey: z.string().min(4).max(128).optional(),
        expectedVersion: z.number().int().positive().optional(),
      })
      .strict()
      .safeParse(req.body || {});
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid import execution payload.');
    }
    try {
      const result = await importApprovedDocument({
        orgId: req.orgId!,
        userId: req.user!.id,
        userRole: req.user!.role || 'agent',
        jobId: req.params.id,
        idempotencyKey: parsed.data.idempotencyKey,
        expectedVersion: parsed.data.expectedVersion,
      });
      return res.json(result);
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.post(
  '/ai/documents/:id/reject',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = z.object({ note: z.string().max(500).optional() }).strict().safeParse(req.body || {});
    if (!parsed.success) return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid reject payload.');
    try {
      const job = await rejectOrCancelDocumentJob({
        orgId: req.orgId!,
        userId: req.user!.id,
        jobId: req.params.id,
        targetStatus: 'rejected',
        note: parsed.data.note,
      });
      return res.json({ job });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.post(
  '/ai/documents/:id/cancel',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    try {
      const job = await rejectOrCancelDocumentJob({
        orgId: req.orgId!,
        userId: req.user!.id,
        jobId: req.params.id,
        targetStatus: 'cancelled',
      });
      return res.json({ job });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.post(
  '/ai/documents/:id/retry',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    try {
      const job = await retryDocumentJob(req.orgId!, req.user!.id, req.params.id);
      return res.json({ job });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

router.delete(
  '/ai/documents/:id',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    try {
      await deleteDocumentJob(req.orgId!, req.user!.id, req.params.id);
      return res.json({ deleted: true, id: req.params.id });
    } catch (err) {
      return handleServiceError(res, err);
    }
  },
);

export default router;
