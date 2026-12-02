# Document Intelligence Privacy, Storage & Retention Policy

## Storage & Access Control

- **Private Bucket Only:** All Milestone 13 document uploads are stored in the private Supabase Storage bucket `documents` (`public: false`) under `${orgId}/ai-documents/${jobId}_${safeFileName}`.
- **Short-Lived Signed URLs:** Preview URLs returned by `GET /api/ai/documents/:id` expire after **300 seconds (5 minutes)** and are generated only after server-side `authenticateToken`, `requireOrgContext`, `requireMinimumRole('agent')`, `requireAiEntitlement`, and `org_id` ownership verification.
- **Tenant Isolation:** `ai_document_jobs`, `ai_document_approvals`, and `ai_document_settings` enforce `org_id` Row-Level Security (`(current_setting('request.jwt.claims', true)::json->>'org_id')::UUID`) plus explicit `.eq('org_id', orgId)` filtering on every service query.

## PII Handling & Prompt Boundaries

- **Log Redaction:** `redactDocumentPii()` masks TD3 MRZ lines and passport numbers before writing logs or error responses. Audit logs record file metadata, document type, status transitions, and import entity IDs — never raw passport numbers or file contents.
- **No Unredacted Chat Injection:** When referencing an `ai_document_jobs` row inside conversational AI (`POST /api/ai/assistant`), passport document numbers are masked (`***XXXX`) and raw spreadsheet arrays (`rawRows`) are stripped.
- **Prompt Injection Defense:** Document text sent for optional AI assist is enclosed in strict `UNTRUSTED_DOCUMENT_CONTENT_START` / `END` boundaries, strips `<system>`/`<tool_call>` markers, and flags instruction-like text in `warnings`.

## Retention & Deletion

- Each organization configures `retention_days` (default `90` days, bounded `1..3650` days) in `ai_document_settings`, setting `retention_expires_at` on created `ai_document_jobs` rows.
- `DELETE /api/ai/documents/:id` removes both the private object from Supabase Storage (`documents` bucket) and the database row in `ai_document_jobs` (cascading to `ai_document_approvals`) and records an `ai_document` `DELETE` audit entry.
