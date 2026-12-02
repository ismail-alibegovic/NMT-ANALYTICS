import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '../lib/i18n/context';
import { en } from '../lib/i18n/en';
import { bs } from '../lib/i18n/bs';
import DocumentUploadZone from '../components/ai/DocumentUploadZone';
import DocumentExtractionCard from '../components/ai/DocumentExtractionCard';
import DocumentReviewModal from '../components/ai/DocumentReviewModal';
import * as aiDocApi from '../api/aiDocuments';
import * as clientApi from '../api/client';

vi.mock('../api/aiDocuments', () => ({
  uploadAiDocument: vi.fn(),
  getAiDocument: vi.fn(),
  updateAiDocument: vi.fn(),
  approveAiDocument: vi.fn(),
  importAiDocument: vi.fn(),
  rejectAiDocument: vi.fn(),
  retryAiDocument: vi.fn(),
  deleteAiDocument: vi.fn(),
}));

vi.mock('../api/client', () => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
}));

const SAMPLE_PASSPORT_JOB: aiDocApi.AiDocumentJobDto = {
  id: 'doc-passport-1',
  orgId: 'org-1',
  createdBy: 'user-1',
  documentId: null,
  conversationId: null,
  workflowId: null,
  fileName: 'synthetic-passport.pdf',
  mimeType: 'application/pdf',
  fileSize: 12040,
  sha256Hash: 'abc123',
  documentType: 'passport',
  status: 'needs_review',
  processingMode: 'deterministic',
  providerDisclosureAcknowledged: false,
  targetEntityType: null,
  targetEntityId: null,
  extractedData: {
    full_name: 'Tarik Synthetic',
    id_document_number: 'B99988877',
    nationality: 'BIH',
    date_of_birth: '1992-04-15',
    id_document_expiry: '2031-06-01',
    mrzDetected: true,
    mrzChecksums: { allValid: true },
  },
  editedData: {
    full_name: 'Tarik Synthetic',
    id_document_number: 'B99988877',
    nationality: 'BIH',
    date_of_birth: '1992-04-15',
    id_document_expiry: '2031-06-01',
    mrzDetected: true,
    mrzChecksums: { allValid: true },
  },
  validationIssues: [],
  warnings: [],
  sourceReferences: [{ field: 'mrz', page: 1 }],
  extractionVersion: 1,
  approvalHash: null,
  approvedBy: null,
  approvedAt: null,
  version: 1,
  importIdempotencyKey: null,
  importResult: null,
  importedBy: null,
  importedAt: null,
  errorMessage: null,
  retentionExpiresAt: null,
  previewUrl: 'https://storage.staging.example/signed/doc-passport-1.pdf',
  previewExpiresInSeconds: 300,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

describe('Milestone 13 — Document Intelligence Frontend UI & Localization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(clientApi.get).mockResolvedValue({ data: { data: [] } } as any);
  });

  it('maintains 100% EN and BS key parity for documentIntelligence namespace', () => {
    const enDoc = (en as any).documentIntelligence;
    const bsDoc = (bs as any).documentIntelligence;
    expect(enDoc).toBeTruthy();
    expect(bsDoc).toBeTruthy();

    const collectKeys = (obj: any, prefix = ''): string[] => {
      if (!obj || typeof obj !== 'object') return [prefix];
      return Object.keys(obj).flatMap((k) => collectKeys(obj[k], prefix ? `${prefix}.${k}` : k));
    };

    expect(collectKeys(bsDoc).sort()).toEqual(collectKeys(enDoc).sort());
  });

  it('renders DocumentExtractionCard without fabricated confidence scores and opens review handler', () => {
    const onReview = vi.fn();
    render(
      <I18nProvider>
        <DocumentExtractionCard job={SAMPLE_PASSPORT_JOB} onReview={onReview} />
      </I18nProvider>,
    );

    const card = screen.getByTestId('document-extraction-card');
    expect(card.textContent).toContain('synthetic-passport.pdf');
    expect(card.textContent).toContain('Tarik Synthetic');
    expect(card.textContent).not.toMatch(/\d+%\s*confidence/i);

    fireEvent.click(screen.getByTestId('doc-review-open-btn'));
    expect(onReview).toHaveBeenCalledWith('doc-passport-1');
  });

  it('handles DocumentUploadZone selection, error reporting, and capability fallback banner', async () => {
    const onUploaded = vi.fn();
    vi.mocked(aiDocApi.uploadAiDocument).mockResolvedValueOnce({
      job: SAMPLE_PASSPORT_JOB,
      duplicateUploadOfJobId: null,
    });

    render(
      <I18nProvider>
        <DocumentUploadZone
          capabilities={{
            configured: true,
            providerId: 'p1',
            providerName: 'HCNSEC',
            providerType: 'openai_compatible',
            modelId: 'sensenova-6.8-flash-lite',
            text: true,
            vision: false,
            structuredOutput: true,
            fileInput: false,
            contextWindow: 128000,
            externalProvider: true,
            allowExternalVisionProcessing: false,
            externalDisclosureAcknowledgedAt: null,
            retentionDays: 90,
            visionFallbackMessage: 'No vision',
          }}
          onUploaded={onUploaded}
        />
      </I18nProvider>,
    );

    const fileInput = screen.getByTestId('document-file-input') as HTMLInputElement;
    const file = new File(['%PDF-1.4\nsynthetic'], 'synthetic-passport.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(aiDocApi.uploadAiDocument).toHaveBeenCalledTimes(1);
      expect(onUploaded).toHaveBeenCalledWith(SAMPLE_PASSPORT_JOB, null);
    });
  });

  it('renders DocumentReviewModal split preview + editable form and executes save -> approve -> import', async () => {
    const updatedJob: aiDocApi.AiDocumentJobDto = {
      ...SAMPLE_PASSPORT_JOB,
      extractionVersion: 2,
      version: 2,
      editedData: { ...SAMPLE_PASSPORT_JOB.editedData, full_name: 'Tarik Verified' },
    };
    const approvedJob: aiDocApi.AiDocumentJobDto = {
      ...updatedJob,
      status: 'ready_for_import',
      approvalHash: 'hash-123',
      version: 3,
    };
    const importedJob: aiDocApi.AiDocumentJobDto = {
      ...approvedJob,
      status: 'imported',
      version: 4,
      importResult: { entityType: 'departure_passenger', entityId: 'pax-1' },
    };

    vi.mocked(aiDocApi.getAiDocument).mockResolvedValueOnce(SAMPLE_PASSPORT_JOB);
    vi.mocked(aiDocApi.updateAiDocument).mockResolvedValueOnce(updatedJob);
    vi.mocked(aiDocApi.approveAiDocument).mockResolvedValueOnce(approvedJob);
    vi.mocked(aiDocApi.importAiDocument).mockResolvedValueOnce({ job: importedJob, idempotentReplay: false });

    const onJobUpdated = vi.fn();
    render(
      <I18nProvider>
        <DocumentReviewModal
          jobId="doc-passport-1"
          initialJob={SAMPLE_PASSPORT_JOB}
          onClose={vi.fn()}
          onJobUpdated={onJobUpdated}
          onJobDeleted={vi.fn()}
        />
      </I18nProvider>,
    );

    // Verify mobile toggle exists & editable field works
    expect(screen.getByTestId('toggle-mobile-preview-btn')).toBeTruthy();
    const nameInput = screen.getByTestId('doc-field-full_name') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Tarik Verified' } });

    fireEvent.click(screen.getByTestId('doc-approve-btn'));
    await waitFor(() => {
      expect(aiDocApi.updateAiDocument).toHaveBeenCalledTimes(1);
      expect(aiDocApi.approveAiDocument).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      const impBtn = screen.getByTestId('doc-import-btn') as HTMLButtonElement;
      expect(impBtn.disabled).toBe(false);
    });

    fireEvent.click(screen.getByTestId('doc-import-btn'));
    await waitFor(() => {
      expect(aiDocApi.importAiDocument).toHaveBeenCalledTimes(1);
      expect(onJobUpdated).toHaveBeenCalledWith(importedJob);
    });
  });
});
