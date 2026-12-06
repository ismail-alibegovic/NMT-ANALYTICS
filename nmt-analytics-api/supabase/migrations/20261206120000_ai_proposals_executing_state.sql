-- Append-only migration: add explicit 'executing' / 'failed' states and lease tracking
-- for M9 AI Action Proposals to eliminate concurrent confirmation null-result races
-- and enable safe recovery of interrupted executions.

ALTER TABLE public.ai_action_proposals
  DROP CONSTRAINT IF EXISTS ai_action_proposals_status_check;

ALTER TABLE public.ai_action_proposals
  ADD CONSTRAINT ai_action_proposals_status_check
  CHECK (status IN ('draft', 'executing', 'executed', 'rejected', 'failed'));

ALTER TABLE public.ai_action_proposals
  ADD COLUMN IF NOT EXISTS execution_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS execution_error TEXT,
  ADD COLUMN IF NOT EXISTS execution_token UUID;
