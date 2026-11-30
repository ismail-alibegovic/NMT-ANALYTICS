import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useApp } from '../../context/AppContext';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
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
  const { userContext } = useApp();
  const { t, lang } = useT();
  const [input, setInput] = useState('');
  const [inlineExpanded, setInlineExpanded] = useState(false);

  if (!ai || !ai.canUseAi) return null;

  const a = t.aiAssistant as Record<string, any>;
  const d = (a.dashboardCard || {}) as Record<string, string>;
  const quickPrompts = getModuleSuggestedPrompts('dashboard', undefined, userContext?.role, lang === 'en' ? 'en' : 'bs');
  const firstName = userContext?.user?.email?.split('@')?.[0];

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
        className="mb-4 flex flex-col gap-2.5 rounded-2xl border border-gray-200/90 bg-white/95 px-4 py-3 shadow-xs dark:border-gray-800 dark:bg-white/[0.03] lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
            <ShootingStarIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-gray-900 dark:text-white">{d.title}</p>
            <p className="truncate text-[11px] text-gray-500 dark:text-gray-400">
              {firstName ? `${firstName} · ${d.greeting}` : d.subtitle}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 items-center gap-2 lg:max-w-md">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={d.inputPlaceholder}
            aria-label={d.inputPlaceholder}
            className="h-9 min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50/60 px-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-brand-400 focus:bg-white focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:placeholder:text-gray-500"
          />
          <Button type="submit" size="sm" disabled={ai.loading || !input.trim()}>
            {d.askButton}
          </Button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          {quickPrompts.slice(0, 2).map((qp) => (
            <button
              key={qp.id}
              type="button"
              disabled={ai.loading}
              onClick={() => void handleAsk(qp.prompt)}
              className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:border-brand-300 hover:text-brand-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
            >
              {qp.label}
            </button>
          ))}
          <Link
            to="/ai-assistant"
            className="rounded-lg px-2 py-1.5 text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-400"
          >
            {d.openWorkspace} →
          </Link>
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

        <div className="flex items-center gap-3 text-xs">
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
