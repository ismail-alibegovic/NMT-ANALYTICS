import { del, get, patch, post } from './client';

export type AiDocumentType =
  | 'passport'
  | 'passenger_list'
  | 'itinerary'
  | 'hotel_offer'
  | 'flight_itinerary'
  | 'supplier_invoice'
  | 'contract'
  | 'unknown';

export type AiDocumentProcessingMode = 'deterministic' | 'ai_text' | 'ai_vision' | 'manual_fallback';

export interface DocumentValidationIssue {
  field: string;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  rowIndex?: number;
}

export interface DocumentSourceReference {
  field: string;
  page?: number | null;
  excerpt?: string;
}

export interface BulkPassengerRow {
  rowIndex: number;
  selected: boolean;
  full_name: string;
  id_document_number: string | null;
  id_document_type: 'passport' | 'id_card' | 'none';
  nationality: string | null;
  date_of_birth: string | null;
  id_document_expiry: string | null;
  phone: string | null;
  email: string | null;
  seat_number: string | null;
  notes: string | null;
  errors: string[];
  warnings: string[];
  duplicateType?: 'within_file' | 'existing_passenger' | null;
  duplicatePassengerId?: string | null;
  imported?: boolean;
}

export interface AiDocumentJobDto {
  id: string;
  orgId: string;
  createdBy: string;
  documentId: string | null;
  conversationId: string | null;
  workflowId: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256Hash: string;
  documentType: AiDocumentType;
  status: string;
  processingMode: AiDocumentProcessingMode;
  providerDisclosureAcknowledged: boolean;
  targetEntityType: string | null;
  targetEntityId: string | null;
  extractedData: Record<string, any>;
  editedData: Record<string, any>;
  validationIssues: DocumentValidationIssue[];
  warnings: string[];
  sourceReferences: DocumentSourceReference[];
  extractionVersion: number;
  approvalHash: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  version: number;
  importIdempotencyKey: string | null;
  importResult: Record<string, any> | null;
  importedBy: string | null;
  importedAt: string | null;
  errorMessage: string | null;
  retentionExpiresAt: string | null;
  previewUrl: string | null;
  previewExpiresInSeconds: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiDocumentCapabilitiesDto {
  configured: boolean;
  providerId: string | null;
  providerName: string | null;
  providerType: string | null;
  modelId: string | null;
  text: boolean;
  vision: boolean;
  structuredOutput: boolean;
  fileInput: boolean;
  contextWindow: number | null;
  externalProvider: boolean;
  allowExternalVisionProcessing: boolean;
  externalDisclosureAcknowledgedAt: string | null;
  retentionDays: number;
  visionFallbackMessage: string;
}

export interface AiDocumentSettingsDto {
  orgId: string;
  allowExternalVisionProcessing: boolean;
  externalDisclosureAcknowledgedAt: string | null;
  externalDisclosureAcknowledgedBy: string | null;
  retentionDays: number;
  updatedAt: string | null;
}

export async function getAiDocumentCapabilities(): Promise<AiDocumentCapabilitiesDto> {
  const { data } = await get<{ capabilities: AiDocumentCapabilitiesDto }>('/ai/documents/capabilities');
  return data.capabilities;
}

export async function getAiDocumentSettings(): Promise<AiDocumentSettingsDto> {
  const { data } = await get<{ settings: AiDocumentSettingsDto }>('/ai/documents/settings');
  return data.settings;
}

export async function updateAiDocumentSettings(payload: {
  allowExternalVisionProcessing?: boolean;
  retentionDays?: number;
}): Promise<AiDocumentSettingsDto> {
  const { data } = await patch<{ settings: AiDocumentSettingsDto }>('/ai/documents/settings', payload);
  return data.settings;
}

export async function uploadAiDocument(params: {
  file: File;
  documentTypeHint?: string;
  targetEntityType?: string | null;
  targetEntityId?: string | null;
  conversationId?: string | null;
  workflowId?: string | null;
  providerDisclosureAcknowledged?: boolean;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<{ job: AiDocumentJobDto; duplicateUploadOfJobId: string | null }> {
  const formData = new FormData();
  formData.append('file', params.file);
  if (params.documentTypeHint) formData.append('documentTypeHint', params.documentTypeHint);
  if (params.targetEntityType) formData.append('targetEntityType', params.targetEntityType);
  if (params.targetEntityId) formData.append('targetEntityId', params.targetEntityId);
  if (params.conversationId) formData.append('conversationId', params.conversationId);
  if (params.workflowId) formData.append('workflowId', params.workflowId);
  if (params.providerDisclosureAcknowledged) {
    formData.append('providerDisclosureAcknowledged', 'true');
  }

  const { data } = await post<{ job: AiDocumentJobDto; duplicateUploadOfJobId: string | null }>(
    '/ai/documents/upload',
    formData,
    {
      headers: { 'Content-Type': 'multipart/form-data' },
      signal: params.signal,
      onUploadProgress: (evt: { loaded: number; total?: number }) => {
        if (!params.onProgress || !evt.total) return;
        const pct = Math.min(100, Math.round((evt.loaded / evt.total) * 100));
        params.onProgress(pct);
      },
    },
  );
  return data;
}

export async function listAiDocuments(params: { status?: string; documentType?: string; limit?: number } = {}): Promise<AiDocumentJobDto[]> {
  const { data } = await get<{ documents: AiDocumentJobDto[] }>('/ai/documents', { params });
  return Array.isArray(data?.documents) ? data.documents : [];
}

export async function getAiDocument(id: string): Promise<AiDocumentJobDto> {
  const { data } = await get<{ job: AiDocumentJobDto }>(`/ai/documents/${id}`);
  return data.job;
}

export async function updateAiDocument(
  id: string,
  payload: {
    documentType?: AiDocumentType;
    targetEntityType?: string | null;
    targetEntityId?: string | null;
    editedData?: Record<string, any>;
    columnMapping?: Record<string, string>;
    expectedVersion?: number;
  },
): Promise<AiDocumentJobDto> {
  const { data } = await patch<{ job: AiDocumentJobDto }>(`/ai/documents/${id}`, payload);
  return data.job;
}

export async function approveAiDocument(
  id: string,
  payload: { extractionVersion?: number; note?: string } = {},
): Promise<AiDocumentJobDto> {
  const { data } = await post<{ job: AiDocumentJobDto }>(`/ai/documents/${id}/approve`, payload);
  return data.job;
}

export async function importAiDocument(
  id: string,
  payload: { idempotencyKey?: string; expectedVersion?: number } = {},
): Promise<{ job: AiDocumentJobDto; idempotentReplay: boolean }> {
  const { data } = await post<{ job: AiDocumentJobDto; idempotentReplay: boolean }>(`/ai/documents/${id}/import`, payload);
  return data;
}

export async function rejectAiDocument(id: string, note?: string): Promise<AiDocumentJobDto> {
  const { data } = await post<{ job: AiDocumentJobDto }>(`/ai/documents/${id}/reject`, { note });
  return data.job;
}

export async function cancelAiDocument(id: string): Promise<AiDocumentJobDto> {
  const { data } = await post<{ job: AiDocumentJobDto }>(`/ai/documents/${id}/cancel`, {});
  return data.job;
}

export async function retryAiDocument(id: string): Promise<AiDocumentJobDto> {
  const { data } = await post<{ job: AiDocumentJobDto }>(`/ai/documents/${id}/retry`, {});
  return data.job;
}

export async function deleteAiDocument(id: string): Promise<void> {
  await del(`/ai/documents/${id}`);
}

export async function compareAiDocuments(leftJobId: string, rightJobId: string): Promise<{
  left: AiDocumentJobDto;
  right: AiDocumentJobDto;
  differences: Array<{ field: string; leftValue: unknown; rightValue: unknown }>;
}> {
  const { data } = await post<{
    left: AiDocumentJobDto;
    right: AiDocumentJobDto;
    differences: Array<{ field: string; leftValue: unknown; rightValue: unknown }>;
  }>('/ai/documents/compare', { leftJobId, rightJobId });
  return data;
}
