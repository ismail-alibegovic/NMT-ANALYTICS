import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import Badge from '../ui/badge/Badge';
import { useT } from '../../lib/i18n/context';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import { getExecutiveSignals, type ExecutiveSignalCategory, type ExecutiveSignalItem } from '../../api/aiAssistant';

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

  const [signals, setSignals] = useState<ExecutiveSignalItem[]>([]);

  useEffect(() => {
    let active = true;
    getExecutiveSignals()
      .then((res) => {
        if (active && Array.isArray(res?.signals)) setSignals(res.signals);
      })
      .catch(() => {
        // Non-blocking executive card; silently omit if analytics module is disabled.
      });
    return () => {
      active = false;
    };
  }, []);

  if (signals.length === 0) return null;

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
        {signals.map((sig) => {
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
