import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import Badge from '../ui/badge/Badge';
import { useT } from '../../lib/i18n/context';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import {
  getExecutiveSignals,
  getProactiveSignals,
  updateProactiveSignalState,
  type ExecutiveSignalCategory,
  type ExecutiveSignalItem,
  type ProactiveSignalCategory,
  type ProactiveSignalDto,
} from '../../api/aiAssistant';

const SIGNAL_DEFAULT_CATEGORY: Record<ExecutiveSignalItem['key'], ExecutiveSignalCategory> = {
  stale_inquiries: 'requires_attention',
  open_balance_reservations: 'financial_overview',
  missing_seat_assignments: 'operational_readiness',
  missing_room_assignments: 'operational_readiness',
  low_occupancy_departures: 'commercial_opportunities',
};

const SIGNAL_PROMPTS: Record<ExecutiveSignalItem['key'], { en: string; bs: string }> = {
  low_occupancy_departures: {
    en: 'Investigate our low-occupancy upcoming departures and suggest concrete sales actions.',
    bs: 'Analiziraj naredne polaske sa niskom popunjenošću i predloži konkretne prodajne korake.',
  },
  open_balance_reservations: {
    en: 'Investigate reservations with open balances grouped by currency and prioritize follow-ups.',
    bs: 'Analiziraj rezervacije sa otvorenim bilansom po valuti i predloži prioritete za naplatu.',
  },
  stale_inquiries: {
    en: 'Review stale inquiries waiting more than 3 days and identify what information is missing.',
    bs: 'Pregledaj upite koji čekaju više od 3 dana i provjeri koji podaci nedostaju.',
  },
  missing_seat_assignments: {
    en: 'Identify passengers missing seat assignments on upcoming departures.',
    bs: 'Prikaži putnike kojima nedostaje dodijeljeno sjedište na narednim polascima.',
  },
  missing_room_assignments: {
    en: 'Identify passengers missing hotel room assignments on upcoming departures.',
    bs: 'Prikaži putnike kojima nedostaje dodijeljena hotelska soba na narednim polascima.',
  },
};

const PROACTIVE_CATEGORY_ORDER: ProactiveSignalCategory[] = [
  'requires_attention',
  'financial',
  'operational_readiness',
  'upcoming_deadlines',
  'commercial',
];

function badgeColor(count: number, severity: string): 'success' | 'error' | 'warning' {
  if (count === 0) return 'success';
  if (severity === 'critical' || severity === 'high') return 'error';
  return 'warning';
}

export default function ExecutiveSignalsCard() {
  const { t, lang } = useT();
  const ai = useOptionalGlobalAi();
  const s = t.executiveSignals as {
    title: string;
    subtitle: string;
    askAiLink: string;
    openAction: string;
    investigateAi?: string;
    categories?: Record<ExecutiveSignalCategory, string>;
    items: Record<ExecutiveSignalItem['key'], { label: string; healthy: string }>;
  };
  const p = (t.proactiveIntelligence || {}) as Record<string, any>;

  const [proactiveSignals, setProactiveSignals] = useState<ProactiveSignalDto[] | null>(null);
  const [legacySignals, setLegacySignals] = useState<ExecutiveSignalItem[]>([]);
  const [activeCategory, setActiveCategory] = useState<'all' | ProactiveSignalCategory>('all');
  const [includeAcknowledged, setIncludeAcknowledged] = useState(false);
  const [expandedEvidenceId, setExpandedEvidenceId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadSignals = useCallback(
    async (withAck: boolean) => {
      try {
        const res = await getProactiveSignals({ includeAcknowledged: withAck });
        if (Array.isArray(res?.signals)) {
          setProactiveSignals(res.signals);
          return;
        }
      } catch {
        // Fallback to M8/M10 executive signals endpoint or test mocks when proactive endpoint isn't mocked
      }
      try {
        const legacy = await getExecutiveSignals();
        if (Array.isArray(legacy?.signals)) {
          setLegacySignals(legacy.signals);
        }
      } catch {
        // Non-blocking executive card
      }
    },
    [],
  );

  useEffect(() => {
    void loadSignals(includeAcknowledged);
  }, [loadSignals, includeAcknowledged]);

  const handleStateMutation = async (
    sigId: string,
    action: 'acknowledge' | 'snooze' | 'reopen',
  ) => {
    setBusyId(sigId);
    try {
      await updateProactiveSignalState(sigId, {
        action,
        ...(action === 'snooze' ? { snoozeHours: 24 } : {}),
      });
      await loadSignals(includeAcknowledged);
    } catch {
      // Keep UI state intact if persistence call fails
    } finally {
      setBusyId(null);
    }
  };

  // Rich M11 Proactive Intelligence Center view
  if (proactiveSignals !== null) {
    const categoriesMap = (p.categories || {}) as Record<ProactiveSignalCategory, string>;
    const statusLabels = (p.statuses || {}) as Record<string, string>;
    const signalTypes = (p.signalTypes || {}) as Record<string, string>;
    const availableCats = PROACTIVE_CATEGORY_ORDER.filter((cat) =>
      proactiveSignals.some((sig) => sig.category === cat),
    );
    const visibleSignals =
      activeCategory === 'all'
        ? proactiveSignals
        : proactiveSignals.filter((sig) => sig.category === activeCategory);

    return (
      <section
        data-testid="proactive-intelligence-center"
        className="mb-6 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {p.title || s.title}
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {p.subtitle || s.subtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setIncludeAcknowledged((v) => !v)}
              className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            >
              {includeAcknowledged ? p.hideAcknowledged || 'Hide acknowledged' : p.showAcknowledged || 'Show acknowledged / snoozed'}
            </button>
            <Link to="/ai-assistant" className="text-xs font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-400">
              {s.askAiLink} →
            </Link>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveCategory('all')}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              activeCategory === 'all'
                ? 'bg-brand-600 text-white'
                : 'border border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
            }`}
          >
            {p.allFilter || 'All'} ({proactiveSignals.length})
          </button>
          {availableCats.map((cat) => {
            const catCount = proactiveSignals.filter((sig) => sig.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  activeCategory === cat
                    ? 'bg-brand-600 text-white'
                    : 'border border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
                }`}
              >
                {categoriesMap[cat] || cat} ({catCount})
              </button>
            );
          })}
        </div>

        {visibleSignals.length === 0 ? (
          <div className="rounded-xl border border-gray-200/80 bg-gray-50/60 px-4 py-3 text-xs text-gray-600 dark:border-gray-800 dark:bg-gray-900/40 dark:text-gray-300">
            {p.noActiveSignals || 'All checked business conditions look healthy.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {visibleSignals.map((sig) => {
              const refs = Array.isArray(sig.entityRefs) ? sig.entityRefs : [];
              const actions = Array.isArray(sig.recommendedActions) ? sig.recommendedActions : [];
              const title = signalTypes[sig.signalType] || sig.title;
              const openLink = refs[0]?.route || actions.find((a) => a.kind === 'open_entity')?.route || '/dashboard';
              const askAction = actions.find((a) => a.kind === 'ask_ai');
              const prepAction = actions.find((a) => a.kind === 'prepare_action');
              const workflowAction = actions.find((a) => a.kind === 'start_workflow');
              const workflowLabels = ((t as any).aiWorkflows?.signalActions || {}) as Record<string, string>;
              const askPrompt = lang === 'en' ? askAction?.promptEn : askAction?.promptBs;
              const prepPrompt = lang === 'en' ? prepAction?.promptEn : prepAction?.promptBs;
              const showEv = expandedEvidenceId === sig.id;
              const byCurrency = sig.evidence?.byCurrency as Record<string, number> | undefined;

              return (
                <div
                  key={sig.id}
                  data-testid={`signal-card-${sig.signalType}`}
                  className="flex flex-col justify-between rounded-xl border border-gray-200 p-3.5 transition hover:border-brand-300 dark:border-gray-800 dark:hover:border-brand-500/40"
                >
                  <div>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                        {categoriesMap[sig.category] || sig.category}
                      </span>
                      {sig.resolutionStatus !== 'open' && (
                        <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                          {statusLabels[sig.resolutionStatus] || sig.resolutionStatus}
                        </span>
                      )}
                    </div>

                    <div className="flex items-start justify-between gap-2">
                      <Link to={openLink} className="text-sm font-medium text-gray-900 hover:underline dark:text-white">
                        {title}
                      </Link>
                      <Badge size="sm" color={badgeColor(sig.count, sig.severity)}>
                        {sig.count}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{sig.summary}</p>

                    {showEv && (
                      <div className="mt-2.5 rounded-lg border border-gray-200/80 bg-gray-50/70 p-2.5 text-[11px] text-gray-600 dark:border-gray-800 dark:bg-gray-900/50 dark:text-gray-300">
                        {byCurrency && Object.keys(byCurrency).length > 0 && (
                          <p className="mb-1 font-semibold text-gray-800 dark:text-gray-100">
                            {Object.entries(byCurrency)
                              .map(([cur, val]) => `${val.toFixed(2)} ${cur}`)
                              .join(' · ')}
                          </p>
                        )}
                        {refs.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {refs.map((ref) => (
                              <Link
                                key={`${sig.id}-${ref.id}`}
                                to={ref.route}
                                className="rounded bg-white px-2 py-0.5 text-brand-600 hover:underline dark:bg-gray-950 dark:text-brand-400"
                              >
                                {ref.label}
                              </Link>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-2.5 dark:border-gray-800">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={openLink} className="text-[11px] font-medium text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white">
                        {p.openEntity || s.openAction}
                      </Link>
                      <button
                        type="button"
                        onClick={() => setExpandedEvidenceId(showEv ? null : sig.id)}
                        className="text-[11px] font-medium text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                      >
                        {showEv ? p.hideEvidence || 'Hide evidence' : p.viewEvidence || 'Evidence'}
                      </button>
                      {ai?.canUseAi && askPrompt && (
                        <button
                          type="button"
                          onClick={() => void ai.sendMessage(askPrompt, { openPanel: true })}
                          className="text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-400"
                        >
                          {p.askAi || s.investigateAi || 'Ask AI'}
                        </button>
                      )}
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
                          className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          {workflowLabels[workflowAction.labelKey] || 'Workflow'}
                        </button>
                      )}
                      {ai?.canUseAi && prepPrompt && (
                        <button
                          type="button"
                          onClick={() => void ai.sendMessage(prepPrompt, { openPanel: true })}
                          className="text-[11px] font-semibold text-gray-700 hover:underline dark:text-gray-200"
                        >
                          {p.prepareAction || 'Prepare action'}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {sig.resolutionStatus === 'open' ? (
                        <>
                          <button
                            type="button"
                            disabled={busyId === sig.id}
                            onClick={() => void handleStateMutation(sig.id, 'acknowledge')}
                            className="text-[11px] text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                          >
                            {p.acknowledge || 'Acknowledge'}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === sig.id}
                            onClick={() => void handleStateMutation(sig.id, 'snooze')}
                            className="text-[11px] text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                          >
                            {p.snooze24h || 'Snooze 24h'}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === sig.id}
                          onClick={() => void handleStateMutation(sig.id, 'reopen')}
                          className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-400"
                        >
                          {p.reopen || 'Reopen'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  if (legacySignals.length === 0) return null;

  return (
    <section className="mb-6 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{s.title}</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">{s.subtitle}</p>
        </div>
        <Link to="/ai-assistant" className="text-xs font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-400">
          {s.askAiLink} →
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3 lg:grid-cols-5">
        {legacySignals.map((sig) => {
          const copy = s.items[sig.key];
          if (!copy) return null;
          const cat = sig.category || SIGNAL_DEFAULT_CATEGORY[sig.key];
          const catLabel = s.categories?.[cat];
          const color = sig.count === 0 ? 'success' : sig.severity === 'high' ? 'error' : 'warning';
          const prompt = lang === 'en' ? SIGNAL_PROMPTS[sig.key].en : SIGNAL_PROMPTS[sig.key].bs;

          return (
            <div
              key={sig.key}
              className="flex flex-col justify-between rounded-xl border border-gray-200 p-3.5 transition hover:border-brand-300 dark:border-gray-800 dark:hover:border-brand-500/40"
            >
              <div>
                {catLabel && (
                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                    {catLabel}
                  </span>
                )}
                <div className="flex items-start justify-between gap-2">
                  <Link to={sig.route} className="text-sm font-medium text-gray-900 hover:underline dark:text-white">
                    {copy.label}
                  </Link>
                  <Badge size="sm" color={color}>
                    {sig.count}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {sig.count === 0 ? copy.healthy : s.openAction}
                </p>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-2 dark:border-gray-800">
                <Link to={sig.route} className="text-[11px] font-medium text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
                  {s.openAction} →
                </Link>
                {ai?.canUseAi && (
                  <button
                    type="button"
                    onClick={() => void ai.sendMessage(prompt, { openPanel: true })}
                    className="text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-400"
                  >
                    {s.investigateAi || s.askAiLink}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
