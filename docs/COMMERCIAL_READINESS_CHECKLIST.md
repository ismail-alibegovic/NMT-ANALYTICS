# Travline Intelligence — Commercial Readiness Checklist (M0–M13)

| Control Area | Verification Evidence | Status |
|---|---|---|
| Tenant & User Isolation | `org_id` + `auth.uid()` RLS on `ai_conversations`, `ai_messages`, `ai_workflows`, `ai_workflow_steps`, `ai_workflow_approvals`; `org_id` RLS on `ai_signal_states`, `ai_signal_settings`, `ai_document_jobs`, `ai_document_approvals`, `ai_document_settings`; cross-org/user 404 tests in `m12Workflows.test.ts` and `m13DocumentIntelligence.test.ts` | PASS |
| Approval & Tamper Protection | SHA-256 `approval_hash` bound to workflow `proposal_version` + step payloads and M13 document extraction payloads; edits revoke prior approval/version and block unapproved/stale execution | PASS |
| Document Security & Privacy | Private `documents` bucket with 300s signed URLs, TD3 MRZ checksum validation, CSV/XLSX formula/leading-zero guards, non-live flight notices, non-legal-advice contract extraction, safe deletion, and EN/BS parity (`docs/DOCUMENT_PRIVACY_RETENTION.md`) | PASS |
| Currency Integrity | Multi-currency cents grouping in `payment_followup`, `management_report`, `proactiveSignals`, `departureReadiness`, and M13 integer-cent invoice verification (BAM/EUR/USD kept strictly separate) | PASS |
| No Silent Financial / External Writes | Zero autonomous message sending (`manualSendOnly: true`), zero autonomous payment/refund writes, zero silent passenger room/seat/reservation/document imports (draft-only + explicit human approval) | PASS |
| Concurrency & Idempotency | Unique `(org_id, idempotency_key)` workflow deduplication, optimistic locking on workflows & M13 document imports, and departure capacity validation (`assertPassengerCreationCapacity`) | PASS |
| Localization (EN & BS) | Complete BS/EN copy parity (including `documentIntelligence` namespace) verified by `i18nParity.test.ts` and Playwright E2E EN/BS switching | PASS |
| Node 24 LTS Full Test & Build Gate | API: `143/143` test files (`1,289/1,289` tests); Admin: `92/92` test files (`657/657` tests), 0 lint errors, clean Vite build | PASS |
| Live Staging Preview Verification | All 5 sequential Playwright specs (`m10-embedded-ai`, `m11-proactive-intelligence`, `m12-workflows`, `m13-document-intelligence`, `pilot-ai-intelligence`) passed (`4.8m`, 0 API 5xx) against `https://travline-jl2xbw6ov-ia-production-s-projects.vercel.app` | PASS |
| Production Safety | Production Supabase `hacutwknfgufrqlgdiia` untouched; `main` & `release/commercial-rc-2026-11-24` unmerged | PASS |
