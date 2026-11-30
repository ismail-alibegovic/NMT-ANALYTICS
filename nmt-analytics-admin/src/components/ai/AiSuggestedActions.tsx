import { useApp } from '../../context/AppContext';
import { useT } from '../../lib/i18n/context';
import { getModuleSuggestedPrompts } from '../../lib/aiContextResolver';
import type { AiPageContext } from '../../api/aiAssistant';

interface AiSuggestedActionsProps {
  pageContext: AiPageContext;
  disabled?: boolean;
  onSelect: (prompt: string) => void;
  compact?: boolean;
}

export default function AiSuggestedActions({ pageContext, disabled = false, onSelect, compact = false }: AiSuggestedActionsProps) {
  const { userContext } = useApp();
  const { lang } = useT();
  const prompts = getModuleSuggestedPrompts(
    pageContext.module,
    pageContext.entityType,
    userContext?.role,
    lang === 'en' ? 'en' : 'bs',
  );

  if (prompts.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {(compact ? prompts.slice(0, 3) : prompts).map((item) => (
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
