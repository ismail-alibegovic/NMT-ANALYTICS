import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/authenticateToken';
import { requireOrgContext } from '../middleware/requireOrgContext';
import { requireMinimumRole } from '../middleware/requireRole';
import { requireAiEntitlement } from '../middleware/requireAiEntitlement';
import { auditLog } from '../middleware/auditLogger';
import { apiError } from '../lib/errors';
import { supabaseAdmin, handleSupabaseError } from '../lib/supabase';
import { hasAccess } from '../types/roles';
import { computeDepartureReadiness } from '../lib/departureReadiness';
import {
  DEFAULT_SIGNAL_THRESHOLDS,
  evaluateOrgProactiveSignals,
  normalizeSignalThresholds,
  type SignalModuleScope,
} from '../lib/proactiveSignals';
import {
  generateDailyBriefingNarrative,
  getDeterministicDailyBriefing,
  invalidateOrgBriefingCache,
} from '../lib/dailyBriefing';

const router = Router();

const uuidSchema = z.string().uuid('Invalid UUID');
const signalKeySchema = z.string().trim().regex(/^[a-z0-9:_-]{3,160}$/i, 'Invalid signal key');

const signalQuerySchema = z.object({
  module: z
    .enum(['dashboard', 'reservations', 'departures', 'hotels', 'payments', 'inquiries', 'quotations'])
    .optional(),
  entityId: z.string().uuid().optional(),
  category: z
    .enum(['requires_attention', 'financial', 'operational_readiness', 'commercial', 'upcoming_deadlines'])
    .optional(),
  includeAcknowledged: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const signalStateSchema = z.object({
  action: z.enum(['acknowledge', 'snooze', 'dismiss', 'reopen']),
  snoozeHours: z.number().int().min(1).max(168).optional().default(24),
  note: z.string().trim().max(500).optional(),
});

const settingsPatchSchema = z.object({
  approachingDepartureDays: z.number().int().min(1).max(90).optional(),
  preDeparturePaymentDays: z.number().int().min(1).max(90).optional(),
  upcomingDeadlineDays: z.number().int().min(1).max(60).optional(),
  staleInquiryDays: z.number().int().min(1).max(30).optional(),
  expiringQuotationDays: z.number().int().min(1).max(30).optional(),
  lowOccupancyWindowDays: z.number().int().min(7).max(180).optional(),
  lowOccupancyThresholdPct: z.number().int().min(10).max(90).optional(),
});

const narrativeSchema = z.object({
  locale: z.enum(['en', 'bs']).default('en'),
});

function isMissingTableError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return err?.code === '42P01' || err?.code === 'PGRST205' || msg.includes('does not exist') || msg.includes('schema cache');
}

// GET /api/ai/proactive-signals
router.get(
  '/ai/proactive-signals',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  async (req: Request, res: Response) => {
    const parsed = signalQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid signal query parameters', parsed.error.issues);
    }

    try {
      const result = await evaluateOrgProactiveSignals(req.orgId!, req.user?.role || 'agent', {
        module: parsed.data.module as SignalModuleScope | undefined,
        entityId: parsed.data.entityId,
        includeAcknowledged: parsed.data.includeAcknowledged,
      });

      const signals = parsed.data.category
        ? result.signals.filter((s) => s.category === parsed.data.category)
        : result.signals;

      return res.json({
        generatedAt: result.generatedAt,
        todayKey: result.todayKey,
        thresholds: result.thresholds,
        summary: result.summary,
        signals,
      });
    } catch (err: any) {
      return apiError(res, 500, 'PROACTIVE_SIGNALS_ERROR', err?.message || 'Failed to compute proactive signals');
    }
  },
);

// POST /api/ai/proactive-signals/:signalKey/state
router.post(
  '/ai/proactive-signals/:signalKey/state',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  auditLog('UPDATE', 'ai_signal', (req) => req.params.signalKey),
  async (req: Request, res: Response) => {
    const keyParsed = signalKeySchema.safeParse(req.params.signalKey);
    const bodyParsed = signalStateSchema.safeParse(req.body);
    if (!keyParsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid signal key');
    }
    if (!bodyParsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid signal state payload', bodyParsed.error.issues);
    }

    const signalKey = keyParsed.data;
    const isManager = hasAccess('manager', req.user?.role);
    if (signalKey.startsWith('financial:') && !isManager) {
      return apiError(res, 403, 'FORBIDDEN', 'Manager role required to manage financial signal states');
    }

    const orgId = req.orgId!;
    const userId = req.user!.id;
    const { action, snoozeHours, note } = bodyParsed.data;
    const signalType = signalKey.split(':')[1] || signalKey;
    const now = new Date();
    const snoozedUntil =
      action === 'snooze' ? new Date(now.getTime() + snoozeHours * 60 * 60 * 1000).toISOString() : null;

    try {
      if (action === 'reopen') {
        const { error } = await supabaseAdmin
          .from('ai_signal_states')
          .delete()
          .eq('org_id', orgId)
          .eq('signal_key', signalKey);
        if (error && !isMissingTableError(error)) {
          return handleSupabaseError(res, error, 'Failed to reopen signal');
        }
        invalidateOrgBriefingCache(orgId);
        return res.json({
          signalKey,
          status: 'open',
          snoozedUntil: null,
          persisted: !error,
        });
      }

      const status = action === 'acknowledge' ? 'acknowledged' : action === 'snooze' ? 'snoozed' : 'dismissed';
      const { error } = await supabaseAdmin
        .from('ai_signal_states')
        .upsert(
          {
            org_id: orgId,
            signal_key: signalKey,
            signal_type: signalType,
            status,
            snoozed_until: snoozedUntil,
            acted_by: userId,
            note: note || null,
            updated_at: now.toISOString(),
          },
          { onConflict: 'org_id,signal_key' },
        );

      if (error) {
        if (isMissingTableError(error)) {
          return res.json({
            signalKey,
            status,
            snoozedUntil,
            persisted: false,
            code: 'MIGRATION_PENDING',
          });
        }
        return handleSupabaseError(res, error, 'Failed to update signal state');
      }

      invalidateOrgBriefingCache(orgId);
      return res.json({
        signalKey,
        status,
        snoozedUntil,
        persisted: true,
      });
    } catch (err: any) {
      return apiError(res, 500, 'SIGNAL_STATE_ERROR', err?.message || 'Failed to update signal state');
    }
  },
);

// GET /api/ai/signals/settings & PATCH /api/ai/signals/settings
router.get(
  '/ai/signals/settings',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('manager'),
  async (req: Request, res: Response) => {
    try {
      const { data, error } = await supabaseAdmin
        .from('ai_signal_settings')
        .select('thresholds, updated_at')
        .eq('org_id', req.orgId!)
        .maybeSingle();

      if (error && !isMissingTableError(error)) {
        return handleSupabaseError(res, error, 'Failed to load signal settings');
      }

      return res.json({
        thresholds: normalizeSignalThresholds((data as any)?.thresholds || DEFAULT_SIGNAL_THRESHOLDS),
        updatedAt: (data as any)?.updated_at || null,
      });
    } catch (err: any) {
      return apiError(res, 500, 'SIGNAL_SETTINGS_ERROR', err?.message || 'Failed to load signal settings');
    }
  },
);

router.patch(
  '/ai/signals/settings',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('manager'),
  auditLog('UPDATE', 'ai_signal_settings', (req) => req.orgId || 'org'),
  async (req: Request, res: Response) => {
    const parsed = settingsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid threshold settings', parsed.error.issues);
    }

    const orgId = req.orgId!;
    try {
      const { data: current, error: loadErr } = await supabaseAdmin
        .from('ai_signal_settings')
        .select('thresholds')
        .eq('org_id', orgId)
        .maybeSingle();

      if (loadErr && !isMissingTableError(loadErr)) {
        return handleSupabaseError(res, loadErr, 'Failed to load existing signal settings');
      }

      const merged = normalizeSignalThresholds({
        ...((current as any)?.thresholds || {}),
        ...parsed.data,
      });

      const { error: upsertErr } = await supabaseAdmin
        .from('ai_signal_settings')
        .upsert(
          {
            org_id: orgId,
            thresholds: merged,
            updated_by: req.user!.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'org_id' },
        );

      if (upsertErr) {
        if (isMissingTableError(upsertErr)) {
          return res.json({ thresholds: merged, persisted: false, code: 'MIGRATION_PENDING' });
        }
        return handleSupabaseError(res, upsertErr, 'Failed to save signal settings');
      }

      invalidateOrgBriefingCache(orgId);
      return res.json({ thresholds: merged, persisted: true });
    } catch (err: any) {
      return apiError(res, 500, 'SIGNAL_SETTINGS_ERROR', err?.message || 'Failed to update signal settings');
    }
  },
);

// GET /api/ai/departures/:id/readiness
router.get(
  '/ai/departures/:id/readiness',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  async (req: Request, res: Response) => {
    const idParsed = uuidSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid departure ID');
    }

    try {
      const report = await computeDepartureReadiness(req.orgId!, idParsed.data, req.user?.role || 'agent');
      if (!report) {
        return apiError(res, 404, 'NOT_FOUND', 'Departure not found');
      }
      return res.json(report);
    } catch (err: any) {
      return apiError(res, 500, 'DEPARTURE_READINESS_ERROR', err?.message || 'Failed to compute departure readiness');
    }
  },
);

// GET /api/ai/briefing — zero-LLM deterministic Daily Agency Briefing (cached & deduplicated)
router.get(
  '/ai/briefing',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  async (req: Request, res: Response) => {
    try {
      const briefing = await getDeterministicDailyBriefing(req.orgId!, req.user?.role || 'agent');
      return res.json(briefing);
    } catch (err: any) {
      return apiError(res, 500, 'DAILY_BRIEFING_ERROR', err?.message || 'Failed to build daily agency briefing');
    }
  },
);

// POST /api/ai/briefing/narrative — optional AI narrative summary with deterministic fallback
router.post(
  '/ai/briefing/narrative',
  authenticateToken,
  requireOrgContext,
  requireMinimumRole('agent'),
  requireAiEntitlement,
  async (req: Request, res: Response) => {
    const parsed = narrativeSchema.safeParse(req.body || {});
    const locale = parsed.success ? parsed.data.locale : 'en';

    try {
      const out = await generateDailyBriefingNarrative(
        req.orgId!,
        req.user!.id,
        req.user?.role || 'agent',
        locale,
      );
      return res.json(out);
    } catch (err: any) {
      return apiError(res, 500, 'BRIEFING_NARRATIVE_ERROR', err?.message || 'Failed to build briefing narrative');
    }
  },
);

export default router;
