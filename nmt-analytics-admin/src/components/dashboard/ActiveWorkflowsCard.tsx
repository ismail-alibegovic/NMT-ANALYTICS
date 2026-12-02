import { useEffect, useMemo, useState } from 'react';
import type { AiWorkflowDto } from '../../api/aiAssistant';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import { useTranslation } from '../../lib/i18n/context';
import { ChevronDownIcon } from '../../icons';

export default function ActiveWorkflowsCard() {
  const t = useTranslation();
  const ai = useOptionalGlobalAi();
  const [fetchedWorkflows, setFetchedWorkflows] = useState<AiWorkflowDto[]>([]);
  const [showCompleted, setShowCompleted] = useState(false);

  useEffect(() => {
    if (!ai?.canUseAi) return;
    let active = true;
    import('../../api/aiAssistant')
      .then(({ listAiWorkflows }) => listAiWorkflows({ limit: 8 }))
      .then((rows) => {
        if (active) {
          setFetchedWorkflows(rows);
        }
      })
      .catch(() => {
        // Non-blocking compact dashboard strip
      });
    return () => {
      active = false;
    };
  }, [ai?.canUseAi]);

  const { activeWorkflows, completedWorkflows } = useMemo(() => {
    const merged = new Map<string, AiWorkflowDto>();
    for (const w of fetchedWorkflows) merged.set(w.id, w);
    if (ai?.workflowsById) {
      for (const w of ai.workflowsById.values()) merged.set(w.id, w);
    }
    const sorted = Array.from(merged.values())
      .filter((w) => w.status !== 'cancelled')
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    return {
      activeWorkflows: sorted.filter((w) => w.status !== 'completed'),
      completedWorkflows: sorted.filter((w) => w.status === 'completed'),
    };
  }, [fetchedWorkflows, ai?.workflowsById]);

  if (!ai?.canUseAi || (activeWorkflows.length === 0 && completedWorkflows.length === 0)) {
    return null;
  }

  const wCopy = (t.aiWorkflows || {}) as Record<string, any>;
  const statuses = (wCopy.statuses || {}) as Record<string, string>;

  return (
    <section
      data-testid="active-workflows-strip"
      className="mb-6 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-white/[0.03] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
            {wCopy.activeSectionTitle || 'Active Business Workflows'}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {wCopy.activeSectionSubtitle || 'Resume multi-step preparations, approvals, or follow-ups in one click'}
          </p>
        </div>

        {completedWorkflows.length > 0 && (
          <button
            type="button"
            onClick={() => setShowCompleted((v) => !v)}
            aria-expanded={showCompleted}
            data-testid="toggle-completed-workflows-btn"
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            <span>
              {wCopy.completedSectionTitle || 'Recent completed workflows'} ({completedWorkflows.length})
            </span>
            <ChevronDownIcon className={`size-3.5 transition-transform ${showCompleted ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {activeWorkflows.length > 0 ? (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {activeWorkflows.slice(0, 6).map((wf) => (
            <div
              key={wf.id}
              data-testid="active-workflow-item"
              className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 px-3 py-2.5 dark:border-gray-800"
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-gray-900 dark:text-white">{wf.title}</p>
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  {statuses[wf.status] || wf.status} · v{wf.proposal_version}
                </span>
              </div>
              <button
                type="button"
                onClick={() => ai.openExistingWorkflow(wf)}
                className="shrink-0 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-100 dark:border-brand-500/30 dark:bg-brand-500/15 dark:text-brand-300"
              >
                {wCopy.resumeInAi || 'Open Workflow'}
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {wCopy.noActiveWorkflows || 'No active workflows in progress.'}
        </p>
      )}

      {showCompleted && completedWorkflows.length > 0 && (
        <div
          data-testid="completed-workflows-list"
          className="border-t border-gray-100 pt-3 dark:border-gray-800 space-y-2"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
            {wCopy.completedSectionTitle || 'Recent completed workflows'}
          </p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {completedWorkflows.slice(0, 6).map((wf) => (
              <div
                key={wf.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-gray-200/80 bg-gray-50/60 px-3 py-2 dark:border-gray-800 dark:bg-white/[0.02]"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-gray-800 dark:text-gray-200">{wf.title}</p>
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    {statuses[wf.status] || wf.status} · v{wf.proposal_version}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => ai.openExistingWorkflow(wf)}
                  className="shrink-0 rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  {wCopy.resumeInAi || 'Open Workflow'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
