import { useEffect, useMemo, useState } from 'react';
import type { AiWorkflowDto } from '../../api/aiAssistant';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import { useTranslation } from '../../lib/i18n/context';

export default function ActiveWorkflowsCard() {
  const t = useTranslation();
  const ai = useOptionalGlobalAi();
  const [fetchedWorkflows, setFetchedWorkflows] = useState<AiWorkflowDto[]>([]);

  useEffect(() => {
    if (!ai?.canUseAi) return;
    let active = true;
    import('../../api/aiAssistant')
      .then(({ listAiWorkflows }) => listAiWorkflows({ limit: 5 }))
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

  const workflows = useMemo(() => {
    const merged = new Map<string, AiWorkflowDto>();
    for (const w of fetchedWorkflows) merged.set(w.id, w);
    if (ai?.workflowsById) {
      for (const w of ai.workflowsById.values()) merged.set(w.id, w);
    }
    return Array.from(merged.values())
      .filter((w) => w.status !== 'cancelled')
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }, [fetchedWorkflows, ai?.workflowsById]);

  if (!ai?.canUseAi || workflows.length === 0) return null;

  const wCopy = (t.aiWorkflows || {}) as Record<string, any>;
  const statuses = (wCopy.statuses || {}) as Record<string, string>;

  return (
    <section
      data-testid="active-workflows-strip"
      className="mb-6 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-white/[0.03]"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
            {wCopy.activeSectionTitle || 'Active Business Workflows'}
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {wCopy.activeSectionSubtitle || 'Resume multi-step preparations, approvals, or follow-ups in one click'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
        {workflows.slice(0, 3).map((wf) => (
          <div
            key={wf.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 px-3 py-2.5 dark:border-gray-800"
          >
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-gray-900 dark:text-white">{wf.title}</p>
              <span className="text-[11px] text-gray-500 dark:text-gray-400">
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
    </section>
  );
}
