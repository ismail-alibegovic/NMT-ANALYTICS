import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { ProactiveSignalDto } from '../../api/aiAssistant';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import { useTranslation } from '../../lib/i18n/context';

interface ContextualSignalsBannerProps {
  module: 'reservations' | 'departures' | 'hotels' | 'payments' | 'inquiries' | 'quotations';
  entityId?: string;
  maxVisible?: number;
  className?: string;
}

const SEVERITY_DOT: Record<string, string> = {
  critical: 'bg-error-500',
  high: 'bg-error-500',
  medium: 'bg-warning-500',
  low: 'bg-brand-500',
  info: 'bg-gray-400',
};

const ACTION_BADGE: Record<string, string> = {
  critical: 'border-error-200 bg-error-50/70 dark:border-error-500/30 dark:bg-error-500/10',
  high: 'border-error-200 bg-error-50/50 dark:border-error-500/25 dark:bg-error-500/5',
  medium: 'border-warning-200 bg-warning-50/60 dark:border-warning-500/30 dark:bg-warning-500/10',
  low: 'border-gray-200 bg-gray-50/70 dark:border-gray-800 dark:bg-white/[0.02]',
  info: 'border-gray-200 bg-gray-50/70 dark:border-gray-800 dark:bg-white/[0.02]',
};

export default function ContextualSignalsBanner({
  module,
  entityId,
  maxVisible = 3,
  className = 'mb-5',
}: ContextualSignalsBannerProps) {
  const t = useTranslation();
  const lang = t.executiveSignals?.askAiLink === 'Ask Travline AI' ? 'en' : 'bs';
  const ai = useOptionalGlobalAi();
  const [signals, setSignals] = useState<ProactiveSignalDto[]>([]);
  const [expandedEvidence, setExpandedEvidence] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    import('../../api/aiAssistant')
      .then(({ getProactiveSignals }) => getProactiveSignals({ module, ...(entityId ? { entityId } : {}) }))
      .then((res) => {
        if (active && Array.isArray(res?.signals)) {
          setSignals(res.signals.slice(0, maxVisible));
        }
      })
      .catch(() => {
        // Non-blocking contextual strip; silently omit if role/endpoint is unavailable in isolated contexts.
      });
    return () => {
      active = false;
    };
  }, [module, entityId, maxVisible]);

  if (signals.length === 0) return null;

  const p = (t.proactiveIntelligence || {}) as Record<string, any>;
  const signalTitles = (p.signalTypes || {}) as Record<string, string>;

  const handleStateAction = async (sig: ProactiveSignalDto, action: 'acknowledge' | 'snooze') => {
    setBusyKey(sig.id);
    try {
      const { updateProactiveSignalState } = await import('../../api/aiAssistant');
      await updateProactiveSignalState(sig.id, { action, ...(action === 'snooze' ? { snoozeHours: 24 } : {}) });
      setSignals((prev) => prev.filter((item) => item.id !== sig.id));
    } catch {
      // Preserve signal visibility if persistence failed
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section
      data-testid={`contextual-signals-${module}`}
      className={`${className} rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-xs dark:border-gray-800 dark:bg-white/[0.03]`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="size-2 rounded-full bg-warning-500" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
            {p.moduleBannerTitle || 'Contextual Alerts & Actions'}
          </h2>
        </div>
        <span className="text-[11px] font-medium text-gray-400 dark:text-gray-500">{signals.length}</span>
      </div>

      <div className="space-y-2">
        {signals.map((sig) => {
          const refs = Array.isArray(sig.entityRefs) ? sig.entityRefs : [];
          const actions = Array.isArray(sig.recommendedActions) ? sig.recommendedActions : [];
          const title = signalTitles[sig.signalType] || sig.title;
          const askAction = actions.find((a) => a.kind === 'ask_ai' || a.kind === 'prepare_action');
          const workflowAction = actions.find((a) => a.kind === 'start_workflow');
          const workflowLabels = ((t as any).aiWorkflows?.signalActions || {}) as Record<string, string>;
          const primaryLink = refs[0]?.route || actions.find((a) => a.kind === 'open_entity')?.route;
          const prompt = lang === 'en' ? askAction?.promptEn : askAction?.promptBs;
          const showEv = expandedEvidence === sig.id;
          const byCurrency = sig.evidence?.byCurrency as Record<string, number> | undefined;

          return (
            <div
              key={sig.id}
              className={`rounded-lg border px-3 py-2.5 text-xs ${ACTION_BADGE[sig.severity] || ACTION_BADGE.medium}`}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`size-2 shrink-0 rounded-full ${SEVERITY_DOT[sig.severity] || SEVERITY_DOT.medium}`} />
                    <span className="font-semibold text-gray-900 dark:text-white">{title}</span>
                    <span className="rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-semibold text-gray-700 dark:bg-gray-900/70 dark:text-gray-200">
                      {sig.count}
                    </span>
                  </div>
                  <p className="mt-0.5 text-gray-600 dark:text-gray-300">{sig.summary}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {primaryLink && (
                    <Link
                      to={primaryLink}
                      className="rounded-md border border-gray-200 bg-white px-2 py-1 font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
                    >
                      {p.openEntity || 'Open record'}
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => setExpandedEvidence(showEv ? null : sig.id)}
                    className="rounded-md border border-gray-200 bg-white px-2 py-1 font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
                  >
                    {showEv ? p.hideEvidence || 'Hide evidence' : p.viewEvidence || 'Evidence'}
                  </button>
                  {ai?.canUseAi && workflowAction?.workflowTemplate && (
                    <button
                      type="button"
                      onClick={() =>
                        void ai.startWorkflow({
                          templateKey: workflowAction.workflowTemplate!,
                          entityType: workflowAction.entityType || null,
                          entityId: workflowAction.entityId || refs[0]?.id || null,
                          signalKey: workflowAction.signalKey || sig.id,
                          openPanel: true,
                        })
                      }
                      className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                    >
                      {workflowLabels[workflowAction.labelKey] || 'Workflow'}
                    </button>
                  )}
                  {ai?.canUseAi && prompt && (
                    <button
                      type="button"
                      onClick={() => void ai.sendMessage(prompt, { openPanel: true })}
                      className="rounded-md bg-brand-600 px-2.5 py-1 font-semibold text-white hover:bg-brand-700"
                    >
                      {p.askAi || 'Ask AI'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyKey === sig.id}
                    onClick={() => void handleStateAction(sig, 'snooze')}
                    className="px-1.5 py-1 text-[11px] text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                  >
                    {p.snooze24h || 'Snooze 24h'}
                  </button>
                </div>
              </div>

              {showEv && (
                <div className="mt-2 border-t border-gray-200/70 pt-2 text-[11px] text-gray-600 dark:border-gray-700/70 dark:text-gray-300">
                  {byCurrency && Object.keys(byCurrency).length > 0 && (
                    <p className="mb-1 font-medium">
                      {Object.entries(byCurrency)
                        .map(([cur, val]) => `${val.toFixed(2)} ${cur}`)
                        .join(' · ')}
                    </p>
                  )}
                  {refs.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {refs.map((ref) => (
                        <Link
                          key={`${sig.id}-${ref.id}`}
                          to={ref.route}
                          className="rounded bg-white px-2 py-0.5 text-brand-600 underline-offset-2 hover:underline dark:bg-gray-900 dark:text-brand-400"
                        >
                          {ref.label}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
