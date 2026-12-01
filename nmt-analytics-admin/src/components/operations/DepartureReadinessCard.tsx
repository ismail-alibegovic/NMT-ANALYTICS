import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { DepartureReadinessReportDto } from '../../api/aiAssistant';
import { useOptionalGlobalAi } from '../../context/GlobalAiBridge';
import { useTranslation } from '../../lib/i18n/context';

interface DepartureReadinessCardProps {
  departureId: string;
}

const OVERALL_STYLE: Record<DepartureReadinessReportDto['overallStatus'], string> = {
  ready: 'border-success-200 bg-success-50 text-success-700 dark:border-success-500/30 dark:bg-success-500/15 dark:text-success-300',
  attention_needed: 'border-warning-200 bg-warning-50 text-warning-700 dark:border-warning-500/30 dark:bg-warning-500/15 dark:text-warning-300',
  not_ready: 'border-error-200 bg-error-50 text-error-700 dark:border-error-500/30 dark:bg-error-500/15 dark:text-error-300',
  cancelled: 'border-gray-200 bg-gray-100 text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300',
  completed: 'border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/15 dark:text-brand-300',
};

const CHECK_BADGE: Record<string, string> = {
  passed: 'bg-success-50 text-success-700 dark:bg-success-500/15 dark:text-success-300',
  warning: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-300',
  blocked: 'bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-300',
  not_applicable: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',
};

export default function DepartureReadinessCard({ departureId }: DepartureReadinessCardProps) {
  const t = useTranslation();
  const lang = t.executiveSignals?.askAiLink === 'Ask Travline AI' ? 'en' : 'bs';
  const ai = useOptionalGlobalAi();
  const [report, setReport] = useState<DepartureReadinessReportDto | null>(null);
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    if (!departureId) return;
    let active = true;
    import('../../api/aiAssistant')
      .then(({ getDepartureReadiness }) => getDepartureReadiness(departureId))
      .then((res) => {
        if (active && res?.departureId) setReport(res);
      })
      .catch(() => {
        // Non-blocking operational readiness panel
      });
    return () => {
      active = false;
    };
  }, [departureId]);

  if (!report) return null;

  const rCopy = (t.departureReadiness || {}) as Record<string, any>;
  const statuses = (rCopy.statuses || {}) as Record<string, string>;
  const checkStates = (rCopy.checkStates || {}) as Record<string, string>;
  const checkLabels = (rCopy.checks || {}) as Record<string, string>;

  const applicableChecks = report.checks.filter((c) => c.applicable);
  const nonApplicableChecks = report.checks.filter((c) => !c.applicable);

  return (
    <section
      data-testid="departure-readiness-checklist"
      className="mb-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-xs dark:border-gray-800 dark:bg-white/[0.03]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">
              {rCopy.title || 'Departure Readiness Checklist'}
            </h2>
            <span
              data-testid="departure-readiness-status-badge"
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                OVERALL_STYLE[report.overallStatus] || OVERALL_STYLE.attention_needed
              }`}
            >
              {statuses[report.overallStatus] || report.overallStatus}
            </span>
            <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {report.readinessPercent}% ({report.passedChecksCount}/{report.applicableCount}{' '}
              {rCopy.applicableLabel || 'applicable checks passed'})
            </span>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            {rCopy.subtitle || 'Calculated from applicable operational and booking rules only'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {ai?.canUseAi && (
            <>
              <button
                type="button"
                onClick={() =>
                  void ai.startWorkflow({
                    templateKey: 'departure_preparation',
                    inputs: { departureId },
                    entityType: 'departure',
                    entityId: departureId,
                    openPanel: true,
                  })
                }
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
              >
                {(t as any).aiWorkflows?.prepareDepartureBtn || 'Prepare Departure Workflow'}
              </button>
              <button
                type="button"
                onClick={() =>
                  void ai.sendMessage(
                    lang === 'en'
                      ? 'Review this departure readiness checklist, highlight remaining required blockers, and suggest concrete next steps.'
                      : 'Pregledaj listu spremnosti ovog polaska, istakni obavezne blokere i predloži naredne korake.',
                    { openPanel: true },
                  )
                }
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
              >
                {rCopy.askAiSummary || 'Review blockers with AI'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            {expanded ? '−' : '+'}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-4 space-y-2">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {applicableChecks.map((check) => (
              <div
                key={check.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-gray-200/80 px-3.5 py-2.5 dark:border-gray-800"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {checkLabels[check.id] || check.id}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${CHECK_BADGE[check.status] || CHECK_BADGE.warning}`}>
                      {checkStates[check.status] || check.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{check.summary}</p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    to={check.actionRoute}
                    className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                  >
                    {rCopy.openTab || 'Open'}
                  </Link>
                </div>
              </div>
            ))}
          </div>

          {nonApplicableChecks.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-gray-400 dark:text-gray-500">
              <span>{checkStates.not_applicable || 'Not applicable'}:</span>
              {nonApplicableChecks.map((check) => (
                <span
                  key={check.id}
                  className="rounded border border-gray-200/80 px-2 py-0.5 dark:border-gray-800"
                >
                  {checkLabels[check.id] || check.id}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
