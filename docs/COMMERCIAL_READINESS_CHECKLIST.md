# Travline Intelligence — Commercial Readiness Checklist (M0–M12)

| Control Area | Verification Evidence | Status |
|---|---|---|
| Tenant & User Isolation | `org_id` + `auth.uid()` RLS on `ai_conversations`, `ai_messages`, `ai_workflows`, `ai_workflow_steps`, `ai_workflow_approvals`; `org_id` RLS on `ai_signal_states`, `ai_signal_settings`; cross-org/user 404 tests in `m12Workflows.test.ts` | PASS |
| Approval & Tamper Protection | SHA-256 `approval_hash` bound to `proposal_version` + step payloads; edits bump version and write `revoked` approval entry; execution returns `409 APPROVAL_REQUIRED` if unapproved or stale | PASS |
| Currency Integrity | Multi-currency cents grouping in `payment_followup`, `management_report`, `proactiveSignals`, `departureReadiness` (BAM/EUR/USD kept strictly separate) | PASS |
| No Silent Financial / External Writes | Zero autonomous message sending (`manualSendOnly: true`), zero autonomous payment/refund writes, zero silent passenger room/seat/reservation mutations | PASS |
| Concurrency & Idempotency | Unique `(org_id, idempotency_key)` workflow creation deduplication; optimistic lock `version` check (`409 WORKFLOW_ALREADY_RUNNING`); partial retry skips completed steps | PASS |
| Localization (EN & BS) | Complete BS/EN copy parity verified by `i18nParity.test.ts` and Playwright E2E EN/BS switching | PASS |
| Node 24 LTS Full Test & Build Gate | API: `142/142` test files (`1,282/1,282` tests); Admin: `91/91` test files (`653/653` tests), 0 lint errors, clean Vite build | PASS |
| Live Staging Preview Verification | All 4 sequential Playwright specs (`m10-embedded-ai`, `m11-proactive-intelligence`, `m12-workflows`, `pilot-ai-intelligence`) passed against `https://travline-chnxqdhfz-ia-production-s-projects.vercel.app` | PASS |
| Production Safety | Production Supabase `hacutwknfgufrqlgdiia` untouched; `main` & `release/commercial-rc-2026-11-24` unmerged | PASS |
