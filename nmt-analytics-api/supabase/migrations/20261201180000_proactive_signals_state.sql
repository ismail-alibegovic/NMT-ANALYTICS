-- Additive-only Milestone 11 Proactive Signal State & Organization Threshold Settings
CREATE TABLE IF NOT EXISTS public.ai_signal_states (
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  signal_key TEXT NOT NULL,
  signal_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('acknowledged', 'snoozed', 'dismissed')),
  snoozed_until TIMESTAMPTZ NULL,
  acted_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  note TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, signal_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_signal_states_org_status_snooze
  ON public.ai_signal_states(org_id, status, snoozed_until);

CREATE TABLE IF NOT EXISTS public.ai_signal_settings (
  org_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  thresholds JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_signal_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_signal_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_signal_states'
      AND policyname = 'ai_signal_states_org_isolation'
  ) THEN
    CREATE POLICY "ai_signal_states_org_isolation" ON public.ai_signal_states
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
      AND tablename = 'ai_signal_settings'
      AND policyname = 'ai_signal_settings_org_isolation'
  ) THEN
    CREATE POLICY "ai_signal_settings_org_isolation" ON public.ai_signal_settings
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
      );
  END IF;
END $$;

GRANT ALL ON public.ai_signal_states TO service_role;
GRANT ALL ON public.ai_signal_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_signal_states TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_signal_settings TO authenticated;
