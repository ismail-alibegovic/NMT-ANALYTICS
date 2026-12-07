-- Additive-only private org-scoped AI Conversation History (Milestone 10)
CREATE TABLE IF NOT EXISTS public.ai_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  module TEXT,
  route TEXT,
  entity_type TEXT,
  entity_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days')
);

CREATE TABLE IF NOT EXISTS public.ai_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  structured_cards JSONB NOT NULL DEFAULT '[]'::jsonb,
  entity_refs JSONB NOT NULL DEFAULT '{}'::jsonb,
  proposal_id UUID REFERENCES public.ai_action_proposals(id) ON DELETE SET NULL,
  diagnostics JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_org_user_updated
  ON public.ai_conversations(org_id, user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conv_created
  ON public.ai_messages(conversation_id, created_at ASC);

ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_conversations'
      AND policyname = 'ai_conversations_org_user_privacy'
  ) THEN
    CREATE POLICY "ai_conversations_org_user_privacy" ON public.ai_conversations
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND user_id = auth.uid()
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND user_id = auth.uid()
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_messages'
      AND policyname = 'ai_messages_org_user_privacy'
  ) THEN
    CREATE POLICY "ai_messages_org_user_privacy" ON public.ai_messages
      FOR ALL
      USING (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND user_id = auth.uid()
      )
      WITH CHECK (
        org_id = (current_setting('request.jwt.claims', true)::json->>'org_id')::UUID
        AND user_id = auth.uid()
      );
  END IF;
END $$;

GRANT ALL ON public.ai_conversations TO service_role;
GRANT ALL ON public.ai_messages TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_conversations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_messages TO authenticated;
