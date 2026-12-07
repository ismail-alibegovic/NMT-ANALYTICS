import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import Badge from '../ui/badge/Badge';
import Button from '../ui/button/Button';
import { useT } from '../../lib/i18n/context';
import type { AiActionProposalDto } from '../../api/aiAssistant';
import {
  AI_ACTION_SCHEMAS,
  computeClientDurationDays,
  validateProposalClient,
} from '../../lib/aiActionSchemas';

export interface OrgPackageOption {
  id: string;
  name: string;
  destination: string;
}

interface ProposalCardProps {
  proposal: AiActionProposalDto;
  payload: Record<string, any>;
  busy?: boolean;
  showDiagnostics?: boolean;
  packages?: OrgPackageOption[];
  suggestedFields?: string[];
  onChangePayload: (next: Record<string, any>) => void;
  onConfirm: (proposal: AiActionProposalDto, payload: Record<string, any>) => void;
  onReject: (proposal: AiActionProposalDto) => void;
}

export default function ProposalCard({
  proposal,
  payload,
  busy = false,
  showDiagnostics = false,
  packages = [],
  suggestedFields = [],
  onChangePayload,
  onConfirm,
  onReject,
}: ProposalCardProps) {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const fieldLabels = useMemo(() => (a.fieldLabels || {}) as Record<string, string>, [a.fieldLabels]);
  const optionLabels = useMemo(() => (a.optionLabels || {}) as Record<string, string>, [a.optionLabels]);
  const validationMsgs = useMemo(
    () =>
      a.validation || {
        required: 'Required field',
        positiveNumber: 'Must be at least 1',
        nonNegativeNumber: 'Must be 0 or greater',
        invalidDateRange: 'End date must be on or after start date',
        invalidEmail: 'Enter a valid email address',
        itemsRequired: 'Add at least one line item',
        itemTitleRequired: 'Each item requires title, quantity > 0, and net price >= 0',
      },
    [a.validation],
  );

  const [showRawJson, setShowRawJson] = useState(false);
  const [rawJsonText, setRawJsonText] = useState(() => JSON.stringify(payload, null, 2));
  const [rawJsonError, setRawJsonError] = useState<string | null>(null);

  const isDraft = proposal.status === 'draft';
  const fields = useMemo(() => AI_ACTION_SCHEMAS[proposal.action_type] || [], [proposal.action_type]);
  const suggestedSet = new Set(suggestedFields);

  const validation = useMemo(
    () => validateProposalClient(proposal.action_type, payload, validationMsgs),
    [proposal.action_type, payload, validationMsgs],
  );

  const handleFieldChange = (key: string, rawVal: string, type: string) => {
    const next = { ...payload };
    if (rawVal === '') {
      next[key] = null;
    } else if (type === 'number') {
      const n = Number(rawVal);
      next[key] = Number.isNaN(n) ? null : n;
    } else {
      next[key] = rawVal;
    }

    // Recalculate durationDays automatically when startDate/endDate change on package drafts
    if (proposal.action_type === 'create_package_draft' && (key === 'startDate' || key === 'endDate')) {
      const computed = computeClientDurationDays(
        key === 'startDate' ? (rawVal || null) : payload.startDate,
        key === 'endDate' ? (rawVal || null) : payload.endDate,
      );
      if (computed !== null) {
        next.durationDays = computed;
      }
    }

    if (proposal.action_type === 'create_departure_draft' && key === 'packageId') {
      const pkg = packages.find((p) => p.id === rawVal);
      if (pkg) next.packageName = pkg.name;
    }

    setRawJsonText(JSON.stringify(next, null, 2));
    setRawJsonError(null);
    onChangePayload(next);
  };

  const handleQuotationItemChange = (idx: number, key: string, value: string, isNumeric = false) => {
    const items = Array.isArray(payload.items) ? [...payload.items] : [];
    const current = { ...(items[idx] || { title: '', quantity: 1, netUnitPrice: 0, markupPercent: 0 }) };
    current[key] = isNumeric ? (value === '' ? 0 : Number(value)) : value;
    items[idx] = current;
    const next = { ...payload, items };
    setRawJsonText(JSON.stringify(next, null, 2));
    onChangePayload(next);
  };

  const addQuotationItem = () => {
    const items = Array.isArray(payload.items) ? [...payload.items] : [];
    items.push({ title: '', quantity: 1, netUnitPrice: 0, markupPercent: 10 });
    const next = { ...payload, items };
    setRawJsonText(JSON.stringify(next, null, 2));
    onChangePayload(next);
  };

  const removeQuotationItem = (idx: number) => {
    const items = Array.isArray(payload.items) ? [...payload.items] : [];
    items.splice(idx, 1);
    const next = { ...payload, items };
    setRawJsonText(JSON.stringify(next, null, 2));
    onChangePayload(next);
  };

  const quotationTotals = useMemo(() => {
    if (proposal.action_type !== 'create_quotation_draft') return null;
    const items = Array.isArray(payload.items) ? payload.items : [];
    const net = items.reduce((s: number, it: any) => s + Number(it.quantity || 0) * Number(it.netUnitPrice || 0), 0);
    const sell = items.reduce(
      (s: number, it: any) => s + Number(it.quantity || 0) * Number(it.netUnitPrice || 0) * (1 + Number(it.markupPercent || 0) / 100),
      0,
    );
    return { net: net.toFixed(2), sell: sell.toFixed(2), margin: (sell - net).toFixed(2) };
  }, [proposal.action_type, payload.items]);

  const actionTitle = a.actionTypes?.[proposal.action_type] || proposal.action_type;
  const badgeColor = proposal.status === 'executed' ? 'success' : proposal.status === 'rejected' ? 'error' : 'warning';
  const badgeText = proposal.status === 'executed' ? a.executedBadge : proposal.status === 'rejected' ? a.rejectedBadge : a.draftBadge;

  const isExecuted = proposal.status === 'executed';
  const createdRecordName = String(
    payload?.name ||
      payload?.title ||
      payload?.fullName ||
      payload?.contactName ||
      payload?.packageName ||
      proposal.execution_result?.entityId ||
      '',
  ).trim();

  const summaryItems = useMemo(() => {
    const items: Array<{ label: string; value: string }> = [];
    for (const f of fields) {
      if (f.key === 'items') {
        const lineCount = Array.isArray(payload?.items) ? payload.items.length : 0;
        if (lineCount > 0) {
          items.push({ label: fieldLabels[f.key] || f.key, value: `${lineCount}` });
        }
        continue;
      }
      const v = payload?.[f.key];
      if (v === null || v === undefined || String(v).trim() === '') continue;
      let display = String(v);
      if (f.key === 'packageId') {
        const pkg = packages.find((p) => p.id === display);
        if (pkg) display = `${pkg.name} (${pkg.destination})`;
      } else if (f.options) {
        const matched = f.options.find((o) => o.value === display);
        if (matched?.labelKey) display = optionLabels[matched.labelKey] || display;
      }
      items.push({ label: fieldLabels[f.key] || f.key, value: display });
    }
    return items.slice(0, 6);
  }, [fields, payload, packages, fieldLabels, optionLabels]);

  const calendarDaysCount = useMemo(() => {
    if (proposal.action_type !== 'create_package_draft') return null;
    const elapsed = computeClientDurationDays(payload?.startDate, payload?.endDate);
    if (elapsed === null) return null;
    return { nights: elapsed, days: elapsed + 1 };
  }, [proposal.action_type, payload?.startDate, payload?.endDate]);

  return (
    <div
      data-testid={`proposal-card-${proposal.id}`}
      className="@container/ai-card rounded-xl border border-gray-200 bg-white p-4 shadow-xs space-y-3.5 dark:border-gray-800 dark:bg-gray-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2.5 dark:border-gray-800">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-gray-900 dark:text-white">{actionTitle}</span>
          <Badge size="sm" color={badgeColor}>{badgeText}</Badge>
          {isDraft && !validation.isValid && (
            <Badge size="sm" color="warning">
              {a.missingFieldsWarning} ({validation.missingFields.map((k) => fieldLabels[k] || k).join(', ')})
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-3">
          {showDiagnostics && isDraft && (
            <button
              type="button"
              onClick={() => {
                setRawJsonText(JSON.stringify(payload, null, 2));
                setShowRawJson((v) => !v);
              }}
              className="text-xs font-medium text-gray-500 hover:underline dark:text-gray-400"
            >
              {showRawJson ? a.structuredFormLabel : a.toggleJsonEditor}
            </button>
          )}
          {proposal.execution_result?.route && (
            <Link
              to={proposal.execution_result.route}
              className="inline-flex items-center rounded-md bg-success-50 px-2.5 py-1 text-xs font-semibold text-success-700 hover:bg-success-100 hover:underline dark:bg-success-500/15 dark:text-success-300"
            >
              {a.openCreatedRecord} →
            </Link>
          )}
        </div>
      </div>

      {isExecuted ? (
        <div
          data-testid="proposal-executed-summary"
          className="space-y-3 rounded-lg border border-success-200 bg-success-50/50 p-3 dark:border-success-500/30 dark:bg-success-500/10"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              {createdRecordName && (
                <p className="text-sm font-semibold text-gray-900 dark:text-white">{createdRecordName}</p>
              )}
              <p className="text-xs text-gray-600 dark:text-gray-300">
                {a.executedSummaryNote || 'Saved record summary.'}
              </p>
            </div>
          </div>
          {summaryItems.length > 0 && (
            <dl className="grid grid-cols-1 gap-2 @[420px]/ai-card:grid-cols-2 @[680px]/ai-card:grid-cols-3 text-xs">
              {summaryItems.map((item) => (
                <div
                  key={item.label}
                  className="rounded-lg border border-gray-200/70 bg-white/90 px-2.5 py-1.5 dark:border-gray-800 dark:bg-gray-900/80"
                >
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    {item.label}
                  </dt>
                  <dd className="truncate font-semibold text-gray-900 dark:text-gray-100">{item.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      ) : showRawJson ? (
        <div className="space-y-2">
          <textarea
            rows={7}
            disabled={!isDraft}
            value={rawJsonText}
            onChange={(e) => {
              const val = e.target.value;
              setRawJsonText(val);
              try {
                const parsed = JSON.parse(val);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  setRawJsonError(null);
                  onChangePayload(parsed);
                } else {
                  setRawJsonError(a.invalidJsonError);
                }
              } catch {
                setRawJsonError(a.invalidJsonError);
              }
            }}
            className="w-full rounded-lg border border-gray-200 bg-gray-50 p-2.5 font-mono text-xs text-gray-800 dark:border-gray-800 dark:bg-gray-950 dark:text-gray-200"
          />
          {rawJsonError && <p className="text-xs text-error-600 dark:text-error-400">{rawJsonError}</p>}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 @[480px]/ai-card:grid-cols-2 @[740px]/ai-card:grid-cols-3">
          {fields.map((f) => {
            const label = fieldLabels[f.key] || f.key;
            const err = isDraft ? validation.fieldErrors[f.key] : undefined;
            const val = payload?.[f.key];
            const displayVal = val === null || val === undefined ? '' : String(val);

            if (f.type === 'quotation_items') {
              const items = Array.isArray(val) ? val : [];
              return (
                <div key={f.key} className="col-span-full space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-gray-700 dark:text-gray-300">
                      {label} <span className="text-error-500">*</span>
                    </label>
                    {isDraft && (
                      <Button type="button" variant="outline" size="sm" onClick={addQuotationItem}>
                        + {a.addLineItem || 'Add item'}
                      </Button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {items.map((it: any, idx: number) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          disabled={!isDraft}
                          placeholder={a.itemTitlePlaceholder || 'Service'}
                          value={String(it?.title || '')}
                          onChange={(e) => handleQuotationItemChange(idx, 'title', e.target.value)}
                          className="col-span-5 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                        />
                        <input
                          type="number"
                          min={1}
                          step={1}
                          disabled={!isDraft}
                          aria-label="Quantity"
                          value={it?.quantity ?? 1}
                          onChange={(e) => handleQuotationItemChange(idx, 'quantity', e.target.value, true)}
                          className="col-span-2 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                        />
                        <input
                          type="number"
                          min={0}
                          step={0.01}
                          disabled={!isDraft}
                          aria-label="Net unit price"
                          value={it?.netUnitPrice ?? 0}
                          onChange={(e) => handleQuotationItemChange(idx, 'netUnitPrice', e.target.value, true)}
                          className="col-span-2 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                        />
                        <input
                          type="number"
                          min={0}
                          max={1000}
                          step={0.5}
                          disabled={!isDraft}
                          aria-label="Markup %"
                          value={it?.markupPercent ?? 0}
                          onChange={(e) => handleQuotationItemChange(idx, 'markupPercent', e.target.value, true)}
                          className="col-span-2 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                        />
                        {isDraft && (
                          <button
                            type="button"
                            onClick={() => removeQuotationItem(idx)}
                            className="col-span-1 text-xs font-semibold text-error-600 hover:text-error-700"
                            aria-label="Remove item"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {quotationTotals && (
                    <p className="text-xs font-medium text-gray-600 dark:text-gray-400">
                      Net: {quotationTotals.net} {payload.currency || 'BAM'} · Sell: {quotationTotals.sell} {payload.currency || 'BAM'} · Margin: {quotationTotals.margin} {payload.currency || 'BAM'}
                    </p>
                  )}
                  {err && <p className="text-xs text-error-600 dark:text-error-400">{err}</p>}
                </div>
              );
            }

            return (
              <div key={f.key} className={f.fullWidth ? 'col-span-full' : ''}>
                <label
                  htmlFor={`prop-${proposal.id}-${f.key}`}
                  className="mb-1 flex items-center justify-between text-xs font-medium text-gray-700 dark:text-gray-300"
                >
                  <span>
                    {label}
                    {f.required && <span className="ml-0.5 text-error-500">*</span>}
                  </span>
                  {suggestedSet.has(f.key) && isDraft && (
                    <span className="text-[10px] font-medium text-brand-600 dark:text-brand-400">
                      {a.suggestedLabel || 'Suggested'}
                    </span>
                  )}
                </label>

                {f.type === 'package_select' ? (
                  <select
                    id={`prop-${proposal.id}-${f.key}`}
                    disabled={!isDraft}
                    value={displayVal}
                    onChange={(e) => handleFieldChange(f.key, e.target.value, f.type)}
                    className={`w-full rounded-lg border px-2.5 py-2 text-xs dark:bg-gray-800 dark:text-white ${
                      err
                        ? 'border-amber-500 bg-amber-50/40 dark:border-amber-500/60'
                        : 'border-gray-300 bg-white dark:border-gray-700'
                    }`}
                  >
                    <option value="">{a.selectOptionPlaceholder || '—'}</option>
                    {packages.map((pkg) => (
                      <option key={pkg.id} value={pkg.id}>
                        {pkg.name} ({pkg.destination})
                      </option>
                    ))}
                  </select>
                ) : f.type === 'select' ? (
                  <select
                    id={`prop-${proposal.id}-${f.key}`}
                    disabled={!isDraft}
                    value={displayVal}
                    onChange={(e) => handleFieldChange(f.key, e.target.value, f.type)}
                    className={`w-full rounded-lg border px-2.5 py-2 text-xs dark:bg-gray-800 dark:text-white ${
                      err
                        ? 'border-amber-500 bg-amber-50/40 dark:border-amber-500/60'
                        : 'border-gray-300 bg-white dark:border-gray-700'
                    }`}
                  >
                    {!f.required && <option value="">—</option>}
                    {(f.options || []).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.labelKey ? (optionLabels[opt.labelKey] || opt.value) : opt.value}
                      </option>
                    ))}
                  </select>
                ) : f.type === 'textarea' ? (
                  <textarea
                    id={`prop-${proposal.id}-${f.key}`}
                    rows={2}
                    disabled={!isDraft}
                    value={displayVal}
                    onChange={(e) => handleFieldChange(f.key, e.target.value, f.type)}
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs dark:bg-gray-800 dark:text-white ${
                      err
                        ? 'border-amber-500 bg-amber-50/40 dark:border-amber-500/60'
                        : 'border-gray-300 bg-white dark:border-gray-700'
                    }`}
                  />
                ) : (
                  <input
                    id={`prop-${proposal.id}-${f.key}`}
                    type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                    min={f.min}
                    max={f.max}
                    step={f.step}
                    disabled={!isDraft}
                    value={displayVal}
                    onChange={(e) => handleFieldChange(f.key, e.target.value, f.type)}
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs dark:bg-gray-800 dark:text-white ${
                      err
                        ? 'border-amber-500 bg-amber-50/40 dark:border-amber-500/60'
                        : 'border-gray-300 bg-white dark:border-gray-700'
                    }`}
                  />
                )}

                {f.key === 'durationDays' && calendarDaysCount && (
                  <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                    {calendarDaysCount.nights} {a.nightsLabel || 'nights'} · {calendarDaysCount.days}{' '}
                    {a.calendarDaysLabel || 'calendar days'}
                  </p>
                )}
                {err && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">{err}</p>}
              </div>
            );
          })}
        </div>
      )}

      {isDraft && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
          <Button variant="outline" size="sm" color="error" disabled={busy} onClick={() => onReject(proposal)}>
            {a.rejectButton}
          </Button>
          <Button
            size="sm"
            disabled={busy || !validation.isValid || Boolean(rawJsonError)}
            onClick={() => onConfirm(proposal, payload)}
          >
            {a.confirmExecuteButton}
          </Button>
        </div>
      )}
    </div>
  );
}
