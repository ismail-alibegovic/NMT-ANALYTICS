import { useEffect, useState } from 'react';
import Button from '../ui/button/Button';
import { useT } from '../../lib/i18n/context';
import {
  approveAiDocument,
  deleteAiDocument,
  getAiDocument,
  importAiDocument,
  rejectAiDocument,
  retryAiDocument,
  updateAiDocument,
  type AiDocumentJobDto,
  type BulkPassengerRow,
} from '../../api/aiDocuments';
import { get } from '../../api/client';

interface ReservationOption {
  id: string;
  departure_id?: string;
  reservation_code?: string;
  customer_name?: string;
  package_name?: string;
}

interface DocumentReviewModalProps {
  jobId: string;
  initialJob?: AiDocumentJobDto | null;
  onClose: () => void;
  onJobUpdated: (job: AiDocumentJobDto) => void;
  onJobDeleted: (jobId: string) => void;
  onStartPackageWorkflow?: (job: AiDocumentJobDto) => void;
}

const PASSENGER_FIELD_OPTIONS = [
  { value: '', labelKey: 'ignoreColumn', fallback: 'Ignore column' },
  { value: 'full_name', labelKey: '', fallback: 'Full Name' },
  { value: 'given_names', labelKey: '', fallback: 'Given Names' },
  { value: 'surname', labelKey: '', fallback: 'Surname' },
  { value: 'id_document_number', labelKey: '', fallback: 'Passport / Doc No.' },
  { value: 'id_document_type', labelKey: '', fallback: 'Document Type' },
  { value: 'nationality', labelKey: '', fallback: 'Nationality' },
  { value: 'date_of_birth', labelKey: '', fallback: 'Date of Birth' },
  { value: 'id_document_expiry', labelKey: '', fallback: 'Expiry Date' },
  { value: 'phone', labelKey: '', fallback: 'Phone' },
  { value: 'email', labelKey: '', fallback: 'Email' },
  { value: 'seat_number', labelKey: '', fallback: 'Seat' },
  { value: 'notes', labelKey: '', fallback: 'Notes' },
];

export default function DocumentReviewModal({
  jobId,
  initialJob,
  onClose,
  onJobUpdated,
  onJobDeleted,
  onStartPackageWorkflow,
}: DocumentReviewModalProps) {
  const { t } = useT();
  const d = (t.documentIntelligence || {}) as Record<string, any>;

  const [job, setJob] = useState<AiDocumentJobDto | null>(initialJob || null);
  const [draft, setDraft] = useState<Record<string, any>>(
    initialJob ? { ...(initialJob.editedData || initialJob.extractedData || {}) } : {},
  );
  const [loading, setLoading] = useState(!initialJob);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [showMobilePreview, setShowMobilePreview] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [reservations, setReservations] = useState<ReservationOption[]>([]);

  useEffect(() => {
    let active = true;
    if (!initialJob) setLoading(true);
    setError(null);
    getAiDocument(jobId)
      .then((fresh) => {
        if (!active) return;
        setJob(fresh);
        setDraft({ ...(fresh.editedData || fresh.extractedData || {}) });
        onJobUpdated(fresh);
      })
      .catch((err: any) => {
        if (!active) return;
        setError(err?.response?.data?.message || err?.response?.data?.error?.message || err?.message || 'Failed to load document.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    // Fetch org reservations for passenger target selection when applicable
    get('/reservations?limit=50')
      .then((res) => {
        if (!active) return;
        const rows = res?.data?.data || res?.data || [];
        if (Array.isArray(rows)) {
          setReservations(
            rows.map((r: any) => ({
              id: r.id,
              departure_id: r.departure_id,
              reservation_code: r.reservation_code || r.code || r.id?.slice(0, 8),
              customer_name: r.customer?.full_name || r.customer_name || '',
              package_name: r.departure?.package?.name || r.package_name || '',
            })),
          );
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  const setField = (key: string, value: any) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const isLocked = job?.status === 'imported';
  const blockingErrors = (job?.validationIssues || []).filter((i) => i.severity === 'error');
  const isImage = Boolean(job?.mimeType?.startsWith('image/'));
  const isPdf = job?.mimeType === 'application/pdf';

  const handleSaveEdits = async () => {
    if (!job || busy) return;
    setBusy(true);
    setError(null);
    setStatusNotice(null);
    try {
      const updated = await updateAiDocument(job.id, {
        editedData: draft,
        targetEntityType: draft.targetReservationId ? 'reservation' : job.targetEntityType,
        targetEntityId: draft.targetReservationId || job.targetEntityId,
        expectedVersion: job.version,
      });
      setJob(updated);
      setDraft({ ...(updated.editedData || {}) });
      onJobUpdated(updated);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || err?.message || 'Failed to save edits.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemapColumn = async (header: string, mappedField: string) => {
    if (!job || busy) return;
    const nextMapping = { ...(draft.columnMapping || {}), [header]: mappedField };
    setBusy(true);
    setError(null);
    try {
      const updated = await updateAiDocument(job.id, {
        columnMapping: nextMapping,
        expectedVersion: job.version,
      });
      setJob(updated);
      setDraft({ ...(updated.editedData || {}) });
      onJobUpdated(updated);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || err?.message || 'Failed to remap column.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!job || busy) return;
    setBusy(true);
    setError(null);
    setStatusNotice(null);
    try {
      // Save any local edits first so approval hash binds to exact current form values
      const saved = await updateAiDocument(job.id, {
        editedData: draft,
        targetEntityType: draft.targetReservationId ? 'reservation' : job.targetEntityType,
        targetEntityId: draft.targetReservationId || job.targetEntityId,
        expectedVersion: job.version,
      });
      const approved = await approveAiDocument(saved.id, {
        extractionVersion: saved.extractionVersion,
      });
      setJob(approved);
      setDraft({ ...(approved.editedData || {}) });
      onJobUpdated(approved);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || err?.message || 'Approval failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!job || busy) return;
    setBusy(true);
    setError(null);
    setStatusNotice(null);
    try {
      const res = await importAiDocument(job.id, {
        idempotencyKey: `ui-doc-import-${job.id}-v${job.extractionVersion}`,
        expectedVersion: job.version,
      });
      setJob(res.job);
      setDraft({ ...(res.job.editedData || {}) });
      onJobUpdated(res.job);
      setStatusNotice(d.statuses?.imported || 'Imported');
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || err?.message || 'Import execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    if (!job || busy) return;
    setBusy(true);
    setError(null);
    try {
      const rejected = await rejectAiDocument(job.id);
      setJob(rejected);
      onJobUpdated(rejected);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || err?.message || 'Reject failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async () => {
    if (!job || busy) return;
    setBusy(true);
    setError(null);
    try {
      const retried = await retryAiDocument(job.id);
      setJob(retried);
      setDraft({ ...(retried.editedData || {}) });
      onJobUpdated(retried);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || err?.message || 'Reprocess failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!job || busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAiDocument(job.id);
      onJobDeleted(job.id);
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || err?.message || 'Delete failed.');
      setBusy(false);
    }
  };

  const toggleBulkRow = (rowIndex: number, selected: boolean) => {
    const rows: BulkPassengerRow[] = Array.isArray(draft.rows) ? draft.rows : [];
    setField(
      'rows',
      rows.map((r) => (r.rowIndex === rowIndex ? { ...r, selected } : r)),
    );
  };

  const selectAllValidBulkRows = () => {
    const rows: BulkPassengerRow[] = Array.isArray(draft.rows) ? draft.rows : [];
    setField(
      'rows',
      rows.map((r) => ({ ...r, selected: r.errors.length === 0 && !r.imported })),
    );
  };

  const updateBulkRowField = (rowIndex: number, fieldKey: keyof BulkPassengerRow, val: string) => {
    const rows: BulkPassengerRow[] = Array.isArray(draft.rows) ? draft.rows : [];
    setField(
      'rows',
      rows.map((r) =>
        r.rowIndex === rowIndex
          ? {
              ...r,
              [fieldKey]: val,
              errors: fieldKey === 'full_name' && val.trim().length >= 2 ? r.errors.filter((e) => !e.toLowerCase().includes('full name')) : r.errors,
            }
          : r,
      ),
    );
  };

  return (
    <div
      data-testid="document-review-modal"
      className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-black/60 p-2 sm:p-4 overflow-x-hidden"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-950">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                {job?.fileName || 'Document Review'}
              </h2>
              {job && (
                <>
                  <span className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                    {d.types?.[job.documentType] || job.documentType}
                  </span>
                  <span className="rounded bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                    {d.statuses?.[job.status] || job.status}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="lg:hidden"
              onClick={() => setShowMobilePreview((v) => !v)}
              data-testid="toggle-mobile-preview-btn"
            >
              {d.togglePreview || 'Toggle Preview'}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onClose} data-testid="close-review-modal-btn">
              ✕
            </Button>
          </div>
        </div>

        {/* Body */}
        {loading ? (
          <div className="p-8 text-center text-sm text-gray-500">Loading document details...</div>
        ) : !job ? (
          <div className="p-8 text-center text-sm text-error-600">{error || 'Document not found.'}</div>
        ) : (
          <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-2">
            {/* Left pane: Original Preview */}
            <div
              className={`${
                showMobilePreview ? 'block max-h-72' : 'hidden'
              } lg:flex lg:max-h-none flex-col border-b border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-gray-900/60 lg:border-b-0 lg:border-r overflow-auto`}
            >
              <div className="flex items-center justify-between border-b border-gray-200 px-3.5 py-2 text-xs dark:border-gray-800">
                <span className="font-medium text-gray-700 dark:text-gray-300">
                  {d.previewTitle || 'Original Document Preview'}
                </span>
                <div className="flex items-center gap-2">
                  {isImage && (
                    <>
                      <button
                        type="button"
                        onClick={() => setZoomPercent((z) => Math.max(50, z - 25))}
                        className="rounded border border-gray-300 px-1.5 py-0.5 text-[11px] dark:border-gray-700"
                      >
                        -
                      </button>
                      <span className="text-[11px] text-gray-500">{zoomPercent}%</span>
                      <button
                        type="button"
                        onClick={() => setZoomPercent((z) => Math.min(200, z + 25))}
                        className="rounded border border-gray-300 px-1.5 py-0.5 text-[11px] dark:border-gray-700"
                      >
                        +
                      </button>
                    </>
                  )}
                  {job.previewUrl && (
                    <a
                      href={job.previewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand-600 hover:underline font-medium"
                    >
                      {d.openPreviewTab || 'Open Preview'} ↗
                    </a>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-auto p-3">
                {isImage && job.previewUrl ? (
                  <img
                    src={job.previewUrl}
                    alt={job.fileName}
                    style={{ width: `${zoomPercent}%` }}
                    className="mx-auto rounded-lg border border-gray-200 object-contain dark:border-gray-800"
                  />
                ) : isPdf && job.previewUrl ? (
                  <iframe
                    src={job.previewUrl}
                    title={job.fileName}
                    className="h-full min-h-[340px] w-full rounded-lg border border-gray-200 bg-white dark:border-gray-800"
                  />
                ) : Array.isArray(draft.rawRows) && draft.rawRows.length > 0 ? (
                  <div className="overflow-auto rounded-lg border border-gray-200 bg-white p-2 text-xs dark:border-gray-800 dark:bg-gray-950">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr>
                          {(draft.headers || []).map((h: string) => (
                            <th key={h} className="border-b border-gray-200 px-2 py-1 font-semibold dark:border-gray-800">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {draft.rawRows.slice(0, 15).map((r: any, idx: number) => (
                          <tr key={idx} className="border-b border-gray-100 dark:border-gray-900">
                            {(draft.headers || []).map((h: string) => (
                              <td key={h} className="px-2 py-1 text-gray-700 dark:text-gray-300">
                                {String(r[h] ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-gray-500">
                    {d.previewUnavailable || 'Preview unavailable for this file format or signed URL expired.'}
                  </p>
                )}
              </div>
            </div>

            {/* Right pane: Editable Structured Extraction */}
            <div className="flex flex-col overflow-y-auto p-4 space-y-4">
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                {d.approvalNotice ||
                  'Review all extracted fields carefully. Explicit human approval is required before writing to Travline records.'}
              </div>

              {/* Safety banners per document type */}
              {job.documentType === 'hotel_offer' && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-900 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
                  {d.safetyHotelNotice}
                </div>
              )}
              {job.documentType === 'flight_itinerary' && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-900 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
                  {d.safetyFlightNotice}
                </div>
              )}
              {job.documentType === 'supplier_invoice' && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
                  {d.safetyInvoiceNotice}
                </div>
              )}
              {job.documentType === 'contract' && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
                  {d.safetyContractNotice}
                </div>
              )}

              {/* Warnings & Validation Issues */}
              {(blockingErrors.length > 0 || (job.warnings && job.warnings.length > 0)) && (
                <div className="space-y-1.5 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs dark:border-gray-800 dark:bg-gray-900/50">
                  <div className="font-semibold text-gray-800 dark:text-gray-200">
                    {d.warningsLabel || 'Warnings & Validation'}
                  </div>
                  {blockingErrors.map((issue, idx) => (
                    <div key={`err-${idx}`} className="text-error-700 dark:text-error-300">
                      • {issue.message}
                    </div>
                  ))}
                  {(job.warnings || []).map((w, idx) => (
                    <div key={`warn-${idx}`} className="text-amber-800 dark:text-amber-300">
                      • {w}
                    </div>
                  ))}
                </div>
              )}

              {/* Passport Form */}
              {job.documentType === 'passport' && (
                <div className="space-y-3 text-xs">
                  {draft.mrzDetected && (
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                        draft.mrzChecksums?.allValid
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                          : 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                      }`}
                    >
                      {draft.mrzChecksums?.allValid ? d.mrzVerified : d.mrzWarning}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FieldInput label="Full Name" value={draft.full_name || ''} disabled={isLocked} onChange={(v) => setField('full_name', v)} testId="doc-field-full_name" />
                    <FieldInput label="Passport / Doc No." value={draft.id_document_number || ''} disabled={isLocked} onChange={(v) => setField('id_document_number', v)} testId="doc-field-id_document_number" />
                    <FieldInput label="Nationality" value={draft.nationality || ''} disabled={isLocked} onChange={(v) => setField('nationality', v)} testId="doc-field-nationality" />
                    <FieldInput label="Date of Birth (YYYY-MM-DD)" value={draft.date_of_birth || ''} disabled={isLocked} onChange={(v) => setField('date_of_birth', v)} testId="doc-field-date_of_birth" />
                    <FieldInput label="Expiry Date (YYYY-MM-DD)" value={draft.id_document_expiry || ''} disabled={isLocked} onChange={(v) => setField('id_document_expiry', v)} testId="doc-field-id_document_expiry" />
                    <FieldInput label="Issuing Country" value={draft.issuing_country || ''} disabled={isLocked} onChange={(v) => setField('issuing_country', v)} />
                  </div>

                  <div className="space-y-2 border-t border-gray-200 pt-3 dark:border-gray-800">
                    <label className="block font-medium text-gray-700 dark:text-gray-300">
                      {d.targetReservationLabel || 'Target Reservation'}
                    </label>
                    <select
                      disabled={isLocked}
                      value={draft.targetReservationId || ''}
                      onChange={(e) => setField('targetReservationId', e.target.value)}
                      className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                    >
                      <option value="">{d.selectReservationPlaceholder || 'Select reservation...'}</option>
                      {reservations.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.reservation_code} — {r.customer_name || r.package_name || r.id.slice(0, 8)}
                        </option>
                      ))}
                    </select>

                    {Array.isArray(draft.existingPassengerMatches) && draft.existingPassengerMatches.length > 0 && (
                      <div>
                        <label className="block font-medium text-gray-700 dark:text-gray-300 mb-1">
                          {d.existingPassengerLabel || 'Or update existing passenger'}
                        </label>
                        <select
                          disabled={isLocked}
                          value={draft.targetExistingPassengerId || ''}
                          onChange={(e) => setField('targetExistingPassengerId', e.target.value)}
                          className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                        >
                          <option value="">{d.createNewPassengerOption || 'Create new passenger on reservation'}</option>
                          {draft.existingPassengerMatches.map((m: any) => (
                            <option key={m.id} value={m.id}>
                              {m.fullName} ({m.source})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Bulk Passenger List */}
              {job.documentType === 'passenger_list' && (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="block font-medium text-gray-700 dark:text-gray-300 mb-1">
                      {d.targetReservationLabel || 'Target Reservation'}
                    </label>
                    <select
                      disabled={isLocked}
                      value={draft.targetReservationId || ''}
                      onChange={(e) => setField('targetReservationId', e.target.value)}
                      className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                    >
                      <option value="">{d.selectReservationPlaceholder || 'Select reservation...'}</option>
                      {reservations.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.reservation_code} — {r.customer_name || r.package_name || r.id.slice(0, 8)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Column Mapping */}
                  <div className="space-y-1.5 rounded-lg border border-gray-200 p-2.5 dark:border-gray-800">
                    <div className="font-semibold text-gray-800 dark:text-gray-200">
                      {d.bulkMappingTitle || 'Column Mapping'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(draft.headers || []).map((header: string) => (
                        <div key={header} className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-gray-600 dark:text-gray-300">{header}</span>
                          <select
                            disabled={isLocked || busy}
                            value={(draft.columnMapping || {})[header] || ''}
                            onChange={(e) => void handleRemapColumn(header, e.target.value)}
                            className="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                          >
                            {PASSENGER_FIELD_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.labelKey ? d[opt.labelKey] || opt.fallback : opt.fallback}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-gray-800 dark:text-gray-200">
                      {d.bulkSummaryLabel || 'Rows'}: {(draft.rows || []).filter((r: BulkPassengerRow) => r.selected).length}/
                      {(draft.rows || []).length}
                    </span>
                    <Button type="button" size="sm" variant="outline" onClick={selectAllValidBulkRows} disabled={isLocked}>
                      {d.selectAllValid || 'Select valid rows'}
                    </Button>
                  </div>

                  <div className="max-h-64 overflow-auto rounded-lg border border-gray-200 dark:border-gray-800">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead className="bg-gray-50 dark:bg-gray-900">
                        <tr>
                          <th className="p-2">✓</th>
                          <th className="p-2">Name</th>
                          <th className="p-2">Document</th>
                          <th className="p-2">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(draft.rows || []).map((row: BulkPassengerRow) => (
                          <tr key={row.rowIndex} className="border-t border-gray-100 dark:border-gray-800">
                            <td className="p-2">
                              <input
                                type="checkbox"
                                checked={Boolean(row.selected)}
                                disabled={isLocked || Boolean(row.imported)}
                                onChange={(e) => toggleBulkRow(row.rowIndex, e.target.checked)}
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="text"
                                value={row.full_name}
                                disabled={isLocked || Boolean(row.imported)}
                                onChange={(e) => updateBulkRowField(row.rowIndex, 'full_name', e.target.value)}
                                className="w-full rounded border border-gray-200 px-1.5 py-0.5 dark:border-gray-700 dark:bg-gray-900"
                              />
                            </td>
                            <td className="p-2">
                              {row.id_document_number || '—'} {row.nationality ? `(${row.nationality})` : ''}
                            </td>
                            <td className="p-2">
                              {row.imported ? (
                                <span className="text-emerald-700 font-medium">{d.importedBadge || 'Imported'}</span>
                              ) : row.errors.length > 0 ? (
                                <span className="text-error-600">{row.errors[0]}</span>
                              ) : row.warnings.length > 0 ? (
                                <span className="text-amber-700">{row.warnings[0]}</span>
                              ) : (
                                <span className="text-emerald-700">OK</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Itinerary */}
              {job.documentType === 'itinerary' && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FieldInput label="Title" value={draft.title || ''} disabled={isLocked} onChange={(v) => setField('title', v)} testId="doc-field-title" />
                    <FieldInput label="Destination" value={draft.destination || ''} disabled={isLocked} onChange={(v) => setField('destination', v)} testId="doc-field-destination" />
                    <FieldInput label="Start Date (YYYY-MM-DD)" value={draft.start_date || ''} disabled={isLocked} onChange={(v) => setField('start_date', v)} />
                    <FieldInput label="End Date (YYYY-MM-DD)" value={draft.end_date || ''} disabled={isLocked} onChange={(v) => setField('end_date', v)} />
                    <FieldInput label="Duration (Days)" value={String(draft.duration_days || '')} disabled={isLocked} onChange={(v) => setField('duration_days', Number(v) || 1)} />
                    <FieldInput label="Included Services" value={draft.included_services || ''} disabled={isLocked} onChange={(v) => setField('included_services', v)} />
                  </div>
                  {Array.isArray(draft.items) && draft.items.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border border-gray-200 p-2.5 dark:border-gray-800">
                      <div className="font-semibold text-gray-800 dark:text-gray-200">
                        Day-by-day items ({draft.items.length})
                      </div>
                      {draft.items.map((item: any, idx: number) => (
                        <div key={idx} className="rounded bg-gray-50 px-2.5 py-1.5 dark:bg-gray-900">
                          <span className="font-semibold">Day {item.dayNumber}:</span> {item.title}
                          {item.description ? <p className="text-gray-500 mt-0.5">{item.description}</p> : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Hotel Offer */}
              {job.documentType === 'hotel_offer' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <FieldInput label="Hotel Name" value={draft.hotel_name || ''} disabled={isLocked} onChange={(v) => setField('hotel_name', v)} />
                  <FieldInput label="Destination" value={draft.destination || ''} disabled={isLocked} onChange={(v) => setField('destination', v)} />
                  <FieldInput label="Check-in" value={draft.check_in || ''} disabled={isLocked} onChange={(v) => setField('check_in', v)} />
                  <FieldInput label="Check-out" value={draft.check_out || ''} disabled={isLocked} onChange={(v) => setField('check_out', v)} />
                  <FieldInput label="Meal Plan" value={draft.meal_plan || ''} disabled={isLocked} onChange={(v) => setField('meal_plan', v)} />
                  <FieldInput label="Total Estimate" value={String(draft.total_estimate ?? '')} disabled={isLocked} onChange={(v) => setField('total_estimate', Number(v) || 0)} />
                  <FieldInput label="Currency" value={draft.currency || ''} disabled={isLocked} onChange={(v) => setField('currency', v)} />
                  <FieldInput label="Cancellation Deadline" value={draft.cancellation_deadline || ''} disabled={isLocked} onChange={(v) => setField('cancellation_deadline', v)} />
                </div>
              )}

              {/* Flight Itinerary */}
              {job.documentType === 'flight_itinerary' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <FieldInput label="Airline" value={draft.airline || ''} disabled={isLocked} onChange={(v) => setField('airline', v)} />
                  <FieldInput label="Flight Number" value={draft.flight_number || ''} disabled={isLocked} onChange={(v) => setField('flight_number', v)} />
                  <FieldInput label="Departure Airport (IATA)" value={draft.departure_airport || ''} disabled={isLocked} onChange={(v) => setField('departure_airport', v.toUpperCase())} />
                  <FieldInput label="Arrival Airport (IATA)" value={draft.arrival_airport || ''} disabled={isLocked} onChange={(v) => setField('arrival_airport', v.toUpperCase())} />
                  <FieldInput label="Departure Time (ISO)" value={draft.departure_time || ''} disabled={isLocked} onChange={(v) => setField('departure_time', v)} />
                  <FieldInput label="Arrival Time (ISO)" value={draft.arrival_time || ''} disabled={isLocked} onChange={(v) => setField('arrival_time', v)} />
                  <FieldInput label="Booking Ref / PNR" value={draft.booking_reference || ''} disabled={isLocked} onChange={(v) => setField('booking_reference', v)} />
                  <FieldInput label="Baggage" value={draft.baggage || ''} disabled={isLocked} onChange={(v) => setField('baggage', v)} />
                </div>
              )}

              {/* Supplier Invoice */}
              {job.documentType === 'supplier_invoice' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <FieldInput label="Supplier" value={draft.supplier_name || ''} disabled={isLocked} onChange={(v) => setField('supplier_name', v)} />
                  <FieldInput label="Invoice Number" value={draft.invoice_number || ''} disabled={isLocked} onChange={(v) => setField('invoice_number', v)} />
                  <FieldInput label="Issue Date" value={draft.issue_date || ''} disabled={isLocked} onChange={(v) => setField('issue_date', v)} />
                  <FieldInput label="Due Date" value={draft.due_date || ''} disabled={isLocked} onChange={(v) => setField('due_date', v)} />
                  <FieldInput label="Currency" value={draft.currency || ''} disabled={isLocked} onChange={(v) => setField('currency', v)} />
                  <FieldInput label="Subtotal" value={String(draft.subtotal ?? '')} disabled={isLocked} onChange={(v) => setField('subtotal', Number(v) || 0)} />
                  <FieldInput label="Tax" value={String(draft.tax_amount ?? '')} disabled={isLocked} onChange={(v) => setField('tax_amount', Number(v) || 0)} />
                  <FieldInput label="Total" value={String(draft.total_amount ?? '')} disabled={isLocked} onChange={(v) => setField('total_amount', Number(v) || 0)} />
                </div>
              )}

              {/* Contract / Unknown */}
              {(job.documentType === 'contract' || job.documentType === 'unknown') && (
                <div className="space-y-3 text-xs">
                  <FieldInput
                    label="Title"
                    value={draft.contract_title || draft.title || ''}
                    disabled={isLocked}
                    onChange={(v) => setField(job.documentType === 'contract' ? 'contract_title' : 'title', v)}
                  />
                  {draft.extractedFacts && (
                    <div className="rounded-lg border border-gray-200 p-2.5 space-y-1 dark:border-gray-800">
                      <div className="font-semibold text-gray-800 dark:text-gray-200">Extracted Facts</div>
                      <pre className="whitespace-pre-wrap text-[11px] text-gray-700 dark:text-gray-300">
                        {JSON.stringify(draft.extractedFacts, null, 2)}
                      </pre>
                    </div>
                  )}
                  <div>
                    <label className="block font-medium text-gray-700 dark:text-gray-300 mb-1">Summary</label>
                    <textarea
                      rows={3}
                      disabled={isLocked}
                      value={draft.summary || ''}
                      onChange={(e) => setField('summary', e.target.value)}
                      className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                    />
                  </div>
                </div>
              )}

              {/* Source page references */}
              {Array.isArray(job.sourceReferences) && job.sourceReferences.length > 0 && (
                <div className="text-[11px] text-gray-500 dark:text-gray-400">
                  <span className="font-medium">{d.sourcePagesLabel || 'Source references'}:</span>{' '}
                  {job.sourceReferences
                    .slice(0, 6)
                    .map((r) => `${r.field}${r.page ? ` (p.${r.page})` : ''}`)
                    .join(', ')}
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-error-200 bg-error-50 px-3 py-2 text-xs text-error-700 dark:border-error-500/30 dark:bg-error-500/10 dark:text-error-300">
                  {error}
                </div>
              )}
              {statusNotice && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                  {statusNotice}
                </div>
              )}

              {/* Action bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-3 dark:border-gray-800">
                <div className="flex flex-wrap items-center gap-2">
                  {!isLocked && (
                    <>
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleSaveEdits()} data-testid="doc-save-edits-btn">
                        {d.saveEdits || 'Save Edits'}
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleApprove()} data-testid="doc-approve-btn">
                        {d.approveBtn || 'Approve Extraction'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy || job.status !== 'ready_for_import'}
                        onClick={() => void handleImport()}
                        data-testid="doc-import-btn"
                      >
                        {d.importBtn || 'Import to Travline'}
                      </Button>
                    </>
                  )}
                  {job.documentType === 'itinerary' && onStartPackageWorkflow && (
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onStartPackageWorkflow(job)}>
                      {d.startPackageWorkflow || 'Open Package Workflow'}
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!isLocked && (
                    <>
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleRetry()}>
                        {d.reprocessBtn || 'Re-extract'}
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleReject()} data-testid="doc-reject-btn">
                        {d.rejectBtn || 'Reject'}
                      </Button>
                    </>
                  )}
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleDelete()} data-testid="doc-delete-btn">
                    {d.deleteBtn || 'Delete Document'}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function FieldInput({
  label,
  value,
  disabled,
  onChange,
  testId,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (val: string) => void;
  testId?: string;
}) {
  return (
    <div>
      <label className="block font-medium text-gray-700 dark:text-gray-300 mb-1">{label}</label>
      <input
        type="text"
        value={value}
        disabled={disabled}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-900 disabled:bg-gray-100 dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:disabled:bg-gray-800"
      />
    </div>
  );
}
