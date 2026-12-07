# Milestone 12 — Intelligent Business Workflows Architecture

**Status:** DONE & Verified on Staging Preview  
**Migration:** `nmt-analytics-api/supabase/migrations/20261201220000_ai_workflows.sql` (Staging version: applied cleanly to `hlyqrwytlrimtrjncmez`)

## 1. Persistent Data Model & Security

- `public.ai_workflows`: Stores `org_id`, `created_by`, `conversation_id`, `template_key`, `template_version`, `title`, 10 explicit lifecycle statuses (`draft`, `awaiting_information`, `ready_for_review`, `awaiting_approval`, `running`, `blocked`, `partially_completed`, `completed`, `failed`, `cancelled`), `inputs_json`, `plan_json`, `missing_fields`, `proposal_version`, `approval_hash` (SHA-256), `version` (optimistic concurrency lock), partial unique `idempotency_key` index (`(org_id, idempotency_key)`), `result_summary`, and 30-day `expires_at`.
- `public.ai_workflow_steps`: Ordered typed steps (`read_check`, `draft_content`, `mutation_proposal`, `report`) with strict `depends_on`, `requires_approval`, input/output snapshots, and error isolation.
- `public.ai_workflow_approvals`: Immutable human approval/revocation ledger (`approved`, `rejected`, `revoked`) bound to exact `(proposal_version, approval_hash)`. Editing workflow inputs increments `proposal_version`, recomputes `approval_hash`, and automatically records a `revoked` decision so prior approvals can never execute modified inputs.
- `public.ai_messages.workflow_id`: Persists interactive workflow attachments directly inside M10 conversation threads.
- **RLS Policies:** Strict `org_id` + `auth.uid()` ownership policies on `ai_workflows`, `ai_workflow_steps`, and `ai_workflow_approvals`.
- **Audit Logging:** Every workflow creation, parameter edit, approval, execution, retry, and cancellation logs to `audit_logs` under `'ai_workflow'`, and executed mutations reuse `executeValidatedActionRecord` in `src/routes/aiActions.ts` (logging `package`, `departure`, `quotation`, `customer`, `inquiry` entries).
- **PII Minimization:** `redactPiiForLlm()` redacts emails, phone numbers, dates of birth, and document/passport fields before any optional LLM executive narrative request.

## 2. Allowlisted Templates (`src/lib/workflowTemplates.ts`)

1. `departure_preparation`: Reuses `computeDepartureReadiness` (`src/lib/departureReadiness.ts`) to inspect passenger, document, seat, room, waiver, and payment readiness and compiles verified operational checklist & `/departures/:id` tab links. Never silently assigns passengers.
2. `package_builder`: Reuses `normalizeActionPayload`/`evaluateProposalDraft` (`src/lib/aiActionSchemas.ts`) to plan `create_package_draft` + chained `create_departure_draft` passing the newly created `packageId` across steps after explicit human approval.
3. `inquiry_to_quotation`: Inspects verified `inquiries`, matches active org `packages`, prepares approval-gated `create_quotation_draft` + `manualSendOnly: true` customer reply draft (never auto-sent).
4. `reservation_processing`: Checks `departures` + `reservations` remaining capacity, duplicates, base pricing, optional `create_customer_draft`, and enforces guided booking policy rather than bypassing capacity/installment invariants.
5. `payment_followup`: Audits open `reservations` and `payments` overdue/upcoming installments strictly grouped by currency (never mixing currencies), generating editable `manualSendOnly: true` reminder drafts without altering ledgers or sending messages.
6. `management_report`: Deterministically aggregates reservations, pipeline, currency-separated payments (`manager+` only; `agent` receives operational scope without financials), upcoming departure readiness, and commercial signals, with graceful deterministic fallback if the AI provider is unavailable.

## 3. API & UI Integration

- Backend routes (`src/routes/aiWorkflows.ts`): `GET /api/ai/workflows/templates`, `GET /api/ai/workflows`, `POST /api/ai/workflows`, `GET /api/ai/workflows/:id`, `PATCH /api/ai/workflows/:id`, `POST /api/ai/workflows/:id/approve`, `POST /api/ai/workflows/:id/execute`, `POST /api/ai/workflows/:id/retry`, `POST /api/ai/workflows/:id/cancel`.
- Natural-language trigger in `/api/ai/assistant` and `/api/ai/assistant/stream` (`src/routes/ai.ts`) + conversation hydration (`src/routes/aiConversations.ts`).
- Proactive signal handoffs (`start_workflow`) in `src/lib/proactiveSignals.ts`, `ExecutiveSignalsCard.tsx`, `ContextualSignalsBanner.tsx`, and `DepartureReadinessCard.tsx`.
- Frontend components: `WorkflowCard.tsx` (embedded in `AiConversationView.tsx` for both Global Panel and `/ai-assistant`), `ActiveWorkflowsCard.tsx` (Dashboard strip in `Home.tsx`), and full EN/BS localization parity (`en.ts`, `bs.ts`).
