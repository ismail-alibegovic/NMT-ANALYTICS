import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import Button from '../ui/button/Button';
import { useT } from '../../lib/i18n/context';
import {
  uploadAiDocument,
  type AiDocumentCapabilitiesDto,
  type AiDocumentJobDto,
  type AiDocumentType,
} from '../../api/aiDocuments';

interface DocumentUploadZoneProps {
  capabilities?: AiDocumentCapabilitiesDto | null;
  targetEntityType?: string | null;
  targetEntityId?: string | null;
  conversationId?: string | null;
  workflowId?: string | null;
  defaultTypeHint?: AiDocumentType | 'auto';
  onUploaded: (job: AiDocumentJobDto, duplicateOfId: string | null) => void;
  compact?: boolean;
}

const ACCEPTED_EXTENSIONS = '.pdf,.jpg,.jpeg,.png,.webp,.xlsx,.csv,.docx';

export default function DocumentUploadZone({
  capabilities,
  targetEntityType,
  targetEntityId,
  conversationId,
  workflowId,
  defaultTypeHint = 'auto',
  onUploaded,
  compact = false,
}: DocumentUploadZoneProps) {
  const { t } = useT();
  const d = (t.documentIntelligence || {}) as Record<string, any>;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastFileRef = useRef<File | null>(null);

  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [typeHint, setTypeHint] = useState<string>(defaultTypeHint);
  const [disclosureAck, setDisclosureAck] = useState(false);

  const startUpload = async (file: File) => {
    lastFileRef.current = file;
    setErrorMsg(null);
    setUploading(true);
    setProgress(10);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await uploadAiDocument({
        file,
        documentTypeHint: typeHint !== 'auto' ? typeHint : undefined,
        targetEntityType,
        targetEntityId,
        conversationId,
        workflowId,
        providerDisclosureAcknowledged: disclosureAck,
        onProgress: (pct) => setProgress(pct),
        signal: controller.signal,
      });
      setProgress(100);
      onUploaded(res.job, res.duplicateUploadOfJobId);
    } catch (err: any) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
        setErrorMsg(null);
      } else {
        const apiMessage = err?.response?.data?.message || err?.response?.data?.error?.message || err?.message || 'Upload failed.';
        setErrorMsg(apiMessage);
      }
    } finally {
      setUploading(false);
      abortRef.current = null;
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void startUpload(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void startUpload(file);
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    setUploading(false);
    setProgress(0);
  };

  return (
    <div className="space-y-2.5" data-testid="document-upload-zone">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <label htmlFor="doc-type-hint" className="text-gray-600 dark:text-gray-300 font-medium">
            {d.documentTypeLabel || 'Document Type'}:
          </label>
          <select
            id="doc-type-hint"
            value={typeHint}
            onChange={(e) => setTypeHint(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
          >
            <option value="auto">{d.autoDetect || 'Auto-detect'}</option>
            <option value="passport">{d.types?.passport || 'Passport / ID'}</option>
            <option value="passenger_list">{d.types?.passenger_list || 'Passenger List'}</option>
            <option value="itinerary">{d.types?.itinerary || 'Itinerary'}</option>
            <option value="hotel_offer">{d.types?.hotel_offer || 'Hotel Offer'}</option>
            <option value="flight_itinerary">{d.types?.flight_itinerary || 'Flight Itinerary'}</option>
            <option value="supplier_invoice">{d.types?.supplier_invoice || 'Supplier Invoice'}</option>
            <option value="contract">{d.types?.contract || 'Contract'}</option>
          </select>
        </div>

        {capabilities && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded bg-gray-100 px-2 py-0.5 text-gray-700 dark:bg-gray-800 dark:text-gray-300">
              {capabilities.modelId || 'Local'} · {d.capabilitiesText || 'Text'}: {capabilities.text ? '✓' : '—'} ·{' '}
              {d.capabilitiesVision || 'Vision'}: {capabilities.vision ? '✓' : '✕'}
            </span>
          </div>
        )}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed transition-colors ${
          compact ? 'p-3' : 'p-5'
        } text-center ${
          dragging
            ? 'border-brand-500 bg-brand-50/70 dark:border-brand-400 dark:bg-brand-500/10'
            : 'border-gray-300 bg-gray-50/60 dark:border-gray-700 dark:bg-gray-900/40'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_EXTENSIONS}
          onChange={handleFileChange}
          data-testid="document-file-input"
          className="hidden"
        />

        {uploading ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-gray-700 dark:text-gray-200">
              {d.uploading || 'Uploading & extracting...'} ({progress}%)
            </p>
            <div className="mx-auto h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
              <div className="h-full bg-brand-600 transition-all" style={{ width: `${progress}%` }} />
            </div>
            <Button type="button" variant="outline" size="sm" onClick={handleCancel}>
              {d.cancelUpload || 'Cancel'}
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              size={compact ? 'sm' : 'md'}
              onClick={() => inputRef.current?.click()}
              data-testid="document-select-btn"
            >
              {d.uploadCta || 'Select or drop document'}
            </Button>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              {d.supportedFormatsHint ||
                'Supported: PDF (15 MB), JPEG/PNG/WebP (10 MB), XLSX (10 MB), CSV (5 MB), DOCX (10 MB).'}
            </p>
          </div>
        )}
      </div>

      {capabilities?.externalProvider && capabilities?.vision && capabilities?.allowExternalVisionProcessing && (
        <label className="flex items-start gap-2 text-[11px] text-gray-600 dark:text-gray-400">
          <input
            type="checkbox"
            checked={disclosureAck}
            onChange={(e) => setDisclosureAck(e.target.checked)}
            className="mt-0.5 rounded border-gray-300"
          />
          <span>
            {d.visionDisclosureLabel ||
              'Allow sending this image to external vision AI if supported (otherwise manual side-by-side review)'}
          </span>
        </label>
      )}

      {capabilities && !capabilities.vision && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">
          {d.capabilitiesUnavailable || 'No vision capability on active model; manual side-by-side review enabled.'}
        </p>
      )}

      {errorMsg && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-error-200 bg-error-50 px-3 py-2 text-xs text-error-700 dark:border-error-500/30 dark:bg-error-500/10 dark:text-error-300">
          <span>{errorMsg}</span>
          {lastFileRef.current && (
            <Button type="button" size="sm" variant="outline" onClick={() => lastFileRef.current && void startUpload(lastFileRef.current)}>
              {d.retryUpload || 'Retry'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
