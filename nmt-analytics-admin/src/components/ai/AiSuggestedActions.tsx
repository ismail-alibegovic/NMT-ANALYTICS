import { useApp } from '../../context/AppContext';
import { useT } from '../../lib/i18n/context';
import { getModuleSuggestedPrompts } from '../../lib/aiContextResolver';
import type { AiPageContext } from '../../api/aiAssistant';
import { ArrowRightIcon, SparklesIcon } from '../../icons';

interface AiSuggestedActionsProps {
  pageContext: AiPageContext;
  disabled?: boolean;
  onSelect: (prompt: string) => void;
  compact?: boolean;
  grid?: boolean;
}

export default function AiSuggestedActions({
  pageContext,
  disabled = false,
  onSelect,
  compact = false,
  grid = false,
}: AiSuggestedActionsProps) {
  const { userContext } = useApp();
  const { lang } = useT();
  const prompts = getModuleSuggestedPrompts(
    pageContext.module,
    pageContext.entityType,
    userContext?.role,
    lang === 'en' ? 'en' : 'bs',
  );

  if (prompts.length === 0) return null;

  const visible = compact ? prompts.slice(0, 4) : prompts;

  if (grid) {
    return (
      <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2 text-left">
        {visible.slice(0, 4).map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(item.prompt)}
            className="group flex items-center justify-between gap-2.5 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-left text-xs font-medium text-gray-700 transition hover:border-brand-300 hover:bg-brand-50/50 hover:text-brand-700 disabled:opacity-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10 dark:hover:text-brand-300"
          >
            <span className="flex min-w-0 items-center gap-2">
              <SparklesIcon className="size-3.5 shrink-0 text-brand-500" />
              <span className="truncate">{item.label}</span>
            </span>
            <ArrowRightIcon className="size-3.5 shrink-0 text-gray-300 transition group-hover:translate-x-0.5 group-hover:text-brand-500 dark:text-gray-600" />
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {visible.slice(0, 3).map((item) => (
        <button
          key={item.id}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(item.prompt)}
          className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-left text-xs font-medium text-gray-700 transition hover:border-brand-300 hover:bg-brand-50/50 hover:text-brand-700 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800/80 dark:text-gray-200 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10 dark:hover:text-brand-300"
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
