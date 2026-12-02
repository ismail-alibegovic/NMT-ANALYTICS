# Travline Intelligence — M10 & M11 Closure Report

**Branch:** `feat/travline-intelligence` (PR #178 -> `release/commercial-rc-2026-11-24`)  
**Staging Environment Verified:** Supabase `hlyqrwytlrimtrjncmez` + Vercel Preview (`https://travline-chnxqdhfz-ia-production-s-projects.vercel.app`)  
**Production Safety:** Production Supabase (`hacutwknfgufrqlgdiia`) untouched.

## 1. Migration & Schema Closure

Both previously unapplied M10/M11 additive migrations were updated to replace `DROP POLICY IF EXISTS` with purely additive `DO $$ BEGIN IF NOT EXISTS ... CREATE POLICY ... END IF; END $$;` blocks so they run through the authorized non-destructive migration flow cleanly:

| Migration File | Staging Applied Version | Objects & RLS Verified |
|---|---|---|
| `nmt-analytics-api/supabase/migrations/20261201120000_ai_conversations.sql` | `20261201174515` (`ai_conversations`) | `public.ai_conversations`, `public.ai_messages`, `idx_ai_conversations_org_user_updated`, `idx_ai_messages_conv_created`, RLS enabled (`true`), `ai_conversations_org_user_privacy`, `ai_messages_org_user_privacy` |
| `nmt-analytics-api/supabase/migrations/20261201180000_proactive_signals_state.sql` | `20261201174551` (`proactive_signals_state`) | `public.ai_signal_states`, `public.ai_signal_settings`, `idx_ai_signal_states_org_status_snooze`, RLS enabled (`true`), `ai_signal_states_org_isolation`, `ai_signal_settings_org_isolation` |

## 2. Live Staging Persistence & Isolation Verification

- Verified `GET /api/ai/conversations` returns `persistenceAvailable: true` on live Staging Preview.
- Verified `/ai-assistant` conversation reload persistence across hard page reload AND fresh authenticated Chromium context in `nmt-analytics-admin/e2e/m12-workflows.spec.ts`.
- Verified `POST /api/ai/proactive-signals/:signalKey/state` (`acknowledge`, `reopen`) persists (`persisted: true`) and survives page reload, and `PATCH /api/ai/signals/settings` persists custom thresholds (`staleInquiryDays`) and restores defaults.
- Verified RLS policy predicates in Staging Postgres enforcing `org_id` + `auth.uid()` privacy on `ai_conversations`/`ai_messages` and `org_id` isolation on `ai_signal_states`/`ai_signal_settings`.

## 3. Runtime & Toolchain Alignment

- Installed Node 24 LTS (`node@24` v24.23.0 via Homebrew at `/opt/homebrew/opt/node@24/bin`).
- Re-ran the full API test suite on Node v24.23.0 (`142/142` files, `1,282/1,282` tests passing, including `productionEnvironment.test.ts` 11/11).
- Re-ran the full Admin lint, Vitest (`91/91` files, `653/653` tests), and Vite build (`0` errors) on Node v24.23.0.
- Added Staging-only exact-ID cleanup to `nmt-analytics-admin/e2e/pilot-ai-intelligence.spec.ts` and `nmt-analytics-admin/e2e/m12-workflows.spec.ts`.
