import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import { useT } from '../../lib/i18n/context';
import { SparklesIcon } from '../../icons';

export default function GlobalAiTrigger({ compact = false }: { compact?: boolean }) {
  const ai = useOptionalGlobalAi();
  const { t } = useT();
  if (!ai || !ai.canUseAi) return null;

  const a = t.aiAssistant as Record<string, any>;

  if (compact) {
    return (
      <button
        type="button"
        onClick={ai.togglePanel}
        aria-expanded={ai.isPanelOpen}
        aria-label={a.askAiButton || 'Ask AI'}
        data-testid="global-ai-trigger-mobile"
        className={`flex items-center justify-center w-9 h-9 rounded-lg transition-colors lg:hidden ${
          ai.isPanelOpen
            ? 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300'
            : 'text-brand-600 hover:bg-gray-100 dark:text-brand-400 dark:hover:bg-gray-800'
        }`}
      >
        <SparklesIcon className="size-[18px]" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={ai.togglePanel}
      aria-expanded={ai.isPanelOpen}
      aria-label={a.askAiButton || 'Ask AI'}
      data-testid="global-ai-trigger"
      className={`flex h-10 min-w-10 justify-center shrink-0 whitespace-nowrap items-center gap-2 rounded-lg border px-2.5 @min-[58rem]/workspace:px-3 text-sm font-medium transition-colors ${
        ai.isPanelOpen
          ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/15 dark:text-brand-300'
          : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-800 dark:bg-white/[0.03] dark:text-gray-200 dark:hover:bg-white/[0.06]'
      }`}
    >
      <SparklesIcon className="size-4 shrink-0 text-brand-500" />
      <span className="hidden @min-[46rem]/workspace:inline whitespace-nowrap">{a.askAiButton || 'Ask AI'}</span>
      <span className="hidden @min-[75rem]/workspace:inline-flex items-center rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[11px] font-normal text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400">
        ⌘J
      </span>
    </button>
  );
}
