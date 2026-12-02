-- Additive-only Milestone 13 Document Intelligence & Intelligent Data Import tables & RLS policies
CREATE TABLE IF NOT EXISTS public.ai_document_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  document_id UUID NULL REFERENCES public.documents(id) ON DELETE SET NULL,
  conversation_id UUID NULL REFERENCES public.ai_conversations(id) ON DELETE SET NULL,
  workflow_id UUID NULL REFERENCES public.ai_workflows(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  sha256_hash TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  document_type TEXT NOT NULL DEFAULT 'unknown' CHECK (
    document_type IN (
      'passport',
      'passenger_list',
      'itinerary',
      'hotel_offer',
      'flight_itinerary',
      'supplier_invoice',
      'contract',
      'unknown'
    )
  ),
  status TEXT NOT NULL DEFAULT 'uploaded' CHECK (
    status IN (
      'uploaded',
      'validating',
      'processing',
      'needs_review',
      'ready_for_import',
      'imported',
      'failed',
      'rejected',
      'cancelled'
    )
  ),
  processing_mode TEXT NOT NULL DEFAULT 'deterministic' CHECK (
    processing_mode IN ('deterministic', 'ai_text', 'ai_vision', 'manual_fallback')
  ),
  provider_disclosure_acknowledged BOOLEAN NOT NULL DEFAULT false,
  target_entity_type TEXT NULL,
  target_entity_id UUID NULL,
  extracted_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  edited_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  validation_issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb,
  extraction_version INTEGER NOT NULL DEFAULT 1,
  approval_hash TEXT NULL,
  approved_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NULL,
  version INTEGER NOT NULL DEFAULT 1,
  import_idempotency_key TEXT NULL,
  import_result JSONB NULL,
  imported_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  imported_at TIMESTAMPTZ NULL,
  error_message TEXT NULL,
  retention_expires_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_document_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.ai_document_jobs(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  acted_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  extraction_version INTEGER NOT NULL,
  approval_hash TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'revoked')),
  note TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_document_settings (
  org_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  allow_external_vision_processing BOOLEAN NOT NULL DEFAULT false,
  external_disclosure_acknowledged_at TIMESTAMPTZ NULL,
  external_disclosure_acknowledged_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  retention_days INTEGER NOT NULL DEFAULT 90 CHECK (retention_days >= 1 AND retention_days <= 3650),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_messages
  ADD COLUMN IF NOT EXISTS document_job_id UUID NULL REFERENCES public.ai_document_jobs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ai_document_jobs_org_status
  ON public.ai_document_jobs(org_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_document_jobs_org_sha256
  ON public.ai_document_jobs(org_id, sha256_hash);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_document_jobs_org_idempotency
  ON public.ai_document_jobs(org_id, import_idempotency_key)
  WHERE import_idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_document_approvals_job
  ON public.ai_document_approvals(org_id, job_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_messages_document_job
  ON public.ai_messages(document_job_id)
  WHERE document_job_id IS NOT NULL;

ALTER TABLE public.ai_document_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_document_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_document_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_document_jobs'
      AND policyname = 'ai_document_jobs_org_isolation'
  ) THEN
    CREATE POLICY "ai_document_jobs_org_isolation" ON public.ai_document_jobs
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_document_approvals'
      AND policyname = 'ai_document_approvals_org_isolation'
  ) THEN
    CREATE POLICY "ai_document_approvals_org_isolation" ON public.ai_document_approvals
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_document_settings'
      AND policyname = 'ai_document_settings_org_isolation'
  ) THEN
    CREATE POLICY "ai_document_settings_org_isolation" ON public.ai_document_settings
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
      );
  END IF;
END $$;

GRANT ALL ON public.ai_document_jobs TO service_role;
GRANT ALL ON public.ai_document_approvals TO service_role;
GRANT ALL ON public.ai_document_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_document_jobs TO authenticated;
GRANT SELECT, INSERT ON public.ai_document_approvals TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_document_settings TO authenticated;
