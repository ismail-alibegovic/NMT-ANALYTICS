-- Additive-only Milestone 12 Intelligent Business Workflows tables & RLS policies
CREATE TABLE IF NOT EXISTS public.ai_workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id UUID NULL REFERENCES public.ai_conversations(id) ON DELETE SET NULL,
  template_key TEXT NOT NULL CHECK (
    template_key IN (
      'departure_preparation',
      'package_builder',
      'inquiry_to_quotation',
      'reservation_processing',
      'payment_followup',
      'management_report'
    )
  ),
  template_version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN (
      'draft',
      'awaiting_information',
      'ready_for_review',
      'awaiting_approval',
      'running',
      'blocked',
      'partially_completed',
      'completed',
      'failed',
      'cancelled'
    )
  ),
  entity_type TEXT NULL,
  entity_id TEXT NULL,
  signal_key TEXT NULL,
  inputs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  plan_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  missing_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  proposal_version INTEGER NOT NULL DEFAULT 1,
  approval_hash TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT NULL,
  result_summary JSONB NULL,
  error_message TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days')
);

CREATE TABLE IF NOT EXISTS public.ai_workflow_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES public.ai_workflows(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL,
  step_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  step_type TEXT NOT NULL CHECK (
    step_type IN ('read_check', 'draft_content', 'mutation_proposal', 'report')
  ),
  operation_key TEXT NOT NULL,
  depends_on JSONB NOT NULL DEFAULT '[]'::jsonb,
  requires_approval BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL CHECK (
    status IN (
      'pending',
      'awaiting_information',
      'ready',
      'approved',
      'running',
      'completed',
      'blocked',
      'failed',
      'skipped',
      'cancelled'
    )
  ),
  input_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  proposal_id UUID NULL REFERENCES public.ai_action_proposals(id) ON DELETE SET NULL,
  output_payload JSONB NULL,
  error_message TEXT NULL,
  executed_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  executed_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workflow_id, step_key)
);

CREATE TABLE IF NOT EXISTS public.ai_workflow_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES public.ai_workflows(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  approved_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  proposal_version INTEGER NOT NULL,
  approval_hash TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'revoked')),
  note TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_messages
  ADD COLUMN IF NOT EXISTS workflow_id UUID NULL REFERENCES public.ai_workflows(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ai_workflows_org_user_updated
  ON public.ai_workflows(org_id, created_by, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_workflows_org_status
  ON public.ai_workflows(org_id, status, updated_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_workflows_org_idempotency
  ON public.ai_workflows(org_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_workflow_steps_workflow_order
  ON public.ai_workflow_steps(workflow_id, step_order ASC);

CREATE INDEX IF NOT EXISTS idx_ai_workflow_approvals_workflow_created
  ON public.ai_workflow_approvals(workflow_id, created_at DESC);

ALTER TABLE public.ai_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_workflow_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_workflow_approvals ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_workflows'
      AND policyname = 'ai_workflows_org_user_privacy'
  ) THEN
    CREATE POLICY "ai_workflows_org_user_privacy" ON public.ai_workflows
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND created_by = auth.uid()
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND created_by = auth.uid()
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_workflow_steps'
      AND policyname = 'ai_workflow_steps_org_user_privacy'
  ) THEN
    CREATE POLICY "ai_workflow_steps_org_user_privacy" ON public.ai_workflow_steps
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND EXISTS (
          SELECT 1 FROM public.ai_workflows w
          WHERE w.id = workflow_id
            AND w.org_id = ai_workflow_steps.org_id
            AND w.created_by = auth.uid()
        )
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND EXISTS (
          SELECT 1 FROM public.ai_workflows w
          WHERE w.id = workflow_id
            AND w.org_id = ai_workflow_steps.org_id
            AND w.created_by = auth.uid()
        )
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_workflow_approvals'
      AND policyname = 'ai_workflow_approvals_org_user_privacy'
  ) THEN
    CREATE POLICY "ai_workflow_approvals_org_user_privacy" ON public.ai_workflow_approvals
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND EXISTS (
          SELECT 1 FROM public.ai_workflows w
          WHERE w.id = workflow_id
            AND w.org_id = ai_workflow_approvals.org_id
            AND w.created_by = auth.uid()
        )
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND approved_by = auth.uid()
        AND EXISTS (
          SELECT 1 FROM public.ai_workflows w
          WHERE w.id = workflow_id
            AND w.org_id = ai_workflow_approvals.org_id
            AND w.created_by = auth.uid()
        )
      );
  END IF;
END $$;

GRANT ALL ON public.ai_workflows TO service_role;
GRANT ALL ON public.ai_workflow_steps TO service_role;
GRANT ALL ON public.ai_workflow_approvals TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_workflows TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_workflow_steps TO authenticated;
GRANT SELECT, INSERT ON public.ai_workflow_approvals TO authenticated;
