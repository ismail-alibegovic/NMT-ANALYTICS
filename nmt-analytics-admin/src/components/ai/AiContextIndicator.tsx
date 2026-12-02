import { useT } from '../../lib/i18n/context';
import type { AiPageContext } from '../../api/aiAssistant';

interface AiContextIndicatorProps {
  pageContext: AiPageContext;
  compact?: boolean;
}

export default function AiContextIndicator({ pageContext, compact = false }: AiContextIndicatorProps) {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const modules = (a.modules || {}) as Record<string, string>;
  const moduleLabel = modules[pageContext.module] || pageContext.module;

  const entityBadge = pageContext.entityLabel
    ? pageContext.entityLabel
    : pageContext.selectedEntityIds && pageContext.selectedEntityIds.length > 0
    ? `${pageContext.selectedEntityIds.length} selected`
    : null;

  return (
    <div
      data-testid="ai-context-indicator"
      className={`inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-600 dark:border-gray-700 dark:bg-gray-800/80 dark:text-gray-300 ${
        compact ? 'max-w-[210px]' : 'max-w-full'
      }`}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-brand-500" />
      {!compact && <span className="text-gray-400 dark:text-gray-500">{a.contextLabel}:</span>}
      <span className="truncate font-semibold text-gray-800 dark:text-gray-100">{moduleLabel}</span>
      {entityBadge && (
        <>
          <span className="text-gray-400">·</span>
          <span className="truncate text-brand-600 dark:text-brand-400">{entityBadge}</span>
        </>
      )}
    </div>
  );
}
