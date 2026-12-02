import Button from '../ui/button/Button';
import { useT } from '../../lib/i18n/context';
import type { AiDocumentJobDto } from '../../api/aiDocuments';

interface DocumentExtractionCardProps {
  job: AiDocumentJobDto;
  onReview: (jobId: string) => void;
  onStartPackageWorkflow?: (job: AiDocumentJobDto) => void;
}

export default function DocumentExtractionCard({
  job,
  onReview,
  onStartPackageWorkflow,
}: DocumentExtractionCardProps) {
  const { t } = useT();
  const d = (t.documentIntelligence || {}) as Record<string, any>;

  const data = job.editedData || job.extractedData || {};
  const errorCount = (job.validationIssues || []).filter((i) => i.severity === 'error').length;
  const warningCount = (job.warnings || []).length;

  const statusTone =
    job.status === 'imported'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
      : job.status === 'ready_for_import'
      ? 'bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-500/10 dark:text-brand-300 dark:border-brand-500/30'
      : job.status === 'rejected' || job.status === 'failed'
      ? 'bg-error-50 text-error-700 border-error-200 dark:bg-error-500/10 dark:text-error-300 dark:border-error-500/30'
      : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30';

  const summaryPairs: Array<[string, string]> = [];
  if (job.documentType === 'passport') {
    if (data.full_name) summaryPairs.push(['Name', String(data.full_name)]);
    if (data.nationality) summaryPairs.push(['Nationality', String(data.nationality)]);
    if (data.id_document_expiry) summaryPairs.push(['Expiry', String(data.id_document_expiry)]);
  } else if (job.documentType === 'passenger_list' && data.summary) {
    summaryPairs.push([d.bulkSummaryLabel || 'Rows', `${data.summary.validRows}/${data.summary.totalRows}`]);
  } else if (job.documentType === 'itinerary') {
    if (data.title) summaryPairs.push(['Title', String(data.title)]);
    if (data.destination) summaryPairs.push(['Destination', String(data.destination)]);
    if (data.duration_days) summaryPairs.push(['Days', String(data.duration_days)]);
  } else if (job.documentType === 'hotel_offer') {
    if (data.hotel_name) summaryPairs.push(['Hotel', String(data.hotel_name)]);
    if (data.total_estimate !== null && data.total_estimate !== undefined) {
      summaryPairs.push(['Estimate', `${data.total_estimate} ${data.currency || ''}`.trim()]);
    }
  } else if (job.documentType === 'flight_itinerary') {
    if (data.flight_number) summaryPairs.push(['Flight', `${data.airline || ''} ${data.flight_number}`.trim()]);
    if (data.departure_airport && data.arrival_airport) {
      summaryPairs.push(['Route', `${data.departure_airport} → ${data.arrival_airport}`]);
    }
  } else if (job.documentType === 'supplier_invoice') {
    if (data.invoice_number) summaryPairs.push(['Invoice', String(data.invoice_number)]);
    if (data.total_amount !== null && data.total_amount !== undefined) {
      summaryPairs.push(['Total', `${data.total_amount} ${data.currency || ''}`.trim()]);
    }
  } else if (job.documentType === 'contract' && data.contract_title) {
    summaryPairs.push(['Contract', String(data.contract_title)]);
  }

  return (
    <div
      data-testid="document-extraction-card"
      className="@container/ai-card rounded-xl border border-gray-200 bg-white p-3.5 shadow-xs dark:border-gray-800 dark:bg-gray-900 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-gray-900 dark:text-white">{job.fileName}</span>
            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300">
              {d.types?.[job.documentType] || job.documentType}
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {d.processingModes?.[job.processingMode] || job.processingMode}
            </span>
          </div>
        </div>
        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusTone}`}>
          {d.statuses?.[job.status] || job.status}
        </span>
      </div>

      {summaryPairs.length > 0 && (
        <div className="grid grid-cols-1 @[340px]/ai-card:grid-cols-2 @[560px]/ai-card:grid-cols-3 gap-2 text-xs">
          {summaryPairs.map(([label, val]) => (
            <div key={label} className="rounded-lg bg-gray-50 px-2.5 py-1.5 dark:bg-gray-800/70">
              <div className="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</div>
              <div className="truncate font-medium text-gray-900 dark:text-gray-100">{val}</div>
            </div>
          ))}
        </div>
      )}

      {(errorCount > 0 || warningCount > 0) && (
        <div className="flex flex-wrap gap-2 text-[11px]">
          {errorCount > 0 && (
            <span className="rounded bg-error-50 px-2 py-0.5 text-error-700 dark:bg-error-500/15 dark:text-error-300">
              {errorCount} validation issue(s)
            </span>
          )}
          {warningCount > 0 && (
            <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
              {warningCount} warning(s)
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <Button type="button" size="sm" onClick={() => onReview(job.id)} data-testid="doc-review-open-btn">
          {d.reviewAndImport || 'Review & Import'}
        </Button>
        {job.documentType === 'itinerary' && onStartPackageWorkflow && (
          <Button type="button" size="sm" variant="outline" onClick={() => onStartPackageWorkflow(job)}>
            {d.startPackageWorkflow || 'Open Package Workflow'}
          </Button>
        )}
      </div>
    </div>
  );
}
