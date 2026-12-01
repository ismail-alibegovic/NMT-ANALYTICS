import { supabaseAdmin } from './supabase';
import { TRAVEL_TIMEZONE, toTravelDateKey } from './documentReadiness';
import { addCalendarDays, evaluateOrgProactiveSignals, type ProactiveSignal } from './proactiveSignals';
import { executeOrgAiCompletion } from './aiProviderService';
import { hasAccess } from '../types/roles';

export interface DailyBriefingSnapshot {
  generatedAt: string;
  todayKey: string;
  roleScope: 'full_financial' | 'operational';
  cached: boolean;
  headline: {
    upcomingDepartures14d: number;
    openDeadlinesCount: number;
    operationalBlockersCount: number;
    financialAlertsCount: number;
    commercialOpportunitiesCount: number;
    pendingReservationsCount: number;
  };
  upcomingDepartures: Array<{
    id: string;
    packageName: string;
    departDate: string;
    booked: number;
    capacity: number;
  }>;
  sections: {
    requiresAttention: ProactiveSignal[];
    upcomingDeadlines: ProactiveSignal[];
    operationalBlockers: ProactiveSignal[];
    financialIssues: ProactiveSignal[];
    commercialOpportunities: ProactiveSignal[];
  };
}

interface CacheEntry {
  expiresAt: number;
  data: Omit<DailyBriefingSnapshot, 'cached'>;
}

const BRIEFING_CACHE_TTL_MS = 60_000;
const briefingCache = new Map<string, CacheEntry>();
const inFlightBriefings = new Map<string, Promise<Omit<DailyBriefingSnapshot, 'cached'>>>();

export function invalidateOrgBriefingCache(orgId: string): void {
  for (const key of briefingCache.keys()) {
    if (key.startsWith(`${orgId}:`)) briefingCache.delete(key);
  }
}

export function clearAllBriefingCache(): void {
  briefingCache.clear();
  inFlightBriefings.clear();
}

function buildCacheKey(orgId: string, roleScope: 'full_financial' | 'operational', todayKey: string): string {
  return `${orgId}:${roleScope}:${todayKey}`;
}

export function buildDeterministicBriefingNarrative(briefing: DailyBriefingSnapshot, locale: 'en' | 'bs'): string {
  const h = briefing.headline;
  if (locale === 'bs') {
    const parts = [
      `### Dnevni pregled agencije (${briefing.todayKey})`,
      `- **Naredni polasci (14 dana):** ${h.upcomingDepartures14d}`,
      `- **Operativni blokeri:** ${h.operationalBlockersCount}`,
      `- **Nadolazeći rokovi:** ${h.openDeadlinesCount}`,
      `- **Komercijalne prilike:** ${h.commercialOpportunitiesCount}`,
    ];
    if (briefing.roleScope === 'full_financial') {
      parts.push(`- **Finansijska upozorenja:** ${h.financialAlertsCount}`);
    }
    if (briefing.sections.requiresAttention.length > 0) {
      parts.push('', '**Zahtijeva pažnju:**');
      for (const s of briefing.sections.requiresAttention.slice(0, 4)) {
        parts.push(`- **${s.title}**: ${s.summary}`);
      }
    }
    return parts.join('\n');
  }

  const parts = [
    `### Daily Agency Briefing (${briefing.todayKey})`,
    `- **Upcoming departures (14d):** ${h.upcomingDepartures14d}`,
    `- **Operational blockers:** ${h.operationalBlockersCount}`,
    `- **Upcoming deadlines:** ${h.openDeadlinesCount}`,
    `- **Commercial follow-ups:** ${h.commercialOpportunitiesCount}`,
  ];
  if (briefing.roleScope === 'full_financial') {
    parts.push(`- **Financial alerts:** ${h.financialAlertsCount}`);
  }
  if (briefing.sections.requiresAttention.length > 0) {
    parts.push('', '**Priority Attention:**');
    for (const s of briefing.sections.requiresAttention.slice(0, 4)) {
      parts.push(`- **${s.title}**: ${s.summary}`);
    }
  }
  return parts.join('\n');
}

/**
 * Deterministic zero-LLM Daily Agency Briefing with per-(org, roleScope, day) caching
 * and concurrent request deduplication.
 */
export async function getDeterministicDailyBriefing(
  orgId: string,
  userRole: string,
): Promise<DailyBriefingSnapshot> {
  const isManager = hasAccess('manager', userRole);
  const roleScope: 'full_financial' | 'operational' = isManager ? 'full_financial' : 'operational';
  const now = new Date();
  const todayKey = toTravelDateKey(now.toISOString(), TRAVEL_TIMEZONE) || now.toISOString().slice(0, 10);
  const cacheKey = buildCacheKey(orgId, roleScope, todayKey);

  const hit = briefingCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { ...hit.data, cached: true };
  }

  const pending = inFlightBriefings.get(cacheKey);
  if (pending) {
    const shared = await pending;
    return { ...shared, cached: true };
  }

  const promise = (async (): Promise<Omit<DailyBriefingSnapshot, 'cached'>> => {
    const in14DaysIso = `${addCalendarDays(todayKey, 14)}T23:59:59.999Z`;
    const [signalEval, depRes] = await Promise.all([
      evaluateOrgProactiveSignals(orgId, userRole, { includeAcknowledged: false }),
      supabaseAdmin
        .from('departures')
        .select('id, depart_at, booked, capacity, status, packages(name, destination)')
        .eq('org_id', orgId)
        .eq('status', 'active')
        .gte('depart_at', `${todayKey}T00:00:00.000Z`)
        .lte('depart_at', in14DaysIso)
        .order('depart_at', { ascending: true })
        .limit(12),
    ]);

    const signals = signalEval.signals;
    const requiresAttention = signals.filter(
      (s) => s.severity === 'critical' || s.severity === 'high' || s.category === 'requires_attention',
    );
    const upcomingDeadlines = signals.filter((s) => s.category === 'upcoming_deadlines');
    const operationalBlockers = signals.filter((s) => s.category === 'operational_readiness');
    const financialIssues = isManager ? signals.filter((s) => s.category === 'financial') : [];
    const commercialOpportunities = signals.filter((s) => s.category === 'commercial');
    const pendingResSig = signals.find((s) => s.signalType === 'pending_reservations');

    const upcomingDepartures = ((depRes.data || []) as any[]).map((d) => ({
      id: d.id,
      packageName: d.packages?.name || d.packages?.destination || 'Departure',
      departDate: toTravelDateKey(d.depart_at, TRAVEL_TIMEZONE) || String(d.depart_at).slice(0, 10),
      booked: Number(d.booked || 0),
      capacity: Number(d.capacity || 0),
    }));

    const payload: Omit<DailyBriefingSnapshot, 'cached'> = {
      generatedAt: signalEval.generatedAt,
      todayKey: signalEval.todayKey,
      roleScope,
      headline: {
        upcomingDepartures14d: upcomingDepartures.length,
        openDeadlinesCount: upcomingDeadlines.reduce((s, x) => s + x.count, 0),
        operationalBlockersCount: operationalBlockers.reduce((s, x) => s + x.count, 0),
        financialAlertsCount: financialIssues.reduce((s, x) => s + x.count, 0),
        commercialOpportunitiesCount: commercialOpportunities.reduce((s, x) => s + x.count, 0),
        pendingReservationsCount: pendingResSig?.count || 0,
      },
      upcomingDepartures,
      sections: {
        requiresAttention: requiresAttention.slice(0, 6),
        upcomingDeadlines: upcomingDeadlines.slice(0, 6),
        operationalBlockers: operationalBlockers.slice(0, 6),
        financialIssues: financialIssues.slice(0, 6),
        commercialOpportunities: commercialOpportunities.slice(0, 6),
      },
    };

    briefingCache.set(cacheKey, {
      expiresAt: Date.now() + BRIEFING_CACHE_TTL_MS,
      data: payload,
    });
    return payload;
  })();

  inFlightBriefings.set(cacheKey, promise);
  try {
    const fresh = await promise;
    return { ...fresh, cached: false };
  } finally {
    inFlightBriefings.delete(cacheKey);
  }
}

/**
 * Optional AI-generated readable summary grounded exclusively in deterministic briefing data.
 * Always falls back to structured deterministic narrative when no AI provider is available or fails.
 */
export async function generateDailyBriefingNarrative(
  orgId: string,
  userId: string,
  userRole: string,
  locale: 'en' | 'bs',
): Promise<{
  narrative: string;
  fallback: boolean;
  provider: string;
  model: string;
  briefing: DailyBriefingSnapshot;
}> {
  const briefing = await getDeterministicDailyBriefing(orgId, userRole);
  const fallbackText = buildDeterministicBriefingNarrative(briefing, locale);

  try {
    const systemPrompt = [
      'You write a concise executive morning briefing for a travel agency using ONLY VERIFIED_BRIEFING JSON below.',
      `Write in ${locale === 'bs' ? 'Bosnian (bs)' : 'English (en)'}.`,
      'Use clean Markdown bullets. Never mix currencies. Never invent numbers, deadlines, or forecasts.',
      'Do not emit <think> tags or raw UUIDs.',
      `VERIFIED_BRIEFING: ${JSON.stringify({
        todayKey: briefing.todayKey,
        headline: briefing.headline,
        upcomingDepartures: briefing.upcomingDepartures.slice(0, 5),
        highlights: briefing.sections.requiresAttention.slice(0, 5).map((s) => ({
          title: s.title,
          summary: s.summary,
          severity: s.severity,
        })),
      })}`,
    ].join('\n');

    const res = await executeOrgAiCompletion(
      orgId,
      userId,
      'daily_briefing',
      {
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content:
              locale === 'bs'
                ? 'Napiši kratki dnevni brifing za tim na osnovu provjerenih podataka.'
                : 'Write a concise daily agency briefing from these verified numbers and signals.',
          },
        ],
        temperature: 0.2,
        maxTokens: 700,
      },
      fetch,
      undefined,
      'chat',
    );

    if (!res.text?.trim()) {
      return {
        narrative: fallbackText,
        fallback: true,
        provider: 'deterministic',
        model: 'rule-engine',
        briefing,
      };
    }

    return {
      narrative: res.text.trim(),
      fallback: false,
      provider: res.provider,
      model: res.routedModel || res.model,
      briefing,
    };
  } catch {
    return {
      narrative: fallbackText,
      fallback: true,
      provider: 'deterministic',
      model: 'rule-engine',
      briefing,
    };
  }
}
