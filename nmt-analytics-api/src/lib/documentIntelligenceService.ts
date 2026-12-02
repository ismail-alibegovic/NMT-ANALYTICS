import crypto from 'crypto';
import { supabaseAdmin } from './supabase';
import { hasAccess } from '../types/roles';
import {
  assertPassengerCreationCapacity,
  DepartureCapacityExceededError,
  ReservationPartySizeExceededError,
} from './departureCapacity';
import {
  getOrgDocumentSettings,
  resolveOrgDocumentAiCapabilities,
  type OrgDocumentSettings,
} from './aiProviderCapabilities';
import {
  buildBulkPassengerExtraction,
  parseUploadedDocument,
  type AiDocumentType,
  type BulkPassengerRow,
  type DocumentValidationIssue,
} from './documentParsers';
import {
  buildOrgStoragePath,
  DocumentSecurityError,
  redactDocumentPii,
  validateUploadedDocument,
} from './documentSecurity';
import { normalizeCurrency } from './currency';

const DOCUMENTS_BUCKET = 'documents';
const SIGNED_URL_TTL_SECONDS = 300; // 5 minutes
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DocumentServiceError extends Error {
  statusCode: number;
  code: string;
  details?: any;

  constructor(statusCode: number, code: string, message: string, details?: any) {
    super(message);
    this.name = 'DocumentServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface SafeAiDocumentJobDto {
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
  processingMode: string;
  providerDisclosureAcknowledged: boolean;
  targetEntityType: string | null;
  targetEntityId: string | null;
  extractedData: Record<string, any>;
  editedData: Record<string, any>;
  validationIssues: DocumentValidationIssue[];
  warnings: string[];
  sourceReferences: Array<{ field: string; page?: number | null; excerpt?: string }>;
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

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`).join(',')}}`;
}

export function computeDocumentApprovalHash(params: {
  jobId: string;
  extractionVersion: number;
  documentType: string;
  targetEntityType: string | null;
  targetEntityId: string | null;
  editedData: Record<string, any>;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      stableStringify({
        jobId: params.jobId,
        extractionVersion: params.extractionVersion,
        documentType: params.documentType,
        targetEntityType: params.targetEntityType || null,
        targetEntityId: params.targetEntityId || null,
        editedData: params.editedData || {},
      }),
    )
    .digest('hex');
}

function toSafeDto(
  row: any,
  previewUrl: string | null = null,
  previewExpiresInSeconds: number | null = null,
): SafeAiDocumentJobDto {
  return {
    id: row.id,
    orgId: row.org_id,
    createdBy: row.created_by,
    documentId: row.document_id ?? null,
    conversationId: row.conversation_id ?? null,
    workflowId: row.workflow_id ?? null,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size || 0),
    sha256Hash: row.sha256_hash,
    documentType: row.document_type || 'unknown',
    status: row.status,
    processingMode: row.processing_mode || 'deterministic',
    providerDisclosureAcknowledged: Boolean(row.provider_disclosure_acknowledged),
    targetEntityType: row.target_entity_type ?? null,
    targetEntityId: row.target_entity_id ?? null,
    extractedData: row.extracted_data || {},
    editedData: row.edited_data || row.extracted_data || {},
    validationIssues: Array.isArray(row.validation_issues) ? row.validation_issues : [],
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
    sourceReferences: Array.isArray(row.source_references) ? row.source_references : [],
    extractionVersion: Number(row.extraction_version || 1),
    approvalHash: row.approval_hash ?? null,
    approvedBy: row.approved_by ?? null,
    approvedAt: row.approved_at ?? null,
    version: Number(row.version || 1),
    importIdempotencyKey: row.import_idempotency_key ?? null,
    importResult: row.import_result ?? null,
    importedBy: row.imported_by ?? null,
    importedAt: row.imported_at ?? null,
    errorMessage: row.error_message ?? null,
    retentionExpiresAt: row.retention_expires_at ?? null,
    previewUrl,
    previewExpiresInSeconds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function writeDocumentAuditLog(params: {
  orgId: string;
  userId: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'IMPORT' | 'STATUS_CHANGE';
  jobId: string;
  fileName: string;
  metadata?: Record<string, any>;
}) {
  try {
    await supabaseAdmin.from('audit_logs').insert({
      org_id: params.orgId,
      user_id: params.userId,
      action: params.action,
      entity: 'ai_document',
      entity_id: params.jobId,
      entity_name: params.fileName,
      metadata: params.metadata || {},
    });
  } catch {
    // Non-blocking audit trail
  }
}

async function enrichWithOrgDuplicateChecks(
  orgId: string,
  documentType: AiDocumentType,
  data: Record<string, any>,
  warnings: string[],
): Promise<{ data: Record<string, any>; warnings: string[] }> {
  const nextData = { ...data };
  const nextWarnings = [...warnings];

  try {
    if (documentType === 'passport') {
      const docNum = String(nextData.id_document_number || '').trim();
      const fullName = String(nextData.full_name || '').trim();
      const matches: Array<{ id: string; fullName: string; source: 'departure_passenger' | 'customer'; departureId?: string }> = [];

      if (docNum) {
        const { data: paxRows } = await supabaseAdmin
          .from('departure_passengers')
          .select('id, full_name, departure_id, id_document_number')
          .eq('org_id', orgId)
          .eq('id_document_number', docNum)
          .limit(5);
        for (const p of paxRows || []) {
          matches.push({ id: (p as any).id, fullName: (p as any).full_name, source: 'departure_passenger', departureId: (p as any).departure_id });
        }
      }
      if (fullName && matches.length === 0) {
        const { data: custRows } = await supabaseAdmin
          .from('customers')
          .select('id, full_name')
          .eq('org_id', orgId)
          .ilike('full_name', fullName)
          .limit(3);
        for (const c of custRows || []) {
          matches.push({ id: (c as any).id, fullName: (c as any).full_name, source: 'customer' });
        }
      }

      nextData.existingPassengerMatches = matches;
      if (matches.length > 0) {
        nextWarnings.push(`Found ${matches.length} existing passenger/customer match(es) in organization.`);
      }
    } else if (documentType === 'passenger_list' && Array.isArray(nextData.rows)) {
      const docNums = Array.from(
        new Set(
          nextData.rows
            .map((r: BulkPassengerRow) => r.id_document_number)
            .filter((n: any): n is string => typeof n === 'string' && n.length > 0),
        ),
      );

      if (docNums.length > 0) {
        const { data: existingRows } = await supabaseAdmin
          .from('departure_passengers')
          .select('id, full_name, id_document_number, departure_id')
          .eq('org_id', orgId)
          .in('id_document_number', docNums);
        const byDoc = new Map<string, any>();
        for (const row of existingRows || []) {
          byDoc.set(String((row as any).id_document_number).toUpperCase(), row);
        }

        let orgDupCount = 0;
        nextData.rows = nextData.rows.map((row: BulkPassengerRow) => {
          if (!row.id_document_number) return row;
          const hit = byDoc.get(row.id_document_number.toUpperCase());
          if (!hit) return row;
          orgDupCount++;
          return {
            ...row,
            duplicateType: row.duplicateType || 'existing_passenger',
            duplicatePassengerId: hit.id,
            warnings: Array.from(new Set([...row.warnings, `Matches existing passenger "${hit.full_name}" in organization.`])),
          };
        });
        if (orgDupCount > 0) {
          nextWarnings.push(`${orgDupCount} passenger row(s) match existing organization passenger records.`);
        }
      }
    } else if (documentType === 'hotel_offer') {
      const hotelName = String(nextData.hotel_name || '').trim();
      const supplierName = String(nextData.supplier_name || '').trim();
      if (hotelName) {
        const { data: hotels } = await supabaseAdmin
          .from('hotels')
          .select('id, name, destination')
          .eq('org_id', orgId)
          .ilike('name', `%${hotelName.slice(0, 60)}%`)
          .limit(5);
        nextData.matchingHotels = hotels || [];
      }
      if (supplierName) {
        const { data: suppliers } = await supabaseAdmin
          .from('suppliers')
          .select('id, name, currency')
          .eq('org_id', orgId)
          .ilike('name', `%${supplierName.slice(0, 60)}%`)
          .limit(5);
        nextData.matchingSuppliers = suppliers || [];
      }
    } else if (documentType === 'supplier_invoice') {
      const invoiceNumber = String(nextData.invoice_number || '').trim();
      const supplierName = String(nextData.supplier_name || '').trim();
      if (invoiceNumber) {
        const { data: payables } = await supabaseAdmin
          .from('supplier_payables')
          .select('id, invoice_number, amount, currency, status')
          .eq('org_id', orgId)
          .ilike('invoice_number', invoiceNumber)
          .limit(5);
        if (payables && payables.length > 0) {
          nextData.duplicatePayables = payables;
          nextWarnings.push(`Duplicate invoice reference "${invoiceNumber}" already exists in supplier payables.`);
          const extractedCurrency = String(nextData.currency || '').toUpperCase();
          if (extractedCurrency && payables.some((p: any) => String(p.currency || '').toUpperCase() !== extractedCurrency)) {
            nextWarnings.push('Currency mismatch detected against existing supplier payable record.');
          }
        }
      }
      if (supplierName) {
        const { data: suppliers } = await supabaseAdmin
          .from('suppliers')
          .select('id, name, currency')
          .eq('org_id', orgId)
          .ilike('name', `%${supplierName.slice(0, 60)}%`)
          .limit(5);
        nextData.matchingSuppliers = suppliers || [];
      }
    }
  } catch {
    // Non-blocking enrichment check
  }

  return { data: nextData, warnings: Array.from(new Set(nextWarnings)) };
}

function validateEditedExtraction(
  documentType: AiDocumentType,
  editedData: Record<string, any>,
): DocumentValidationIssue[] {
  const issues: DocumentValidationIssue[] = [];
  if (documentType === 'passport') {
    if (!String(editedData.full_name || '').trim()) {
      issues.push({ field: 'full_name', severity: 'error', code: 'MISSING_FIELD', message: 'Passenger full name is required.' });
    }
    if (!String(editedData.id_document_number || '').trim()) {
      issues.push({ field: 'id_document_number', severity: 'error', code: 'MISSING_FIELD', message: 'Document number is required.' });
    }
  } else if (documentType === 'passenger_list') {
    const rows: BulkPassengerRow[] = Array.isArray(editedData.rows) ? editedData.rows : [];
    const selectedRows = rows.filter((r) => r.selected !== false);
    if (selectedRows.length === 0) {
      issues.push({ field: 'rows', severity: 'error', code: 'NO_ROWS_SELECTED', message: 'Select at least one valid passenger row to import.' });
    }
    for (const r of selectedRows) {
      if (!String(r.full_name || '').trim()) {
        issues.push({ field: 'rows', severity: 'error', code: 'ROW_MISSING_NAME', message: `Row ${r.rowIndex + 1}: Full name is required.`, rowIndex: r.rowIndex });
      }
    }
  } else if (documentType === 'itinerary') {
    if (!String(editedData.title || '').trim()) {
      issues.push({ field: 'title', severity: 'error', code: 'MISSING_FIELD', message: 'Itinerary title is required.' });
    }
  } else if (documentType === 'hotel_offer') {
    if (!String(editedData.hotel_name || '').trim()) {
      issues.push({ field: 'hotel_name', severity: 'error', code: 'MISSING_FIELD', message: 'Hotel name is required.' });
    }
  } else if (documentType === 'flight_itinerary') {
    if (!String(editedData.airline || '').trim()) {
      issues.push({ field: 'airline', severity: 'error', code: 'MISSING_FIELD', message: 'Airline is required.' });
    }
    if (!String(editedData.flight_number || '').trim()) {
      issues.push({ field: 'flight_number', severity: 'error', code: 'MISSING_FIELD', message: 'Flight number is required.' });
    }
    if (!/^[A-Z]{3}$/.test(String(editedData.departure_airport || '').trim().toUpperCase())) {
      issues.push({ field: 'departure_airport', severity: 'error', code: 'INVALID_IATA', message: 'Valid 3-letter departure airport IATA code is required.' });
    }
    if (!/^[A-Z]{3}$/.test(String(editedData.arrival_airport || '').trim().toUpperCase())) {
      issues.push({ field: 'arrival_airport', severity: 'error', code: 'INVALID_IATA', message: 'Valid 3-letter arrival airport IATA code is required.' });
    }
    if (!String(editedData.departure_time || '').trim() || !String(editedData.arrival_time || '').trim()) {
      issues.push({ field: 'departure_time', severity: 'error', code: 'MISSING_FIELD', message: 'Departure and arrival ISO datetimes are required.' });
    }
  } else if (documentType === 'supplier_invoice') {
    if (!String(editedData.invoice_number || '').trim()) {
      issues.push({ field: 'invoice_number', severity: 'error', code: 'MISSING_FIELD', message: 'Invoice number is required.' });
    }
    if (editedData.total_mismatch) {
      issues.push({ field: 'total_amount', severity: 'error', code: 'INVOICE_TOTAL_MISMATCH', message: 'Invoice subtotal + tax must equal total amount.' });
    }
  }
  return issues;
}

export async function uploadAndProcessDocument(params: {
  orgId: string;
  userId: string;
  fileBuffer: Buffer;
  originalName: string;
  mimeType: string;
  documentTypeHint?: string;
  targetEntityType?: string | null;
  targetEntityId?: string | null;
  conversationId?: string | null;
  workflowId?: string | null;
  providerDisclosureAcknowledged?: boolean;
}): Promise<{ job: SafeAiDocumentJobDto; duplicateUploadOfJobId: string | null }> {
  let validated;
  try {
    validated = validateUploadedDocument({
      buffer: params.fileBuffer,
      originalName: params.originalName,
      declaredMimeType: params.mimeType,
    });
  } catch (err) {
    if (err instanceof DocumentSecurityError) {
      throw new DocumentServiceError(err.statusCode, err.code, err.message);
    }
    throw err;
  }

  const jobId = crypto.randomUUID();
  const storagePath = buildOrgStoragePath(params.orgId, jobId, validated.safeFileName);
  const capabilities = await resolveOrgDocumentAiCapabilities(params.orgId);

  // Check duplicate SHA-256 within same organization (warn without exposing other orgs)
  let duplicateUploadOfJobId: string | null = null;
  try {
    const { data: existingSha } = await supabaseAdmin
      .from('ai_document_jobs')
      .select('id, file_name')
      .eq('org_id', params.orgId)
      .eq('sha256_hash', validated.sha256Hash)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingSha?.id) {
      duplicateUploadOfJobId = existingSha.id;
    }
  } catch {
    // Non-blocking
  }

  // Upload to private Storage bucket (`documents`)
  const { error: uploadErr } = await supabaseAdmin.storage.from(DOCUMENTS_BUCKET).upload(storagePath, params.fileBuffer, {
    contentType: validated.canonicalMimeType,
    upsert: false,
  });
  if (uploadErr) {
    throw new DocumentServiceError(500, 'STORAGE_UPLOAD_FAILED', 'Failed to store uploaded document securely.');
  }

  const retentionExpiresAt = new Date(
    Date.now() + Math.max(1, capabilities.retentionDays) * 24 * 60 * 60 * 1000,
  ).toISOString();

  // Parse and extract structured fields (cleanup storage if parser throws an unrecoverable security error)
  let parsed;
  try {
    parsed = await parseUploadedDocument({
      buffer: params.fileBuffer,
      format: validated.format,
      canonicalMimeType: validated.canonicalMimeType,
      safeFileName: validated.safeFileName,
      orgId: params.orgId,
      userId: params.userId,
      documentTypeHint: params.documentTypeHint,
      capabilities,
      allowExternalVisionForUpload: Boolean(params.providerDisclosureAcknowledged),
    });
  } catch (err: any) {
    await supabaseAdmin.storage.from(DOCUMENTS_BUCKET).remove([storagePath]).catch(() => undefined);
    if (err instanceof DocumentSecurityError) {
      throw new DocumentServiceError(err.statusCode, err.code, err.message);
    }
    throw new DocumentServiceError(
      422,
      'DOCUMENT_PARSE_FAILED',
      redactDocumentPii(err?.message || 'Unable to parse uploaded document safely.'),
    );
  }

  const baseWarnings = [...parsed.warnings];
  if (duplicateUploadOfJobId) {
    baseWarnings.push(`Identical file checksum already uploaded in job ${duplicateUploadOfJobId.slice(0, 8)}.`);
  }

  const enriched = await enrichWithOrgDuplicateChecks(params.orgId, parsed.documentType, parsed.extractedData, baseWarnings);
  const editedData = { ...enriched.data };
  const initialStatus = parsed.processingMode === 'manual_fallback' || parsed.validationIssues.some((i) => i.severity === 'error')
    ? 'needs_review'
    : 'needs_review';

  const insertPayload: Record<string, any> = {
    id: jobId,
    org_id: params.orgId,
    created_by: params.userId,
    conversation_id: params.conversationId && UUID_RE.test(params.conversationId) ? params.conversationId : null,
    workflow_id: params.workflowId && UUID_RE.test(params.workflowId) ? params.workflowId : null,
    file_name: validated.safeFileName,
    mime_type: validated.canonicalMimeType,
    file_size: params.fileBuffer.length,
    sha256_hash: validated.sha256Hash,
    storage_path: storagePath,
    document_type: parsed.documentType,
    status: initialStatus,
    processing_mode: parsed.processingMode,
    provider_disclosure_acknowledged: Boolean(params.providerDisclosureAcknowledged),
    target_entity_type: params.targetEntityType || null,
    target_entity_id: params.targetEntityId && UUID_RE.test(params.targetEntityId) ? params.targetEntityId : null,
    extracted_data: enriched.data,
    edited_data: editedData,
    validation_issues: parsed.validationIssues,
    warnings: enriched.warnings,
    source_references: parsed.sourceReferences,
    extraction_version: 1,
    version: 1,
    retention_expires_at: retentionExpiresAt,
  };

  const { data: row, error: dbErr } = await supabaseAdmin
    .from('ai_document_jobs')
    .insert(insertPayload)
    .select('*')
    .single();

  if (dbErr || !row) {
    await supabaseAdmin.storage.from(DOCUMENTS_BUCKET).remove([storagePath]).catch(() => undefined);
    throw new DocumentServiceError(500, 'DB_INSERT_FAILED', dbErr?.message || 'Failed to save document processing job.');
  }

  // Generate 5-minute signed preview URL for creator
  const signed = await supabaseAdmin.storage.from(DOCUMENTS_BUCKET).createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);
  const previewUrl = signed?.data?.signedUrl || null;

  await writeDocumentAuditLog({
    orgId: params.orgId,
    userId: params.userId,
    action: 'CREATE',
    jobId,
    fileName: validated.safeFileName,
    metadata: {
      documentType: parsed.documentType,
      processingMode: parsed.processingMode,
      fileSize: params.fileBuffer.length,
    },
  });

  return {
    job: toSafeDto(row, previewUrl, previewUrl ? SIGNED_URL_TTL_SECONDS : null),
    duplicateUploadOfJobId,
  };
}

export async function listDocumentJobs(
  orgId: string,
  filters: { status?: string; documentType?: string; limit?: number } = {},
): Promise<SafeAiDocumentJobDto[]> {
  let query = supabaseAdmin
    .from('ai_document_jobs')
    .select('*')
    .eq('org_id', orgId)
    .order('created_at', { ascending: false })
    .limit(Math.min(100, Math.max(1, filters.limit || 40)));

  if (filters.status) query = query.eq('status', filters.status);
  if (filters.documentType) query = query.eq('document_type', filters.documentType);

  const { data, error } = await query;
  if (error) {
    throw new DocumentServiceError(500, 'QUERY_FAILED', 'Failed to list document intelligence jobs.');
  }
  return (data || []).map((row) => toSafeDto(row));
}

export async function getDocumentJob(
  orgId: string,
  jobId: string,
  includePreviewUrl = true,
): Promise<SafeAiDocumentJobDto> {
  if (!UUID_RE.test(jobId)) {
    throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid document job ID.');
  }
  const { data: row, error } = await supabaseAdmin
    .from('ai_document_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('org_id', orgId)
    .maybeSingle();

  if (error) {
    throw new DocumentServiceError(500, 'QUERY_FAILED', 'Failed to load document job.');
  }
  if (!row) {
    throw new DocumentServiceError(404, 'NOT_FOUND', 'Document job not found.');
  }

  let previewUrl: string | null = null;
  if (includePreviewUrl && row.storage_path) {
    const signed = await supabaseAdmin.storage
      .from(DOCUMENTS_BUCKET)
      .createSignedUrl(row.storage_path, SIGNED_URL_TTL_SECONDS);
    previewUrl = signed?.data?.signedUrl || null;
  }

  return toSafeDto(row, previewUrl, previewUrl ? SIGNED_URL_TTL_SECONDS : null);
}

export async function updateDocumentJob(params: {
  orgId: string;
  userId: string;
  jobId: string;
  documentType?: AiDocumentType;
  targetEntityType?: string | null;
  targetEntityId?: string | null;
  editedData?: Record<string, any>;
  columnMapping?: Record<string, string>;
  expectedVersion?: number;
}): Promise<SafeAiDocumentJobDto> {
  const { orgId, userId, jobId } = params;
  if (!UUID_RE.test(jobId)) {
    throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid document job ID.');
  }

  const { data: existing, error } = await supabaseAdmin
    .from('ai_document_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('org_id', orgId)
    .maybeSingle();

  if (error || !existing) {
    throw new DocumentServiceError(404, 'NOT_FOUND', 'Document job not found.');
  }

  if (existing.status === 'imported') {
    throw new DocumentServiceError(409, 'ALREADY_IMPORTED', 'Imported document jobs cannot be edited retroactively.');
  }
  if (params.expectedVersion !== undefined && Number(existing.version) !== params.expectedVersion) {
    throw new DocumentServiceError(409, 'VERSION_CONFLICT', 'Document job was updated concurrently; please refresh and review.');
  }

  const nextDocType: AiDocumentType = params.documentType || existing.document_type;
  let nextEditedData: Record<string, any> = {
    ...(existing.edited_data || existing.extracted_data || {}),
    ...(params.editedData || {}),
  };

  let nextIssues: DocumentValidationIssue[];
  let nextWarnings: string[] = Array.isArray(existing.warnings) ? [...existing.warnings] : [];

  if (nextDocType === 'passenger_list' && params.columnMapping && Array.isArray(nextEditedData.headers) && Array.isArray(nextEditedData.rawRows)) {
    const rebuilt = buildBulkPassengerExtraction({
      headers: nextEditedData.headers,
      rawRows: nextEditedData.rawRows,
      columnMapping: params.columnMapping,
    });
    nextEditedData = {
      ...nextEditedData,
      ...rebuilt.extractedData,
    };
    nextIssues = rebuilt.validationIssues;
    nextWarnings = rebuilt.warnings;
  } else {
    nextIssues = validateEditedExtraction(nextDocType, nextEditedData);
  }

  const nextExtractionVersion = Number(existing.extraction_version || 1) + 1;
  const nextVersion = Number(existing.version || 1) + 1;
  const hadApproval = Boolean(existing.approval_hash);

  const updateFields: Record<string, any> = {
    document_type: nextDocType,
    target_entity_type: params.targetEntityType !== undefined ? params.targetEntityType : existing.target_entity_type,
    target_entity_id: params.targetEntityId !== undefined ? params.targetEntityId : existing.target_entity_id,
    edited_data: nextEditedData,
    validation_issues: nextIssues,
    warnings: nextWarnings,
    extraction_version: nextExtractionVersion,
    version: nextVersion,
    approval_hash: null,
    approved_by: null,
    approved_at: null,
    status: existing.status === 'rejected' || existing.status === 'cancelled' ? 'needs_review' : 'needs_review',
    updated_at: new Date().toISOString(),
  };

  const { data: updated, error: updateErr } = await supabaseAdmin
    .from('ai_document_jobs')
    .update(updateFields)
    .eq('id', jobId)
    .eq('org_id', orgId)
    .eq('version', Number(existing.version))
    .select('*')
    .maybeSingle();

  if (updateErr || !updated) {
    throw new DocumentServiceError(409, 'VERSION_CONFLICT', 'Failed to update document job (concurrent update detected).');
  }

  if (hadApproval && existing.approval_hash) {
    await supabaseAdmin.from('ai_document_approvals').insert({
      job_id: jobId,
      org_id: orgId,
      acted_by: userId,
      extraction_version: Number(existing.extraction_version),
      approval_hash: existing.approval_hash,
      decision: 'revoked',
      note: 'Extraction edited after previous approval.',
    });
  }

  await writeDocumentAuditLog({
    orgId,
    userId,
    action: 'UPDATE',
    jobId,
    fileName: existing.file_name,
    metadata: { extractionVersion: nextExtractionVersion, revokedPreviousApproval: hadApproval },
  });

  return toSafeDto(updated);
}

export async function approveDocumentJob(params: {
  orgId: string;
  userId: string;
  jobId: string;
  extractionVersion?: number;
  note?: string;
}): Promise<SafeAiDocumentJobDto> {
  const { orgId, userId, jobId } = params;
  if (!UUID_RE.test(jobId)) {
    throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid document job ID.');
  }

  const { data: existing } = await supabaseAdmin
    .from('ai_document_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('org_id', orgId)
    .maybeSingle();

  if (!existing) {
    throw new DocumentServiceError(404, 'NOT_FOUND', 'Document job not found.');
  }
  if (existing.status === 'imported') {
    throw new DocumentServiceError(409, 'ALREADY_IMPORTED', 'Document has already been imported.');
  }
  if (params.extractionVersion !== undefined && Number(existing.extraction_version) !== params.extractionVersion) {
    throw new DocumentServiceError(
      409,
      'APPROVAL_STALE',
      'Document extraction changed since review started; reload the latest version before approving.',
    );
  }

  const editedData = existing.edited_data || existing.extracted_data || {};
  const issues = validateEditedExtraction(existing.document_type, editedData);
  const blocking = issues.filter((i) => i.severity === 'error');
  if (blocking.length > 0) {
    throw new DocumentServiceError(400, 'VALIDATION_ERROR', blocking[0].message, { issues: blocking });
  }

  const approvalHash = computeDocumentApprovalHash({
    jobId,
    extractionVersion: Number(existing.extraction_version),
    documentType: existing.document_type,
    targetEntityType: existing.target_entity_type,
    targetEntityId: existing.target_entity_id,
    editedData,
  });

  const nowIso = new Date().toISOString();
  const nextVersion = Number(existing.version || 1) + 1;

  const { data: updated, error: updErr } = await supabaseAdmin
    .from('ai_document_jobs')
    .update({
      status: 'ready_for_import',
      approval_hash: approvalHash,
      approved_by: userId,
      approved_at: nowIso,
      validation_issues: issues,
      version: nextVersion,
      updated_at: nowIso,
    })
    .eq('id', jobId)
    .eq('org_id', orgId)
    .eq('version', Number(existing.version))
    .select('*')
    .maybeSingle();

  if (updErr || !updated) {
    throw new DocumentServiceError(409, 'VERSION_CONFLICT', 'Concurrent change detected while approving document.');
  }

  await supabaseAdmin.from('ai_document_approvals').insert({
    job_id: jobId,
    org_id: orgId,
    acted_by: userId,
    extraction_version: Number(existing.extraction_version),
    approval_hash: approvalHash,
    decision: 'approved',
    note: params.note ? params.note.slice(0, 500) : null,
  });

  await writeDocumentAuditLog({
    orgId,
    userId,
    action: 'STATUS_CHANGE',
    jobId,
    fileName: existing.file_name,
    metadata: { status: 'ready_for_import', extractionVersion: existing.extraction_version },
  });

  return toSafeDto(updated);
}

async function resolveTargetReservationAndDeparture(
  orgId: string,
  editedData: Record<string, any>,
  targetEntityType: string | null,
  targetEntityId: string | null,
): Promise<{ reservationId: string; departureId: string }> {
  let reservationId = String(editedData.targetReservationId || (targetEntityType === 'reservation' ? targetEntityId : '') || '').trim();
  let departureId = String(editedData.targetDepartureId || (targetEntityType === 'departure' ? targetEntityId : '') || '').trim();

  if (reservationId) {
    if (!UUID_RE.test(reservationId)) {
      throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid target reservation ID.');
    }
    const { data: reservation } = await supabaseAdmin
      .from('reservations')
      .select('id, departure_id')
      .eq('id', reservationId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (!reservation) {
      throw new DocumentServiceError(404, 'RESERVATION_NOT_FOUND', 'Target reservation was not found in your organization.');
    }
    if (!departureId) departureId = (reservation as any).departure_id;
  }

  if (!reservationId && departureId) {
    if (!UUID_RE.test(departureId)) {
      throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid target departure ID.');
    }
    throw new DocumentServiceError(
      400,
      'RESERVATION_REQUIRED',
      'Select an authorized reservation for the target departure before importing passengers.',
    );
  }

  if (!reservationId || !departureId) {
    throw new DocumentServiceError(
      400,
      'TARGET_REQUIRED',
      'Target reservation and departure must be selected before importing passengers.',
    );
  }

  const { data: dep } = await supabaseAdmin
    .from('departures')
    .select('id')
    .eq('id', departureId)
    .eq('org_id', orgId)
    .maybeSingle();
  if (!dep) {
    throw new DocumentServiceError(404, 'DEPARTURE_NOT_FOUND', 'Target departure was not found in your organization.');
  }

  return { reservationId, departureId };
}

export async function importApprovedDocument(params: {
  orgId: string;
  userId: string;
  userRole: string;
  jobId: string;
  idempotencyKey?: string;
  expectedVersion?: number;
}): Promise<{ job: SafeAiDocumentJobDto; idempotentReplay: boolean }> {
  const { orgId, userId, userRole, jobId } = params;
  if (!UUID_RE.test(jobId)) {
    throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid document job ID.');
  }

  const idempotencyKey = (params.idempotencyKey || `doc-import-${jobId}`).trim().slice(0, 128);

  // Check idempotent replay first
  const { data: existingByKey } = await supabaseAdmin
    .from('ai_document_jobs')
    .select('*')
    .eq('org_id', orgId)
    .eq('import_idempotency_key', idempotencyKey)
    .maybeSingle();
  if (existingByKey && existingByKey.status === 'imported') {
    return { job: toSafeDto(existingByKey), idempotentReplay: true };
  }

  const { data: job } = await supabaseAdmin
    .from('ai_document_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('org_id', orgId)
    .maybeSingle();

  if (!job) {
    throw new DocumentServiceError(404, 'NOT_FOUND', 'Document job not found.');
  }
  if (job.status === 'imported') {
    return { job: toSafeDto(job), idempotentReplay: true };
  }
  if (params.expectedVersion !== undefined && Number(job.version) !== params.expectedVersion) {
    throw new DocumentServiceError(409, 'VERSION_CONFLICT', 'Document job changed concurrently; reload and approve before importing.');
  }
  if (job.status !== 'ready_for_import' || !job.approval_hash) {
    throw new DocumentServiceError(
      400,
      'APPROVAL_REQUIRED',
      'Explicit human approval is required before importing extracted document data.',
    );
  }

  const editedData = job.edited_data || job.extracted_data || {};
  const expectedHash = computeDocumentApprovalHash({
    jobId,
    extractionVersion: Number(job.extraction_version),
    documentType: job.document_type,
    targetEntityType: job.target_entity_type,
    targetEntityId: job.target_entity_id,
    editedData,
  });
  if (expectedHash !== job.approval_hash) {
    throw new DocumentServiceError(
      409,
      'APPROVAL_HASH_MISMATCH',
      'Edited document payload no longer matches the approved snapshot; please re-approve.',
    );
  }

  // RBAC check for manager-only catalog entities
  const docType = job.document_type as AiDocumentType;
  if ((docType === 'hotel_offer' || docType === 'flight_itinerary') && !hasAccess('manager', userRole)) {
    throw new DocumentServiceError(
      403,
      'INSUFFICIENT_ROLE',
      'Manager or higher role is required to import hotels or flights.',
    );
  }

  let importResult: Record<string, any> = {};
  let nextEditedData = { ...editedData };

  try {
    if (docType === 'passport') {
      const existingPassengerId = String(editedData.targetExistingPassengerId || '').trim();
      if (existingPassengerId && UUID_RE.test(existingPassengerId)) {
        const { data: paxRow } = await supabaseAdmin
          .from('departure_passengers')
          .select('id')
          .eq('id', existingPassengerId)
          .eq('org_id', orgId)
          .maybeSingle();
        if (!paxRow) {
          throw new DocumentServiceError(404, 'PASSENGER_NOT_FOUND', 'Selected existing passenger not found in organization.');
        }
        const { error: paxUpdErr } = await supabaseAdmin
          .from('departure_passengers')
          .update({
            full_name: String(editedData.full_name || '').trim(),
            id_document_number: String(editedData.id_document_number || '').trim() || null,
            id_document_type: 'passport',
            nationality: editedData.nationality || null,
            date_of_birth: editedData.date_of_birth || null,
            id_document_expiry: editedData.id_document_expiry || null,
          })
          .eq('id', existingPassengerId)
          .eq('org_id', orgId);
        if (paxUpdErr) throw new Error(paxUpdErr.message);
        importResult = { entityType: 'departure_passenger', entityId: existingPassengerId, mode: 'updated' };
      } else {
        const { reservationId, departureId } = await resolveTargetReservationAndDeparture(
          orgId,
          editedData,
          job.target_entity_type,
          job.target_entity_id,
        );
        await assertPassengerCreationCapacity(orgId, reservationId, departureId, 1);
        const { data: inserted, error: insErr } = await supabaseAdmin
          .from('departure_passengers')
          .insert({
            org_id: orgId,
            reservation_id: reservationId,
            departure_id: departureId,
            full_name: String(editedData.full_name || '').trim(),
            id_document_number: String(editedData.id_document_number || '').trim() || null,
            id_document_type: 'passport',
            nationality: editedData.nationality || null,
            date_of_birth: editedData.date_of_birth || null,
            id_document_expiry: editedData.id_document_expiry || null,
            notes: editedData.notes || null,
          })
          .select('id')
          .single();
        if (insErr || !inserted) throw new Error(insErr?.message || 'Failed to insert passenger');
        importResult = {
          entityType: 'departure_passenger',
          entityId: inserted.id,
          reservationId,
          departureId,
          mode: 'created',
        };
      }
    } else if (docType === 'passenger_list') {
      const { reservationId, departureId } = await resolveTargetReservationAndDeparture(
        orgId,
        editedData,
        job.target_entity_type,
        job.target_entity_id,
      );
      const allRows: BulkPassengerRow[] = Array.isArray(editedData.rows) ? editedData.rows : [];
      const toImport = allRows.filter((r) => r.selected !== false && !r.imported && r.errors.length === 0);
      if (toImport.length === 0) {
        throw new DocumentServiceError(400, 'NO_ROWS_TO_IMPORT', 'No valid selected unimported rows remain.');
      }

      // Enforce departure capacity + reservation party_size atomically BEFORE inserting
      await assertPassengerCreationCapacity(orgId, reservationId, departureId, toImport.length);

      const importedIndices = new Set<number>();
      const createdIds: string[] = [];
      const failedRows: Array<{ rowIndex: number; error: string }> = [];

      for (const row of toImport) {
        const { data: inserted, error: insErr } = await supabaseAdmin
          .from('departure_passengers')
          .insert({
            org_id: orgId,
            reservation_id: reservationId,
            departure_id: departureId,
            full_name: row.full_name,
            id_document_number: row.id_document_number || null,
            id_document_type: row.id_document_type || 'none',
            nationality: row.nationality || null,
            date_of_birth: row.date_of_birth || null,
            id_document_expiry: row.id_document_expiry || null,
            phone: row.phone || null,
            email: row.email || null,
            notes: row.notes || null,
          })
          .select('id')
          .single();

        if (insErr || !inserted) {
          failedRows.push({ rowIndex: row.rowIndex, error: insErr?.message || 'Insert failed' });
        } else {
          importedIndices.add(row.rowIndex);
          createdIds.push(inserted.id);
        }
      }

      nextEditedData = {
        ...editedData,
        rows: allRows.map((r) => (importedIndices.has(r.rowIndex) ? { ...r, imported: true } : r)),
      };

      if (failedRows.length > 0 && createdIds.length === 0) {
        throw new DocumentServiceError(500, 'BULK_IMPORT_FAILED', failedRows[0].error, { failedRows });
      }

      importResult = {
        entityType: 'departure_passengers',
        reservationId,
        departureId,
        importedCount: createdIds.length,
        failedCount: failedRows.length,
        createdIds,
        failedRows,
        partialSuccess: failedRows.length > 0,
      };
    } else if (docType === 'itinerary') {
      const { data: itinerary, error: itErr } = await supabaseAdmin
        .from('itineraries')
        .insert({
          org_id: orgId,
          title: String(editedData.title || job.file_name).trim(),
          trip_type: 'scheduled_group',
          status: 'draft',
          destination: editedData.destination || null,
          travel_start: editedData.start_date || null,
          travel_end: editedData.end_date || null,
          travelers: 1,
          currency: normalizeCurrency(editedData.currency || 'BAM'),
        })
        .select('id')
        .single();
      if (itErr || !itinerary) throw new Error(itErr?.message || 'Failed to create itinerary');

      const { data: versionRow, error: verErr } = await supabaseAdmin
        .from('itinerary_versions')
        .insert({
          org_id: orgId,
          itinerary_id: itinerary.id,
          version_number: 1,
          name: 'Imported from document',
          summary: [editedData.accommodation_summary, editedData.transport_summary].filter(Boolean).join(' | ') || null,
          internal_notes: [
            editedData.included_services ? `Included: ${editedData.included_services}` : '',
            editedData.excluded_services ? `Excluded: ${editedData.excluded_services}` : '',
          ]
            .filter(Boolean)
            .join('\n') || null,
        })
        .select('id')
        .single();
      if (verErr || !versionRow) {
        await supabaseAdmin.from('itineraries').delete().eq('id', itinerary.id).eq('org_id', orgId);
        throw new Error(verErr?.message || 'Failed to create itinerary version');
      }

      const items = Array.isArray(editedData.items) ? editedData.items : [];
      if (items.length > 0) {
        const rowsToInsert = items.map((item: any, idx: number) => ({
          org_id: orgId,
          itinerary_version_id: versionRow.id,
          day_number: Math.max(1, Number(item.dayNumber || idx + 1)),
          sort_order: idx,
          title: String(item.title || `Day ${idx + 1}`).slice(0, 200),
          description: item.description || null,
          location: item.location || editedData.destination || null,
          category: item.category || 'activity',
          quantity: 1,
          unit: 'fixed',
          net_unit_price: 0,
          currency: 'BAM',
          markup_percent: 0,
          included: true,
        }));
        const { error: itemsErr } = await supabaseAdmin.from('itinerary_items').insert(rowsToInsert);
        if (itemsErr) throw new Error(itemsErr.message);
      }

      importResult = {
        entityType: 'itinerary',
        entityId: itinerary.id,
        itemsCreated: items.length,
        status: 'draft',
      };
    } else if (docType === 'hotel_offer') {
      const rooms = Array.isArray(editedData.rooms) ? editedData.rooms : [];
      const totalRooms = rooms.reduce((acc: number, r: any) => acc + Math.max(0, Number(r.quantity || 1)), 0);
      const { data: hotel, error: hErr } = await supabaseAdmin.rpc('create_hotel_inventory', {
        p_org_id: orgId,
        p_hotel: {
          name: String(editedData.hotel_name).trim(),
          destination: String(editedData.destination || 'Unspecified').trim(),
          contact: editedData.supplier_name || undefined,
          totalRooms,
          description: `Draft imported from document (${editedData.offer_status || 'unconfirmed_offer'}). Ref: ${editedData.supplier_reference || 'N/A'}`,
        },
      });
      if (hErr || !hotel) throw new Error(hErr?.message || 'Failed to create hotel draft');
      importResult = {
        entityType: 'hotel',
        entityId: (hotel as any).id,
        offerStatus: editedData.offer_status || 'unconfirmed_offer',
        draftOnly: true,
      };
    } else if (docType === 'flight_itinerary') {
      const { data: flight, error: fErr } = await supabaseAdmin
        .from('flights')
        .insert({
          org_id: orgId,
          airline: String(editedData.airline).trim(),
          flight_number: String(editedData.flight_number).trim().toUpperCase(),
          departure_airport: String(editedData.departure_airport).trim().toUpperCase(),
          arrival_airport: String(editedData.arrival_airport).trim().toUpperCase(),
          departure_time: String(editedData.departure_time),
          arrival_time: String(editedData.arrival_time),
          capacity: 180,
          base_price: Math.max(0, Number(editedData.base_price || 0)),
          currency: normalizeCurrency(editedData.currency || 'EUR'),
          notes: `Draft from document (PNR: ${editedData.booking_reference || 'N/A'}). Not live status verified.`,
          active: false,
        })
        .select('id')
        .single();
      if (fErr || !flight) throw new Error(fErr?.message || 'Failed to create flight draft');
      importResult = {
        entityType: 'flight',
        entityId: flight.id,
        liveStatusVerified: false,
        draftOnly: true,
      };
    } else if (docType === 'supplier_invoice' || docType === 'contract' || docType === 'unknown') {
      // Strictly draft/review recording only: NEVER post financial ledger entries, mark paid, record payments, issue refunds, or execute contracts.
      importResult = {
        entityType: docType,
        draftReviewRecorded: true,
        financialPostingBlocked: true,
        autoExecutionBlocked: true,
        reviewedAt: new Date().toISOString(),
      };
    }
  } catch (err: any) {
    if (err instanceof DepartureCapacityExceededError) {
      throw new DocumentServiceError(409, 'DEPARTURE_CAPACITY_EXCEEDED', 'Target departure does not have enough remaining capacity.', err.details);
    }
    if (err instanceof ReservationPartySizeExceededError) {
      throw new DocumentServiceError(409, 'RESERVATION_PARTY_SIZE_EXCEEDED', 'Target reservation party size limit would be exceeded.', err.details);
    }
    if (err instanceof DocumentServiceError) throw err;
    throw new DocumentServiceError(500, 'IMPORT_EXECUTION_FAILED', redactDocumentPii(err?.message || 'Import execution failed.'));
  }

  const hasPartialFailure = Boolean(importResult.partialSuccess);
  const nowIso = new Date().toISOString();
  const nextStatus = hasPartialFailure ? 'ready_for_import' : 'imported';
  const nextVersion = Number(job.version) + 1;

  const { data: finalized, error: finErr } = await supabaseAdmin
    .from('ai_document_jobs')
    .update({
      status: nextStatus,
      edited_data: nextEditedData,
      import_idempotency_key: hasPartialFailure ? null : idempotencyKey,
      import_result: importResult,
      imported_by: userId,
      imported_at: nowIso,
      version: nextVersion,
      updated_at: nowIso,
    })
    .eq('id', jobId)
    .eq('org_id', orgId)
    .select('*')
    .single();

  if (finErr || !finalized) {
    throw new DocumentServiceError(500, 'FINALIZE_FAILED', 'Import succeeded but job status update failed.');
  }

  await writeDocumentAuditLog({
    orgId,
    userId,
    action: 'IMPORT',
    jobId,
    fileName: job.file_name,
    metadata: {
      documentType: docType,
      importResult: {
        entityType: importResult.entityType,
        entityId: importResult.entityId || null,
        importedCount: importResult.importedCount || null,
      },
    },
  });

  return { job: toSafeDto(finalized), idempotentReplay: false };
}

export async function rejectOrCancelDocumentJob(params: {
  orgId: string;
  userId: string;
  jobId: string;
  targetStatus: 'rejected' | 'cancelled';
  note?: string;
}): Promise<SafeAiDocumentJobDto> {
  const { orgId, userId, jobId, targetStatus, note } = params;
  if (!UUID_RE.test(jobId)) {
    throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid document job ID.');
  }
  const { data: existing } = await supabaseAdmin
    .from('ai_document_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('org_id', orgId)
    .maybeSingle();
  if (!existing) {
    throw new DocumentServiceError(404, 'NOT_FOUND', 'Document job not found.');
  }
  if (existing.status === 'imported') {
    throw new DocumentServiceError(409, 'ALREADY_IMPORTED', 'Imported documents cannot be cancelled or rejected.');
  }

  const { data: updated, error } = await supabaseAdmin
    .from('ai_document_jobs')
    .update({
      status: targetStatus,
      approval_hash: null,
      approved_by: null,
      approved_at: null,
      version: Number(existing.version) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', jobId)
    .eq('org_id', orgId)
    .select('*')
    .single();

  if (error || !updated) {
    throw new DocumentServiceError(500, 'UPDATE_FAILED', 'Failed to update document status.');
  }

  if (existing.approval_hash) {
    await supabaseAdmin.from('ai_document_approvals').insert({
      job_id: jobId,
      org_id: orgId,
      acted_by: userId,
      extraction_version: Number(existing.extraction_version),
      approval_hash: existing.approval_hash,
      decision: 'rejected',
      note: note ? note.slice(0, 500) : null,
    });
  }

  await writeDocumentAuditLog({
    orgId,
    userId,
    action: 'STATUS_CHANGE',
    jobId,
    fileName: existing.file_name,
    metadata: { status: targetStatus },
  });

  return toSafeDto(updated);
}

export async function retryDocumentJob(orgId: string, userId: string, jobId: string): Promise<SafeAiDocumentJobDto> {
  if (!UUID_RE.test(jobId)) {
    throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid document job ID.');
  }
  const { data: existing } = await supabaseAdmin
    .from('ai_document_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('org_id', orgId)
    .maybeSingle();
  if (!existing) {
    throw new DocumentServiceError(404, 'NOT_FOUND', 'Document job not found.');
  }
  if (existing.status === 'imported') {
    throw new DocumentServiceError(409, 'ALREADY_IMPORTED', 'Already imported document does not need reprocessing.');
  }

  const { data: blob, error: dlErr } = await supabaseAdmin.storage.from(DOCUMENTS_BUCKET).download(existing.storage_path);
  if (dlErr || !blob) {
    throw new DocumentServiceError(404, 'STORAGE_OBJECT_MISSING', 'Stored document binary is unavailable.');
  }
  const buffer = Buffer.from(await blob.arrayBuffer());
  const validated = validateUploadedDocument({
    buffer,
    originalName: existing.file_name,
    declaredMimeType: existing.mime_type,
  });
  const capabilities = await resolveOrgDocumentAiCapabilities(orgId);
  const parsed = await parseUploadedDocument({
    buffer,
    format: validated.format,
    canonicalMimeType: validated.canonicalMimeType,
    safeFileName: validated.safeFileName,
    orgId,
    userId,
    documentTypeHint: existing.document_type,
    capabilities,
    allowExternalVisionForUpload: Boolean(existing.provider_disclosure_acknowledged),
  });
  const enriched = await enrichWithOrgDuplicateChecks(orgId, parsed.documentType, parsed.extractedData, parsed.warnings);

  const { data: updated, error: updErr } = await supabaseAdmin
    .from('ai_document_jobs')
    .update({
      document_type: parsed.documentType,
      processing_mode: parsed.processingMode,
      status: 'needs_review',
      extracted_data: enriched.data,
      edited_data: enriched.data,
      validation_issues: parsed.validationIssues,
      warnings: enriched.warnings,
      source_references: parsed.sourceReferences,
      extraction_version: Number(existing.extraction_version) + 1,
      version: Number(existing.version) + 1,
      approval_hash: null,
      approved_by: null,
      approved_at: null,
      error_message: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', jobId)
    .eq('org_id', orgId)
    .select('*')
    .single();

  if (updErr || !updated) {
    throw new DocumentServiceError(500, 'RETRY_FAILED', 'Failed to reprocess document.');
  }

  return toSafeDto(updated);
}

export async function deleteDocumentJob(orgId: string, userId: string, jobId: string): Promise<void> {
  if (!UUID_RE.test(jobId)) {
    throw new DocumentServiceError(400, 'VALIDATION_ERROR', 'Invalid document job ID.');
  }
  const { data: existing } = await supabaseAdmin
    .from('ai_document_jobs')
    .select('id, file_name, storage_path')
    .eq('id', jobId)
    .eq('org_id', orgId)
    .maybeSingle();

  if (!existing) {
    throw new DocumentServiceError(404, 'NOT_FOUND', 'Document job not found.');
  }

  if (existing.storage_path) {
    await supabaseAdmin.storage.from(DOCUMENTS_BUCKET).remove([existing.storage_path]).catch(() => undefined);
  }

  const { error } = await supabaseAdmin
    .from('ai_document_jobs')
    .delete()
    .eq('id', jobId)
    .eq('org_id', orgId);
  if (error) {
    throw new DocumentServiceError(500, 'DELETE_FAILED', 'Failed to delete document job.');
  }

  await writeDocumentAuditLog({
    orgId,
    userId,
    action: 'DELETE',
    jobId,
    fileName: existing.file_name,
  });
}

export async function updateOrgDocumentSettings(params: {
  orgId: string;
  userId: string;
  allowExternalVisionProcessing?: boolean;
  retentionDays?: number;
}): Promise<OrgDocumentSettings> {
  const current = await getOrgDocumentSettings(params.orgId);
  const nextAllow =
    params.allowExternalVisionProcessing !== undefined
      ? params.allowExternalVisionProcessing
      : current.allowExternalVisionProcessing;
  const nextRetention =
    params.retentionDays !== undefined
      ? Math.min(3650, Math.max(1, Math.round(params.retentionDays)))
      : current.retentionDays;
  const nowIso = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from('ai_document_settings')
    .upsert(
      {
        org_id: params.orgId,
        allow_external_vision_processing: nextAllow,
        external_disclosure_acknowledged_at: nextAllow ? nowIso : current.externalDisclosureAcknowledgedAt,
        external_disclosure_acknowledged_by: nextAllow ? params.userId : current.externalDisclosureAcknowledgedBy,
        retention_days: nextRetention,
        updated_at: nowIso,
      },
      { onConflict: 'org_id' },
    )
    .select('*')
    .single();

  if (error || !data) {
    throw new DocumentServiceError(500, 'SETTINGS_SAVE_FAILED', 'Failed to update document intelligence settings.');
  }

  return {
    orgId: params.orgId,
    allowExternalVisionProcessing: Boolean((data as any).allow_external_vision_processing),
    externalDisclosureAcknowledgedAt: (data as any).external_disclosure_acknowledged_at ?? null,
    externalDisclosureAcknowledgedBy: (data as any).external_disclosure_acknowledged_by ?? null,
    retentionDays: Number((data as any).retention_days ?? 90),
    updatedAt: (data as any).updated_at ?? nowIso,
  };
}

export async function compareDocumentJobs(
  orgId: string,
  jobIdA: string,
  jobIdB: string,
): Promise<{
  left: SafeAiDocumentJobDto;
  right: SafeAiDocumentJobDto;
  differences: Array<{ field: string; leftValue: unknown; rightValue: unknown }>;
}> {
  const [left, right] = await Promise.all([
    getDocumentJob(orgId, jobIdA, false),
    getDocumentJob(orgId, jobIdB, false),
  ]);

  const keys = Array.from(new Set([...Object.keys(left.editedData), ...Object.keys(right.editedData)])).filter(
    (k) => !['matchingHotels', 'matchingSuppliers', 'existingPassengerMatches', 'duplicatePayables'].includes(k),
  );

  const differences: Array<{ field: string; leftValue: unknown; rightValue: unknown }> = [];
  for (const key of keys) {
    const lv = left.editedData[key] ?? null;
    const rv = right.editedData[key] ?? null;
    if (JSON.stringify(lv) !== JSON.stringify(rv)) {
      differences.push({ field: key, leftValue: lv, rightValue: rv });
    }
  }

  return { left, right, differences };
}
