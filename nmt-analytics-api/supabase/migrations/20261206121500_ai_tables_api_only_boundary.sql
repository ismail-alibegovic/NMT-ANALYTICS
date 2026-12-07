BEGIN;
-- Re-enforce Travline's API-only Data API security boundary across all M5–M13 AI tables
-- added after 20261020125419_authorization_api_only_boundary.sql.
-- All AI data is served through tenant-scoped Express APIs using service_role.
-- Preserve every service_role grant, RLS policy, row, and function. No data is deleted.
DO $$
DECLARE obj record; col record;
BEGIN
  FOR obj IN
    SELECT c.oid, n.nspname, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC, anon, authenticated', obj.nspname, obj.relname);
    FOR col IN
      SELECT attname
      FROM pg_attribute
      WHERE attrelid = obj.oid AND attnum > 0 AND NOT attisdropped AND attacl IS NOT NULL
    LOOP
      EXECUTE format('REVOKE ALL (%I) ON TABLE %I.%I FROM PUBLIC, anon, authenticated', col.attname, obj.nspname, obj.relname);
    END LOOP;
  END LOOP;
END $$;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;

-- Explicitly ensure service_role retains full API access to all AI tables
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'platform_admins',
    'ai_providers',
    'ai_usage_logs',
    'ai_action_proposals',
    'ai_models',
    'org_ai_entitlements',
    'ai_conversations',
    'ai_messages',
    'ai_signal_states',
    'ai_signal_settings',
    'ai_workflows',
    'ai_workflow_steps',
    'ai_workflow_approvals',
    'ai_document_jobs',
    'ai_document_approvals',
    'ai_document_settings'
  ] LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', tbl);
    END IF;
  END LOOP;
END $$;
COMMIT;
