# Travline Intelligence — Persistent Master Roadmap

**Branch:** `feat/travline-intelligence` (from `release/commercial-rc-2026-11-24` @ `3cf2d013`)
**Owner brief:** business-logic audit → document excellence → academy → universal AI platform → AI assistant.
**Rules:** no merge to `main`; no Production writes/migrations/credential rotation; synthetic data only; AI must never be the source of financial truth; Gemini-only for development assistance.

Status legend: `DONE` verified · `IN PROGRESS` · `PLANNED` · `BLOCKED` · `DEFERRED`

## Milestone 0 — Baseline and protection — DONE

| Item | Status | Evidence |
|---|---|---|
| Repo state re-verified (not assumed) | DONE | `git fetch --prune`; PR #176 head `3cf2d01`, PR #177 head `bc5a0eb`, both OPEN/MERGEABLE (2026-11-25) |
| Release candidate preserved | DONE | Work on new branch `feat/travline-intelligence`; RC branch untouched |
| PR #177 compatibility reviewed | DONE | Not an ancestor of HEAD. Touches only `config.ts`, `lib/supabaseEnvironmentGuard.ts`, `tests/supabaseEnvironmentGuard.test.ts` (+166/−7). Independent of intelligence work; **decision deferred to Milestone 5** (needed when platform secrets/server keys are configured). |
| Local toolchain | NOTE | Local Node is v26.13.1; project requires 24.x. Local API suite shows 5 expected `productionEnvironment` failures on Node 26 only. **CI (Node 24) is the authoritative baseline.** |
| Baseline (CI, Node 24) | DONE | PR #176 @ `3cf2d01`: 12/12 checks green incl. Migration Replay, Staging Acceptance (23m35s), UI audit, Shared UI |
| Baseline (local) | DONE | See `docs/audits/intelligence/BASELINE.md` |
| Isolated environment | DECISION NEEDED | Shared Staging (`hlyqrwytlrimtrjncmez`) backs the verified RC preview. Intelligence migrations that are not backward-compatible must **not** be applied there without owner approval. Proposed: additive-only migrations on shared Staging, or a separate Supabase branch/project. |

## Milestone 1 — Business logic audit — DONE
- Commit `0c92ab4`: Deliverables `docs/audits/intelligence/BASELINE.md`, `BUSINESS_LOGIC_MATRIX.md`, `ISSUE_REGISTER.md`, `SCENARIOS.md`.

## Milestone 2 — Document audit & corrections — DONE
- Commit `4131f0e`: Spec `docs/tasks/active/intelligence-m2-document-corrections.md` (`ISS-002`, `ISS-003`, `ISS-005`, `ISS-008`). Verified: API `tsc`, 4/4 test files (55/55 tests), `npm run build`; Admin `lint` (0 errors), `tsc`, `financeDocumentsLocale.test.tsx` (8/8), `npm run build`.

## Milestone 3 — Product experience & business logic — DONE
- Commit `4283020`: Spec `docs/tasks/active/intelligence-m3-business-logic-fixes.md` (`ISS-001`, `ISS-004`, `ISS-007`, `ISS-010`, `ISS-011`, `ISS-014`). Verified: API `tsc`, 3/3 test files (12/12 tests), `npm run build`; Admin `lint` (0 errors), `tsc`, `financeDocumentsLocale.test.tsx` (8/8), `npm run build`.

## Milestone 4 — Travline Academy — DONE
- Commit `f8a43e3`: Spec `docs/tasks/active/intelligence-m4-travline-academy.md`. Verified: Admin `lint` (0 errors), `tsc`, `academy.test.tsx` (2/2), `npm run build`.

## Milestone 5 — Universal AI infrastructure — DONE
- Commit `6b8fc82`: Spec `docs/tasks/active/intelligence-m5-universal-ai-infra.md` (additive-only migration `20261125130000_universal_ai_infrastructure.sql`, `secretVault`, `aiUrlGuard`, `aiProviders`). Verified: API `tsc`, `m5AiInfrastructure.test.ts` (3/3), `npm run build`.

## Milestone 6 — AI commercial architecture — DONE
- Commit `84ec421`: Spec `docs/tasks/active/intelligence-m6-ai-commercial.md` (`requirePlatformAdmin`, `aiProviderService`, CRUD routes, `AiSettings.tsx`). Verified: API `tsc`, 2/2 test files (6/6), `npm run build`; Admin `lint` (0 errors), `tsc`, `npm run build`.

## Milestone 7 — Read-only Travline AI — DONE
- Commit `121ebc8`: Spec `docs/tasks/active/intelligence-m7-read-only-assistant.md` (`aiContextBuilder`, `POST /api/ai/assistant`, `AiAssistant.tsx`). Verified: API `tsc`, 3/3 test files (9/9), `npm run build`; Admin `lint` (0 errors), `tsc`, `npm run build`.

## Milestone 8 — Intelligent dashboard — DONE
- Commit `2ca5889`: Spec `docs/tasks/active/intelligence-m8-executive-signals.md` (`GET /api/ai/signals`, `ExecutiveSignalsCard.tsx`). Verified: API `tsc`, 2/2 test files (5/5), `npm run build`; Admin `lint` (0 errors), `tsc`, `npm run build`.

## Milestone 9 — Drafts & controlled actions — DONE
- Spec `docs/tasks/active/intelligence-m9-ai-actions.md`: additive migration `20261125140000_ai_action_proposals.sql`, `aiActions.ts` (`/ai/proposals`, `/confirm`, `/reject` with idempotency, RBAC, audit logs), and Admin editable proposal UI.

## Milestone 10 — Embedded AI Intelligence & Assistant Experience — DONE
Application-wide embedded intelligence layer built on M5–M9 infrastructure:
- Additive-only private conversation migration `20261201120000_ai_conversations.sql` (`ai_conversations`, `ai_messages` with strict `org_id` + `auth.uid()` RLS).
- Server-side `resolveAuthorizedPageContext` + deterministic `buildVerifiedRichCards` (`nmt-analytics-api/src/lib/aiContextResolver.ts`), streaming SSE chat (`POST /api/ai/assistant/stream`), private conversation endpoints (`aiConversations.ts`), and categorized Executive Signals.
- Global right-side AI drawer (`GlobalAiContext` with cross-org/user scope clearing, `GlobalAiTrigger` desktop + compact mobile trigger, `AiAssistantPanel`, `⌘J`), context-aware module prompts (`aiContextResolver.ts`), Dashboard & Hub Travline Intelligence cards, interactive Executive Signals AI investigation, and redesigned full `/ai-assistant` conversational workspace.

## Milestone 11 — Proactive Intelligence — DONE
Deterministic proactive operational, financial, commercial, readiness, and briefing engine:
- Additive-only signal state & threshold settings migration `20261201180000_proactive_signals_state.sql` (`ai_signal_states`, `ai_signal_settings` with `org_id` RLS and audit logging).
- Extensible Signal Registry (`nmt-analytics-api/src/lib/proactiveSignals.ts`) detecting financial, operational, deadline, and commercial conditions with currency isolation, `Europe/Sarajevo` boundaries, `manager+` financial RBAC, capability gating, deduplication, and acknowledge/snooze/dismiss lifecycle.
- Explainable Departure Readiness Checklist (`nmt-analytics-api/src/lib/departureReadiness.ts` + `DepartureReadinessCard.tsx`) with applicable-only denominator and strict `not_ready` gating on required blockers.
- Cached & deduplicated zero-LLM Daily Agency Briefing (`nmt-analytics-api/src/lib/dailyBriefing.ts`) with optional grounded AI summary and deterministic EN/BS fallback.
- Dashboard Proactive Intelligence Center (`ExecutiveSignalsCard.tsx` + `DashboardIntelligenceCard.tsx`) and contextual banners (`ContextualSignalsBanner.tsx`) across `DepartureDetail`, `ReservationDetail`, `Hotels`, `UnifiedPayments`, and `Inquiries` (documented in `docs/M11_PROACTIVE_INTELLIGENCE.md`).
- **Closure note (`docs/M10_M11_CLOSURE.md`):** Additive Staging migrations `20261201174515` (`ai_conversations`) and `20261201174551` (`proactive_signals_state`) applied and verified on `hlyqrwytlrimtrjncmez`; live conversation persistence across reloads/sessions and signal state/threshold persistence verified on Preview.

## Milestone 12 — Intelligent Business Workflows — DONE
Persistent, approval-gated workflow orchestration built atop M8–M11 (`docs/M12_WORKFLOWS.md`):
- Additive Staging migration `20261201220000_ai_workflows.sql` (`ai_workflows`, `ai_workflow_steps`, `ai_workflow_approvals`, `ai_messages.workflow_id`) applied and verified with strict `org_id` + `auth.uid()` RLS.
- Server-side workflow engine (`nmt-analytics-api/src/lib/workflowEngine.ts`) with explicit lifecycle states, SHA-256 approval hash binding & automatic revocation on input edits, optimistic locking, idempotency keys, partial-failure transparency, idempotent step retry, RBAC, and audit logs.
- Six verified workflow templates (`nmt-analytics-api/src/lib/workflowTemplates.ts`): `departure_preparation`, `package_builder` (package -> departure chaining), `inquiry_to_quotation`, `reservation_processing`, `payment_followup` (currency-separated, manual-send-only), and `management_report` (with PII redaction and deterministic fallback).
- Interactive `WorkflowCard.tsx` inside M10 Global Panel & `/ai-assistant`, compact Dashboard `ActiveWorkflowsCard.tsx`, natural-language workflow planning in `POST /api/ai/assistant`, M11 signal-to-workflow handoffs, EN/BS localization, `142/142` API & `91/91` Admin tests on Node v24.23.0, and `4/4` live Playwright E2E specs passing on Vercel Preview.

## Milestone 13 — Document Intelligence & Intelligent Data Import — DONE
Secure document extraction, human-reviewed editing, and approval-gated import integrated across Travline (`docs/M13_DOCUMENT_INTELLIGENCE.md`, `docs/AI_PROVIDER_CAPABILITIES.md`, `docs/DOCUMENT_PRIVACY_RETENTION.md`):
- Additive Staging migration `20261202100000_ai_document_intelligence.sql` (`ai_document_jobs`, `ai_document_approvals`, `ai_document_settings`, `ai_messages.document_job_id`) applied to Staging (`hlyqrwytlrimtrjncmez`) with strict `org_id` RLS (`ai_document_jobs_org_isolation`, `ai_document_approvals_org_isolation`, `ai_document_settings_org_isolation`).
- Backend parsers, security, MRZ & import engine (`nmt-analytics-api/src/lib/documentIntelligenceService.ts`, `documentParsers.ts`, `documentSecurity.ts`, `passportMrz.ts`, `aiProviderCapabilities.ts`, `src/routes/aiDocuments.ts`): private `documents` bucket with 300s signed URLs, PDF (`pdf-parse` + `Uint8Array.from` Node 24 safety), CSV/XLSX leading-zero & EN/BS header auto-mapping, TD3 MRZ checksum validation, integer-cent invoice verification, non-live flight notices, non-legal-advice contract extraction, SHA-256 approval hash binding, optimistic locking, departure capacity checks (`assertPassengerCreationCapacity`), draft-only creation, cross-org 404 isolation, and safe deletion.
- Admin UI & workflows: `/admin/documents` "Document Intelligence" tab (`DocumentIntelligenceSection.tsx`, `DocumentUploadZone.tsx`, `DocumentExtractionCard.tsx`, `DocumentReviewModal.tsx`, `ImportFromDocumentButton.tsx`), Global AI Panel & `/ai-assistant` upload/inline cards, contextual imports across `DepartureDetail.tsx`, `ReservationDetail.tsx`, `Hotels.tsx`, `Flights.tsx`, M12 `package_builder` workflow pre-fill, and complete EN/BS `documentIntelligence` localization.
- Verification on Node v24.23.0: API `143/143` test files (`1,289/1,289` tests), Admin `92/92` test files (`657/657` tests) + 0 lint errors + clean Vite build, and `5/5` sequential live Preview Playwright E2E specs passing (`https://travline-jl2xbw6ov-ia-production-s-projects.vercel.app`).

## Pre-RC UX Refinement & Consolidation (M8–M13 Consolidation) — DONE
System-wide UI/UX polish, navigation consolidation, and capability-aware AI routing (`docs/FINAL_PRODUCT_UX_REFINEMENT.md`, commits `e189822..a9089c3`):
- Flexbox docked AI shell (`AppLayout.tsx`, `AiAssistantPanel.tsx`) with semantic z-index layers, width resizer (`380–650px`), desktop auto-compact sidebar, mobile full-screen drawer, uniform SVG icons (`src/icons/`), container-aware AI cards, and read-only executed proposal summaries.
- 7-group collapsible sidebar + pinned footer, active-language `LanguageToggleButton`, focused Home Workspace vs Analytics (`RevenueCopilotCard`), active-vs-completed workflow separation, honest `/integrations`, redesigned Help & Academy (`/academy` detail + AI handoff), and single-header `/admin/documents` with category filters.
- Strict capability routing (`resolveProviderForCapability`) and `POST /api/platform/ai-models/:id/test` persisted diagnostics surfaced in `AiSettings.tsx`.
- Verified on Node v24.23.0 (`a9089c3`): API `144/144` test files (`1,293/1,293` tests), Admin `93/93` test files (`664/664` tests, 0 lint errors), and `6/6` sequential live Preview Playwright E2E specs passing (`https://travline-pxph26qq3-ia-production-s-projects.vercel.app`).

Dependencies: 5 → 6 → 7 → 8 → 9 → 10 → 11 → 12 → 13. Milestones 2–4 are independent of the AI track and are executed first so that the AI answers about *verified* documentation and *consistent* financial definitions.

## Update log
- 2026-11-25 — M0–M8 completed locally and published to `origin/feat/travline-intelligence` via draft PR targeting `release/commercial-rc-2026-11-24`.
- 2026-11-30 — Schema-driven M9 drafts, safe Markdown, empty-content recovery, and M10 application-wide Embedded AI experience implemented and verified.
- 2026-12-01 — M10 Quality Gate (org-switch isolation, mobile trigger, single-line header button) and Milestone 11 Proactive Intelligence implemented and verified.
- 2026-12-01 — M10/M11 Staging persistence closed (`docs/M10_M11_CLOSURE.md`), Node 24 LTS full baseline verified, and Milestone 12 Intelligent Business Workflows implemented & verified end-to-end (`docs/M12_WORKFLOWS.md`, `docs/COMMERCIAL_READINESS_CHECKLIST.md`).
- 2026-12-02 — Milestone 13 Document Intelligence & Intelligent Data Import implemented, deployed (`7c0e14b` / Preview `https://travline-jl2xbw6ov-ia-production-s-projects.vercel.app`), Staging HCNSEC configured with healthy primary/fallback routing (`Qwen3.8-Flash-Next` / `sensenova-6.8-flash`), and verified across Node 24 API/Admin suites and `5/5` live Preview Playwright E2E specs.
- 2026-12-02 — Final System-wide UX Refinement, Navigation Restructuring & Capability-Aware AI Routing completed (`e189822..a9089c3`), verified on Node v24.23.0 (`144/144` API, `93/93` Admin, `6/6` live Preview Playwright E2E specs on `https://travline-pxph26qq3-ia-production-s-projects.vercel.app`).
