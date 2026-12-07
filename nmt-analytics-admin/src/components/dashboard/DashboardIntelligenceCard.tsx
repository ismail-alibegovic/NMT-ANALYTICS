import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useApp } from '../../context/AppContext';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import type { DailyBriefingResponse } from '../../api/aiAssistant';
import { useT } from '../../lib/i18n/context';
import { getModuleSuggestedPrompts } from '../../lib/aiContextResolver';
import { ShootingStarIcon } from '../../icons';
import Button from '../ui/button/Button';
import AiMarkdown from '../ai/AiMarkdown';

interface DashboardIntelligenceCardProps {
  variant?: 'dashboard' | 'hub';
}

export default function DashboardIntelligenceCard({ variant = 'dashboard' }: DashboardIntelligenceCardProps) {
  const ai = useOptionalGlobalAi();
  const { user, userContext } = useApp();
  const { t, lang } = useT();
  const [input, setInput] = useState('');
  const [inlineExpanded, setInlineExpanded] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefing, setBriefing] = useState<DailyBriefingResponse | null>(null);
  const [narrativeLoading, setNarrativeLoading] = useState(false);
  const [narrative, setNarrative] = useState<{ text: string; fallback: boolean } | null>(null);

  if (!ai || !ai.canUseAi) return null;

  const a = t.aiAssistant as Record<string, any>;
  const d = (a.dashboardCard || {}) as Record<string, string>;
  const bCopy = (t.dailyBriefing || {}) as Record<string, string>;
  const quickPrompts = getModuleSuggestedPrompts('dashboard', undefined, userContext?.role, lang === 'en' ? 'en' : 'bs');
  const fullName =
    (userContext as { profile?: { full_name?: string } } | null)?.profile?.full_name ||
    (user?.user_metadata as { full_name?: string } | undefined)?.full_name;
  const firstName = fullName ? fullName.split(/\s+/)[0] : userContext?.user?.email?.split('@')?.[0];

  const handleToggleBriefing = async () => {
    const nextOpen = !briefingOpen;
    setBriefingOpen(nextOpen);
    if (nextOpen && !briefing && !briefingLoading) {
      setBriefingLoading(true);
      try {
        const { getDailyBriefing } = await import('../../api/aiAssistant');
        const res = await getDailyBriefing();
        setBriefing(res);
      } catch {
        // Non-blocking
      } finally {
        setBriefingLoading(false);
      }
    }
  };

  const handleGenerateSummary = async () => {
    setNarrativeLoading(true);
    try {
      const { generateBriefingNarrative } = await import('../../api/aiAssistant');
      const res = await generateBriefingNarrative(lang === 'en' ? 'en' : 'bs');
      setBriefing(res.briefing);
      setNarrative({ text: res.narrative, fallback: res.fallback });
    } catch {
      // Non-blocking
    } finally {
      setNarrativeLoading(false);
    }
  };

  const handleAsk = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || ai.loading) return;
    setInput('');
    if (variant === 'dashboard') {
      setInlineExpanded(true);
    }
    await ai.sendMessage(trimmed, { openPanel: variant === 'hub' });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleAsk(input);
  };

  if (variant === 'hub') {
    return (
      <section
        data-testid="hub-intelligence-strip"
        className="mb-5 rounded-2xl border border-gray-200/90 bg-white p-4 shadow-xs dark:border-gray-800 dark:bg-white/[0.03] space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
              <ShootingStarIcon className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">{d.title}</p>
              <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                {firstName ? `${firstName} · ${d.greeting}` : d.subtitle}
              </p>
            </div>
          </div>

          <Link
            to="/ai-assistant"
            className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400 shrink-0"
          >
            {d.openWorkspace} →
          </Link>
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={d.inputPlaceholder}
            aria-label={d.inputPlaceholder}
            className="h-10 min-w-0 flex-1 rounded-xl border border-gray-200 bg-gray-50/70 px-3.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-brand-400 focus:bg-white focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:placeholder:text-gray-500"
          />
          <Button type="submit" size="sm" disabled={ai.loading || !input.trim()} className="h-10 shrink-0 px-4">
            {a.sendButton || d.askButton}
          </Button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          {quickPrompts.slice(0, 3).map((qp) => (
            <button
              key={qp.id}
              type="button"
              disabled={ai.loading}
              onClick={() => void handleAsk(qp.prompt)}
              className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-700 transition hover:border-brand-300 hover:bg-brand-50/60 hover:text-brand-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:border-brand-500/40"
            >
              {qp.label}
            </button>
          ))}
        </div>
      </section>
    );
  }

  const latestAssistant = [...ai.messages].reverse().find((m) => m.role === 'assistant');

  return (
    <section
      data-testid="dashboard-intelligence-card"
      className="mb-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-white/[0.03]"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
            <ShootingStarIcon className="size-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">{d.title}</h3>
              {firstName && (
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  · {firstName}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{d.subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => void handleToggleBriefing()}
            className="rounded-lg border border-gray-200 px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            {briefingOpen ? bCopy.toggleHide || 'Hide Briefing' : bCopy.toggleShow || 'Daily Briefing'}
          </button>
          <button
            type="button"
            onClick={ai.openPanel}
            className="font-medium text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
          >
            {d.openPanel}
          </button>
          <Link to="/ai-assistant" className="font-semibold text-brand-600 hover:underline dark:text-brand-400">
            {d.openWorkspace} →
          </Link>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={d.inputPlaceholder}
          aria-label={d.inputPlaceholder}
          className="h-10 min-w-0 flex-1 rounded-xl border border-gray-200 bg-gray-50/70 px-3.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-brand-400 focus:bg-white focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:placeholder:text-gray-500"
        />
        <Button type="submit" size="sm" disabled={ai.loading || !input.trim()}>
          {ai.loading ? a.thinking : d.askButton}
        </Button>
      </form>

      <div className="mt-3 flex flex-wrap gap-2">
        {quickPrompts.map((qp) => (
          <button
            key={qp.id}
            type="button"
            disabled={ai.loading}
            onClick={() => void handleAsk(qp.prompt)}
            className="rounded-lg border border-gray-200 bg-gray-50/80 px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:border-brand-300 hover:bg-brand-50/60 hover:text-brand-700 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800/70 dark:text-gray-200 dark:hover:border-brand-500/40 dark:hover:text-brand-300"
          >
            {qp.label}
          </button>
        ))}
      </div>

      {briefingOpen && (
        <div
          data-testid="daily-briefing-panel"
          className="mt-4 rounded-xl border border-gray-200 bg-gray-50/70 p-4 dark:border-gray-700 dark:bg-gray-900/60"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
                {bCopy.title || 'Daily Agency Briefing'} {briefing?.todayKey ? `· ${briefing.todayKey}` : ''}
              </h4>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={narrativeLoading}
              onClick={() => void handleGenerateSummary()}
            >
              {narrativeLoading ? bCopy.generating || 'Summarizing...' : bCopy.generateAiSummary || 'AI Summary'}
            </Button>
          </div>

          {briefingLoading && !briefing ? (
            <p className="text-xs text-gray-500 dark:text-gray-400">{a.thinking}</p>
          ) : briefing ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 dark:border-gray-800 dark:bg-gray-950/60">
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">{bCopy.departures14d || 'Departures (14d)'}</p>
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{briefing.headline.upcomingDepartures14d}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 dark:border-gray-800 dark:bg-gray-950/60">
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">{bCopy.deadlines || 'Deadlines'}</p>
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{briefing.headline.openDeadlinesCount}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 dark:border-gray-800 dark:bg-gray-950/60">
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">{bCopy.blockers || 'Op. Blockers'}</p>
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{briefing.headline.operationalBlockersCount}</p>
                </div>
                {briefing.roleScope === 'full_financial' && (
                  <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 dark:border-gray-800 dark:bg-gray-950/60">
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">{bCopy.financial || 'Financial Alerts'}</p>
                    <p className="text-sm font-semibold text-gray-900 dark:text-white">{briefing.headline.financialAlertsCount}</p>
                  </div>
                )}
                <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 dark:border-gray-800 dark:bg-gray-950/60">
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">{bCopy.commercial || 'Follow-ups'}</p>
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{briefing.headline.commercialOpportunitiesCount}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 dark:border-gray-800 dark:bg-gray-950/60">
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">{bCopy.pendingRes || 'Pending Reservations'}</p>
                  <p className="text-sm font-semibold text-gray-900 dark:text-white">{briefing.headline.pendingReservationsCount}</p>
                </div>
              </div>

              {briefing.upcomingDepartures.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    {bCopy.upcomingListTitle || 'Next Upcoming Departures'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {briefing.upcomingDepartures.slice(0, 5).map((dep) => (
                      <Link
                        key={dep.id}
                        to={`/departures/${dep.id}`}
                        className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700 hover:border-brand-300 dark:border-gray-800 dark:bg-gray-950/60 dark:text-gray-200"
                      >
                        <span className="font-medium">{dep.packageName}</span> · {dep.departDate} ({dep.booked}/{dep.capacity})
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {narrative && (
                <div className="rounded-lg border border-gray-200 bg-white p-3 text-sm dark:border-gray-800 dark:bg-gray-950/60">
                  {narrative.fallback && (
                    <p className="mb-1 text-[11px] font-medium text-gray-500 dark:text-gray-400">
                      {bCopy.deterministicFallbackNote}
                    </p>
                  )}
                  <AiMarkdown content={narrative.text} />
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {inlineExpanded && (ai.loading || latestAssistant) && (
        <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50/70 p-4 text-sm dark:border-gray-700 dark:bg-gray-900/70">
          {ai.loading ? (
            <p className="text-xs text-gray-500 dark:text-gray-400">{a.thinking}</p>
          ) : latestAssistant ? (
            <div className="space-y-2">
              <AiMarkdown content={latestAssistant.text} entityRefs={latestAssistant.entityRefs} />
              <div className="flex items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={ai.openPanel}
                  className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
                >
                  {d.openPanel} →
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
