import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { AiWorkflowDto, AiWorkflowFieldDescriptor, AiWorkflowStepDto } from '../../api/aiAssistant';
import { useTranslation } from '../../lib/i18n/context';

interface WorkflowCardProps {
  workflow: AiWorkflowDto;
  busy?: boolean;
  onUpdateInputs: (workflowId: string, inputs: Record<string, any>, expectedVersion?: number) => Promise<AiWorkflowDto | null>;
  onApprove: (workflow: AiWorkflowDto) => Promise<AiWorkflowDto | null>;
  onExecute: (workflowId: string) => Promise<AiWorkflowDto | null>;
  onRetry: (workflowId: string) => Promise<AiWorkflowDto | null>;
  onCancel: (workflowId: string) => Promise<AiWorkflowDto | null>;
}

const STATUS_BADGE: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  awaiting_information: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-300',
  ready_for_review: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300',
  awaiting_approval: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200',
  running: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  blocked: 'bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-300',
  partially_completed: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-300',
  completed: 'bg-success-50 text-success-700 dark:bg-success-500/15 dark:text-success-300',
  failed: 'bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-300',
  cancelled: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',
};

const STEP_BORDER: Record<string, string> = {
  completed: 'border-l-4 border-l-success-500 border-gray-200 dark:border-gray-800',
  running: 'border-l-4 border-l-indigo-500 border-indigo-200 dark:border-indigo-500/40',
  awaiting_approval: 'border-l-4 border-l-amber-500 border-amber-200 dark:border-amber-500/40',
  blocked: 'border-l-4 border-l-error-500 border-error-200 dark:border-error-500/40',
  failed: 'border-l-4 border-l-error-500 border-error-200 dark:border-error-500/40',
  pending: 'border-l-4 border-l-gray-300 border-gray-200 dark:border-l-gray-700 dark:border-gray-800',
};

function getEntityRoute(entityType?: string | null, entityId?: string | null): string | null {
  if (!entityType || !entityId) return null;
  if (entityType === 'departure') return `/departures/${entityId}`;
  if (entityType === 'package') return `/packages/${entityId}`;
  if (entityType === 'reservation') return `/reservations/${entityId}`;
  if (entityType === 'customer') return `/customers/${entityId}`;
  if (entityType === 'quotation') return `/quotations/${entityId}`;
  if (entityType === 'inquiry') return '/inquiries';
  return null;
}

export default function WorkflowCard({
  workflow,
  busy = false,
  onUpdateInputs,
  onApprove,
  onExecute,
  onRetry,
  onCancel,
}: WorkflowCardProps) {
  const t = useTranslation();
  const isEn = t.executiveSignals?.askAiLink === 'Ask Travline AI';
  const wCopy = (t.aiWorkflows || {}) as Record<string, any>;
  const statuses = (wCopy.statuses || {}) as Record<string, string>;
  const stepTypes = (wCopy.stepTypes || {}) as Record<string, string>;
  const stepStatuses = (wCopy.stepStatuses || {}) as Record<string, string>;
  const templateNames = (wCopy.templates || {}) as Record<string, string>;

  const [editing, setEditing] = useState(workflow.status === 'awaiting_information');
  const [draftInputs, setDraftInputs] = useState<Record<string, any>>(workflow.inputs_json || {});
  const [expandedStepKey, setExpandedStepKey] = useState<string | null>(workflow.steps?.[0]?.step_key || null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setDraftInputs(workflow.inputs_json || {});
  }, [workflow.id, workflow.proposal_version, workflow.inputs_json]);

  const totalSteps = workflow.steps?.length || 0;
  const completedSteps = (workflow.steps || []).filter((s) => s.status === 'completed').length;
  const progressPct = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;

  const isTerminal = workflow.status === 'completed' || workflow.status === 'cancelled';
  const canEdit = !isTerminal && workflow.status !== 'running';
  const needsApproval = Boolean(workflow.requiresApproval && !workflow.approvedForCurrentVersion);
  const canApprove =
    !isTerminal &&
    workflow.status !== 'running' &&
    workflow.status !== 'awaiting_information' &&
    (workflow.missing_fields?.length || 0) === 0 &&
    needsApproval;
  const canExecute =
    !isTerminal &&
    workflow.status !== 'running' &&
    workflow.status !== 'awaiting_information' &&
    (workflow.missing_fields?.length || 0) === 0 &&
    !needsApproval &&
    ['ready_for_review', 'awaiting_approval', 'draft'].includes(workflow.status);
  const canRetry = ['failed', 'partially_completed', 'blocked'].includes(workflow.status);

  const entityRoute = getEntityRoute(workflow.entity_type, workflow.entity_id);
  const editableFields: AiWorkflowFieldDescriptor[] = workflow.templateMeta?.editableFields || [];
  const createdEntities = Array.isArray(workflow.result_summary?.createdEntities)
    ? (workflow.result_summary.createdEntities as Array<{ stepKey: string; entityType: string; entityId: string; route: string }>)
    : [];

  const handleSaveInputs = async () => {
    setErrorMsg(null);
    try {
      await onUpdateInputs(workflow.id, draftInputs, workflow.version);
      setEditing(false);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || err?.message || 'Failed to update workflow inputs');
    }
  };

  const handleAction = async (fn: () => Promise<AiWorkflowDto | null>) => {
    setErrorMsg(null);
    try {
      await fn();
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || err?.message || 'Workflow action failed');
    }
  };

  const copyText = (key: string, text: string) => {
    if (navigator?.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
  };

  const renderStepOutput = (step: AiWorkflowStepDto) => {
    const out = step.output_payload;
    if (!out) return null;

    return (
      <div className="mt-2 space-y-2 rounded-lg border border-gray-200/80 bg-gray-50/70 p-2.5 text-xs dark:border-gray-800 dark:bg-gray-950/60">
        {out.route && out.entityId && (
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-gray-700 dark:text-gray-200">
              {out.entityType}: {out.record?.name || out.record?.reference || out.record?.full_name || out.entityId}
            </span>
            <Link to={out.route} className="font-semibold text-brand-600 hover:underline dark:text-brand-400">
              {wCopy.openRecord || 'Open'} →
            </Link>
          </div>
        )}

        {Array.isArray(out.operationalLinks) && out.operationalLinks.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {out.operationalLinks.map((lnk: { label: string; route: string }) => (
              <Link
                key={lnk.route}
                to={lnk.route}
                className="rounded border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-medium text-brand-600 hover:underline dark:border-gray-700 dark:bg-gray-900 dark:text-brand-400"
              >
                {lnk.label}
              </Link>
            ))}
          </div>
        )}

        {out.totalsByCurrency && (
          <div className="space-y-1 text-[11px] text-gray-700 dark:text-gray-300">
            {Object.entries(out.totalsByCurrency as Record<string, Record<string, number>>).map(([bucket, curMap]) => {
              const entries = Object.entries(curMap || {});
              if (entries.length === 0) return null;
              return (
                <div key={bucket} className="flex flex-wrap gap-2">
                  <span className="font-semibold">{bucket}:</span>
                  <span>{entries.map(([c, amt]) => `${Number(amt).toFixed(2)} ${c}`).join(' · ')}</span>
                </div>
              );
            })}
          </div>
        )}

        {out.paymentsByCurrency && (
          <div className="space-y-1 text-[11px] text-gray-700 dark:text-gray-300">
            {Object.entries(out.paymentsByCurrency as Record<string, Record<string, number>>).map(([bucket, curMap]) => (
              <div key={bucket} className="flex flex-wrap gap-2">
                <span className="font-semibold">{bucket}:</span>
                <span>
                  {Object.keys(curMap || {}).length > 0
                    ? Object.entries(curMap).map(([c, amt]) => `${Number(amt).toFixed(2)} ${c}`).join(' · ')
                    : '—'}
                </span>
              </div>
            ))}
          </div>
        )}

        {typeof out.draftMessage === 'string' && out.draftMessage && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                {wCopy.manualSendBadge || 'Manual send only — never auto-sent'}
              </span>
              <button
                type="button"
                onClick={() => copyText(step.step_key, out.draftMessage)}
                className="text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-400"
              >
                {copiedKey === step.step_key ? wCopy.copied || 'Copied' : wCopy.copyDraft || 'Copy Draft'}
              </button>
            </div>
            <pre className="whitespace-pre-wrap rounded border border-gray-200 bg-white p-2 font-sans text-[11px] text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200">
              {out.draftMessage}
            </pre>
          </div>
        )}

        {Array.isArray(out.drafts) && out.drafts.length > 0 && (
          <div className="space-y-2">
            <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
              {wCopy.manualSendBadge || 'Manual send only — never auto-sent'}
            </span>
            {out.drafts.map((d: any, idx: number) => (
              <div key={`${d.reservationId}-${idx}`} className="rounded border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-900">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <Link to={d.route} className="font-semibold text-gray-800 hover:underline dark:text-gray-100">
                    {d.customerName} ({Number(d.balanceDue).toFixed(2)} {d.currency})
                  </Link>
                  <button
                    type="button"
                    onClick={() => copyText(`${step.step_key}-${idx}`, d.message)}
                    className="text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-400"
                  >
                    {copiedKey === `${step.step_key}-${idx}` ? wCopy.copied || 'Copied' : wCopy.copyDraft || 'Copy Draft'}
                  </button>
                </div>
                <p className="whitespace-pre-wrap text-[11px] text-gray-600 dark:text-gray-300">{d.message}</p>
              </div>
            ))}
          </div>
        )}

        {typeof out.narrative === 'string' && out.narrative && (
          <p className="text-[11px] text-gray-700 dark:text-gray-200">{out.narrative}</p>
        )}

        {typeof out.bookingPolicyNote === 'string' && (
          <p className="text-[11px] text-gray-600 dark:text-gray-300">
            {out.bookingPolicyNote} · {isEn ? 'Remaining capacity' : 'Preostali kapacitet'}: {out.remainingSeats}/{out.capacity}
          </p>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid={`workflow-card-${workflow.template_key}`}
      className="@container/ai-card rounded-xl border border-brand-200/80 bg-white p-4 shadow-xs dark:border-brand-500/30 dark:bg-gray-900"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-brand-600 dark:text-brand-400">
              {templateNames[workflow.template_key] || workflow.template_key}
            </span>
            <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-600 dark:bg-gray-800 dark:text-gray-300">
              v{workflow.proposal_version}
            </span>
            <span
              data-testid="workflow-status-badge"
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[workflow.status] || STATUS_BADGE.draft}`}
            >
              {statuses[workflow.status] || workflow.status}
            </span>
          </div>
          <h4 className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">{workflow.title}</h4>
        </div>

        <div className="flex items-center gap-2">
          {entityRoute && (
            <Link to={entityRoute} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400">
              {wCopy.openRecord || 'Open'} →
            </Link>
          )}
          {canEdit && editableFields.length > 0 && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              {editing ? wCopy.cancelEdit || 'Close' : wCopy.editInputs || 'Edit Parameters'}
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="mt-3">
        <div className="mb-1 flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400">
          <span>
            {completedSteps}/{totalSteps} {isEn ? 'steps completed' : 'koraka završeno'}
          </span>
          <span>{progressPct}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
          <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${progressPct}%` }} />
        </div>
      </div>

      {/* Status Notices */}
      {workflow.missing_fields && workflow.missing_fields.length > 0 && (
        <div className="mt-3 rounded-lg border border-warning-200 bg-warning-50/70 px-3 py-2 text-xs text-warning-800 dark:border-warning-500/30 dark:bg-warning-500/10 dark:text-warning-200">
          <span className="font-semibold">{wCopy.missingFieldsNotice || 'Complete required fields before approving:'}</span>{' '}
          {workflow.missing_fields.join(', ')}
        </div>
      )}

      {workflow.requiresApproval && !isTerminal && (
        <div
          className={`mt-2.5 rounded-lg border px-3 py-2 text-xs ${
            workflow.approvedForCurrentVersion
              ? 'border-success-200 bg-success-50/70 text-success-800 dark:border-success-500/30 dark:bg-success-500/10 dark:text-success-200'
              : 'border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200'
          }`}
        >
          {workflow.approvedForCurrentVersion
            ? `${wCopy.approvedBadge || 'Approved for current version'} (v${workflow.proposal_version})`
            : wCopy.approvalRequiredNotice || 'Explicit human approval is required before executing business writes.'}
        </div>
      )}

      {/* Editable Inputs Form */}
      {editing && editableFields.length > 0 && (
        <div className="mt-3 space-y-2.5 rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-950/60">
          <div className="grid grid-cols-1 gap-2.5 @[500px]/ai-card:grid-cols-2">
            {editableFields.map((f) => {
              const label = isEn ? f.labelEn : f.labelBs;
              const val = draftInputs[f.key] ?? '';
              const fieldId = `wf-${workflow.id}-${f.key}`;
              return (
                <div key={f.key} className={f.type === 'textarea' ? 'col-span-full' : ''}>
                  <label htmlFor={fieldId} className="mb-1 block text-[11px] font-medium text-gray-700 dark:text-gray-300">
                    {label}
                    {f.required ? ' *' : ''}
                  </label>
                  {f.type === 'select' ? (
                    <select
                      id={fieldId}
                      value={String(val)}
                      onChange={(e) => setDraftInputs((p) => ({ ...p, [f.key]: e.target.value }))}
                      className="w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                    >
                      {(f.options || []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : f.type === 'boolean' ? (
                    <label className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
                      <input
                        id={fieldId}
                        type="checkbox"
                        checked={Boolean(draftInputs[f.key])}
                        onChange={(e) => setDraftInputs((p) => ({ ...p, [f.key]: e.target.checked }))}
                        className="rounded border-gray-300"
                      />
                      <span>{label}</span>
                    </label>
                  ) : f.type === 'textarea' ? (
                    <textarea
                      id={fieldId}
                      rows={2}
                      value={String(val)}
                      onChange={(e) => setDraftInputs((p) => ({ ...p, [f.key]: e.target.value }))}
                      className="w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                    />
                  ) : (
                    <input
                      id={fieldId}
                      type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                      value={String(val)}
                      onChange={(e) => setDraftInputs((p) => ({ ...p, [f.key]: e.target.value }))}
                      className="w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                    />
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveInputs()}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {wCopy.saveInputs || 'Save & Re-validate'}
            </button>
          </div>
        </div>
      )}

      {/* Steps List */}
      <div className="mt-3 space-y-2">
        {(workflow.steps || []).map((step) => {
          const isOpen = expandedStepKey === step.step_key;
          return (
            <div
              key={step.id}
              className={`rounded-lg border px-3 py-2 ${STEP_BORDER[step.status] || STEP_BORDER.pending}`}
            >
              <button
                type="button"
                onClick={() => setExpandedStepKey(isOpen ? null : step.step_key)}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-gray-400">#{step.step_order}</span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">{step.title}</span>
                    <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                      {stepTypes[step.step_type] || step.step_type}
                    </span>
                  </div>
                  {Array.isArray(step.depends_on) && step.depends_on.length > 0 && (
                    <span className="text-[10px] text-gray-400">
                      {wCopy.dependsOn || 'Depends on'}: {step.depends_on.join(', ')}
                    </span>
                  )}
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[step.status] || STATUS_BADGE.draft}`}>
                  {stepStatuses[step.status] || step.status}
                </span>
              </button>

              {step.error_message && (
                <p className="mt-1.5 text-xs text-error-600 dark:text-error-400">{step.error_message}</p>
              )}

              {isOpen && renderStepOutput(step)}
            </div>
          );
        })}
      </div>

      {createdEntities.length > 0 && (
        <div className="mt-3 rounded-lg border border-success-200 bg-success-50/70 p-2.5 text-xs dark:border-success-500/30 dark:bg-success-500/10">
          <p className="mb-1 font-semibold text-success-800 dark:text-success-200">{wCopy.createdRecords || 'Created Records'}:</p>
          <div className="flex flex-wrap gap-2">
            {createdEntities.map((ent) => (
              <Link
                key={`${ent.stepKey}-${ent.entityId}`}
                to={ent.route}
                className="font-semibold text-brand-600 hover:underline dark:text-brand-400"
              >
                {ent.entityType} ({ent.entityId.slice(0, 8)}) →
              </Link>
            ))}
          </div>
        </div>
      )}

      {errorMsg && (
        <p role="alert" className="mt-2.5 text-xs font-medium text-error-600 dark:text-error-400">
          {errorMsg}
        </p>
      )}

      {/* Action Buttons */}
      {!isTerminal && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
          <div className="flex flex-wrap items-center gap-2">
            {canApprove && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(() => onApprove(workflow))}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {wCopy.approveBtn || 'Approve Plan'}
              </button>
            )}
            {canExecute && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(() => onExecute(workflow.id))}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {wCopy.executeBtn || 'Execute Workflow'}
              </button>
            )}
            {canRetry && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(() => onRetry(workflow.id))}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {wCopy.retryBtn || 'Retry Failed Steps'}
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={busy || workflow.status === 'running'}
            onClick={() => void handleAction(() => onCancel(workflow.id))}
            className="text-xs font-medium text-gray-500 hover:text-error-600 disabled:opacity-50 dark:text-gray-400 dark:hover:text-error-400"
          >
            {wCopy.cancelBtn || 'Cancel Workflow'}
          </button>
        </div>
      )}
    </div>
  );
}
