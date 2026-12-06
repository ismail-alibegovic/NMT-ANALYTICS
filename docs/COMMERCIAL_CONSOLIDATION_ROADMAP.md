# Travline — Final Commercial Consolidation & Release Roadmap

**Integration Branch:** `release/commercial-consolidation-2026-12`  
**Baseline Ancestry:** `origin/main` (`3f525b5`) → `origin/release/commercial-rc-2026-11-24` (`3cf2d01`, PR #176) → `origin/feat/travline-intelligence` (`28cf6b0`, PR #178) + cherry-picked PR #177 (`bc5a0eb`, modern Supabase secret/publishable key compatibility)  
**Environment Policy:** No direct merges to `main`; no Production migrations, credential rotation, paid provider activation, or Production data modifications without explicit approval.  
**Commercial Release Gate:** `NO-GO` until isolated staging migration replay, authenticated browser acceptance on Preview, and explicit Production release approval are completed.

---

## 1. Completed Tasks (Verified)

| Area | Summary | Verification Evidence |
|---|---|---|
| Repository Recovery & Integration Baseline | Verified clean working tree and linear ancestry across `main` (`3f525b5`), Commercial RC (`3cf2d01`, +17 commits), and Intelligence (`28cf6b0`, +42 commits). Reviewed PR #177 (`bc5a0eb`) independently and cherry-picked cleanly (`62d3273`) onto isolated branch `release/commercial-consolidation-2026-12`. Confirmed zero ECC/Claude workflow dependencies remain in repository. | `git rev-list`, `supabaseEnvironmentGuard.test.ts` (11/11) |
| Critical Defect 1 — Revenue Copilot & AI Authorization | Enforced full role-hierarchy gating (`hasAccess(tool.minRole, role)`) in `aiToolRegistry.ts` (fixing `viewer` bypass of `agent`-scoped tools); filtered `GET /api/ai/tools` by caller role; verified `requireMinimumRole('manager')` + `requireModule('analytics')` + strict `req.orgId` scoping on `/api/ai/revenue-down`, `/api/ai/occupancy`, `/api/ai/recommend-packages`, `/api/ai/signals`; added UI defense-in-depth role guard in `RevenueCopilotCard.tsx`. | `revenueCopilotAndCurrencyIntegrity.test.ts`, `revenueCopilotCard.test.tsx`, `m3BusinessLogicFixes.test.ts`, `routeAuthorizationAudit.test.tsx` (44/44) |
| Critical Defect 2 — Multi-Currency Financial Integrity | Fixed silent cross-currency aggregation in `GET /api/ai/revenue-down` (`currency` selection, optional `?currency=` filter, integer-cent calculations, `null` scalar monetary metrics when `multiCurrency=true`, per-currency `byCurrency` breakdown + signals), `GET /api/ai/recommend-packages` (currency-scoped package aggregation in cents), and `GET /api/analytics/payment-status` (`currency` selection, `?currency=` filter, `null` mixed totals, `byCurrency` breakdown). Updated `analyzeRevenueDrop` and `RevenueCopilotCard` to forward active `currency` and never format `null` multi-currency values as `0.00`. | `revenueCopilotAndCurrencyIntegrity.test.ts`, `currencyAnalyticsRoutes.test.ts`, `dashboardCurrency.test.tsx`, `revenueCopilotCard.test.tsx` |
| Critical Defect 3 — M9 AI Action Confirmation Concurrency & Recovery | Added append-only migration `20261206120000_ai_proposals_executing_state.sql` (`executing`/`failed` states, `execution_started_at`, `execution_error`). Hardened `POST /api/ai/proposals/:id/confirm` to atomically claim `draft -> executing` before business record creation, return `409 PROPOSAL_EXECUTION_IN_PROGRESS` to concurrent confirmations (eliminating `200 executed:true, result:null`), finalize `executing -> executed` only after durable `execution_result` write (with single retry + explicit `500 PROPOSAL_FINALIZATION_FAILED`), revert cleanly to `draft` with `execution_error` on failure, and support optimistic-lock stale-lease recovery (`PROPOSAL_EXECUTION_LEASE_MS = 60_000`). Hardened `GlobalAiContext.tsx` with deterministic `confirm-${proposal.id}` idempotency key, in-flight ref lock, and `409` status refresh. | `m9AiActionConcurrency.test.ts` (3/3), `m9AiActions.test.ts` (11/11) |
| Travline Intelligence M8–M13 Consolidation | Verified docked AI shell (`GlobalAiContext`, `AiAssistantPanel`), contextual awareness (`aiContextResolver`), Dashboard/Hub intelligence (`ExecutiveSignalsCard`, `DashboardIntelligenceCard`, `ActiveWorkflowsCard`, `RevenueCopilotCard`), persistent conversations, capability-aware provider routing, M12 workflows, and M13 document intelligence build and pass unit tests cleanly. | Admin `94/94` test files (`666/666` tests), `eslint` 0 errors, `tsc -b && vite build` PASS; API `tsc` build PASS |

---

## 2. Current Tasks

- Ready for isolated CI Migration Replay + Preview deployment and authenticated browser acceptance on `release/commercial-consolidation-2026-12`.

---

## 3. Remaining Tasks (Prioritized)

1. **Isolated Migration Replay & Staging Preview Deployment**:
   - Push `release/commercial-consolidation-2026-12` and open an integration PR to run full GitHub Actions CI (Node 24 API/Admin tests, Migration Replay including `20261206120000_ai_proposals_executing_state.sql`, Docker Build Check, Deployment Environment Isolation).
   - Apply additive migration `20261206120000_ai_proposals_executing_state.sql` to Staging Supabase (`hlyqrwytlrimtrjncmez`) once approved.
2. **Authenticated End-to-End Browser Verification (Preview + Staging)**:
   - Run Playwright acceptance suites covering: onboarding, staff roles/revocation, reservations, travelers, accommodation, installments, payments/refunds, invoices/PDFs, manifests, multi-currency dashboards/reports/Revenue Copilot, and M8–M13 AI assistant/proposals/workflows/documents in both BS and EN.
3. **Final Product Refinement Pass**:
   - Audit any remaining navigation, responsive layout, empty/error states, or performance bundle-splitting opportunities (`index` chunk > 500 kB warning) one workflow at a time with browser verification.
4. **Production Release Readiness & Go/No-Go Sign-off**:
   - Verify backup/recovery runbook, monitoring/Sentry configuration, scheduled jobs, and migration parity on Production Supabase (`hacutwknfgufrqlgdiia`) before requesting explicit Production deployment approval.

---

## 4. Blockers & Production Guards

- **Local Node Default Binary:** `/opt/homebrew/bin/node` (v26.13.1) is broken due to a missing Homebrew `libsimdjson.36.dylib`; Node 24 LTS (`/opt/homebrew/opt/node@24/bin/node`, v24.23.0) is installed and used for all verification.
- **Staging/Production Approval Gate:** Additive migration `20261206120000_ai_proposals_executing_state.sql` has not been applied to Staging or Production databases yet.

---

## 5. Related Branches & Pull Requests

- `main` (`3f525b5`) — Production source of truth (untouched)
- PR #176 (`release/commercial-rc-2026-11-24`, `3cf2d01`) — Commercial RC baseline (included)
- PR #177 (`chore/supabase-modern-api-key-compatibility`, `bc5a0eb`) — Modern Supabase key compatibility (cherry-picked as `62d3273`)
- PR #178 (`feat/travline-intelligence`, `28cf6b0`) — M0–M13 Intelligence & UX refinement (included)
- `release/commercial-consolidation-2026-12` — Active isolated integration & hardening branch

---

## 6. Release Acceptance Criteria (GO Gate)

- [x] Revenue Copilot & AI tool RBAC + tenant isolation verified with synthetic regression tests.
- [x] Multi-currency financial integrity verified across Revenue Copilot, AI package recommendations, and payment status analytics (zero silent currency mixing).
- [x] M9 AI action confirmation concurrency race eliminated; idempotent replay, error rollback, and stale-lease recovery verified.
- [x] Admin lint (0 errors), TypeScript build, Vite production build, and full unit test suite (`94/94`, `666/666`) passing on Node 24 LTS.
- [x] Full API test suite (`146/146` files, `1,305/1,305` tests) passing on Node 24 LTS.
- [ ] GitHub CI Migration Replay + Docker Build + Staging Acceptance E2E passing on `release/commercial-consolidation-2026-12`.
- [ ] Explicit owner sign-off for Production migration and release promotion.
