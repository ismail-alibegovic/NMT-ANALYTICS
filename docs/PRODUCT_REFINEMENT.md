# Travline — Product Experience & Commercial Polish Report

**Branch:** `release/commercial-consolidation-2026-12`  
**Starting Baseline Commit:** `343f42deea47cd3bd564818beaa47743e0e28f77` (PR #179)  
**Environment Policy:** Staging & isolated preview verification only (`main` and Production `hacutwknfgufrqlgdiia` untouched).

---

## 1. Visual & Functional Audit Methodology

Inspected the running React/Vite Admin workspace across:
- **Viewports:** Desktop (`1440×900`), Tablet (`768×1024`), Mobile (`390×844`)
- **Locales:** English (`en`) and Bosnian (`bs`)
- **Themes:** Light and Dark
- **Roles & Entitlements:**
  - `director` (platform administrator, AI-enabled org)
  - `manager` (finance & operational management)
  - `agent` (sales & reservations, AI-enabled, no agency finance)
  - `viewer` (read-only access)
  - `unentitled_director` (director inside an org without AI entitlement)

Across 44 automated multi-route browser passes (`BEFORE` baseline vs. `AFTER` verification) paired with visual PNG inspection, zero `pageerror`s, zero `ErrorBoundary` hits, and zero horizontal overflow remained after remediation.

---

## 2. Page-by-Page Product Inventory & Remediation Summary

| Route / Area | Purpose | Defects Identified in Baseline | Actionable Improvements Applied |
|---|---|---|---|
| **Global Shell / Header (`AppHeader`, `UserDropdown`, `QuickCreateModal`, `ErrorBoundary`)** | Workspace chrome, quick search, global AI trigger, quick creation, user menu | Viewers saw `+ Create` CTA; mobile header rendered invisible/low-contrast PNG logo and dual AI buttons when menu expanded; `UserDropdown` showed generic email prefix & dead `<button>` Support item; `ErrorBoundary` used clashing green/purple buttons; `plus.svg` / arrow icons had `fill=""`. | Fixed `fill="currentColor"` on 5 SVG icons (`plus.svg`, `arrow-down.svg`, `arrow-up.svg`, `arrow-right.svg`, `alert.svg`); gated `+ Create` and `QuickCreateModal` options on `hasAccess("agent", role)` via `useOptionalApp()`; switched mobile brand mark to `/images/brand/travline-icon.svg` linking to `/home`; hid desktop `GlobalAiTrigger` below `lg`; added initials/full-name/role badge & `/academy` link to `UserDropdown`; harmonized `ErrorBoundary` styling. |
| **Sidebar Navigation (`AppSidebar`)** | Role- & module-scoped agency navigation | Unentitled organizations (`ai.canUseAi === false`) still saw footer `Travline AI` route; `/settings` active detection needed subpath distinction from `/settings/public-forms`. | Gated footer `/ai-assistant` link on `ai?.canUseAi !== false`; matched `/` alias to `/home` and `/settings/ai`, `/settings/pdf-templates` cleanly without colliding with `/settings/public-forms`. |
| **Home Command Center (`/home`, `HomeHub`)** | Daily operations hub: AI briefing, attention queue, departures, open balances | Viewers saw `+ New reservation`; mixed-currency mode rendered an empty bordered `"Select currency"` box inside `UPCOMING DEPARTURES`; no `"All"` currency reset pill; local `common_amount(lang)` duplicate helper. | Gated `+ New reservation` on `hasAccess("agent", role)`; added `"All"` currency reset pill alongside `BAM`/`EUR`; removed empty bordered placeholder inside Departures panel; replaced `common_amount` with `t.common.amount`. |
| **Analytics & Executive Insights (`/dashboard`, `Dashboard/Home`, `ExecutiveSignalsCard`, `RevenueCopilotCard`)** | Commercial KPIs, revenue & bookings charts, proactive signals, Revenue Copilot | `ExecutiveSignalsCard` & `ContextualSignalsBanner` threw `TypeError` when optional `entityRefs`/`recommendedActions` arrays were missing; Agent/Viewer KPI grid kept `lg:grid-cols-5` leaving 2 dead columns; `Cancel Rate` icon rendered blank purple box; `RevenueCopilotCard` was hidden completely under mixed currencies. | Guarded `entityRefs`/`recommendedActions` safely; switched KPI grid to `lg:grid-cols-5` (manager+) vs `lg:grid-cols-3` (agent/viewer) and charts to `xl:grid-cols-2`; restored `arrow-down.svg`; added `"All"` currency pill; kept `RevenueCopilotCard` available for manager+ with dedicated per-currency `byCurrency` cards when `multiCurrency === true`. |
| **Travline AI Workspace (`/ai-assistant`, `AiAssistant`, `AiConversationView`, `DashboardIntelligenceCard`)** | Unified conversational AI workspace, history rail, inline action drafts & workflows | Desktop displayed two `New Chat` buttons simultaneously; loading state (`aiEntitled === null`) lacked a skeleton; `/settings/ai` link displayed to non-platform-admins on `noProvider`; error messages lacked retry button; placeholder suggested legacy standalone package creation. | Added calm loading skeleton on `aiEntitled === null`; hid header `New Chat` button when conversation rail is open; gated `/settings/ai` link on `isPlatformAdmin` with `contactAdminForAi` fallback (BS/EN); added `Try Again` retry button on error bubbles; resolved user first name before email prefix fallback; updated placeholder & 4th quick prompt to agency inquiry/installment workflows. |
| **Unified Payments (`/payments`, `UnifiedPayments`)** | Collection KPIs, overdue receivables, payment & transaction ledgers | Mixed-currency orgs saw 4 repeating `"Select currency"` KPI cards with no currency switcher UI; `Pending` (`alert.svg`) & `Overdue` (`arrow-down.svg`) KPI badges rendered blank inside colored containers. | Fixed `alert.svg` & `arrow-down.svg` to `fill="currentColor"`; added `"All"` + per-currency selector pill bar wired to `getPaymentDashboard(currency)`. |
| **Financial Reports (`/reports`, `Reports`)** | Period-filtered revenue, balance, status breakdown, package analytics, CSV export | Missing `"All"` currency reset pill after selecting a specific currency; unguarded payment-status card counts. | Added `"All"` currency reset pill and `?? 0` safe status count fallbacks while preserving mixed-currency safety guards. |
| **Reservations (`/reservations`, `/reservations/:id`, `Reservations`, `ReservationDetail`)** | Reservation pipeline, traveler manifests, accommodation, payments & documents | Solid primary blue `Payments` button on every table row competed with page `+ New reservation` CTA; narrow row actions container could wrap vertically on desktop; `ContextualSignalsBanner` crashed on optional arrays. | Styled row `Payments` CTA as calm brand-accent outline button with `min-w-[220px]` action group; guarded `ContextualSignalsBanner` arrays. |
| **Documents (`/admin/documents`, `Documents`)** | File storage & M13 AI document extraction | Missing defensive guard on `doc.type` crashed `DataTable` cell render when `type` was omitted. | Guarded `mimeType = doc.type || ''` before `startsWith`/`===` checks. |
| **Settings (`/settings`, `Settings`)** | Organization, SMTP/SMS, branding, agency profile, plan tiers & team access | Missing array guards on `planData.entitledModules` and `tier.modules`; `useEffect` mount hook had unstable dep warnings. | Guarded `entitledModules` and `tier.modules`; stabilized all 7 settings fetchers with `useCallback`. |
| **User Profile (`/profile`, `Profile`)** | Personal profile & read-only org summary | Passed dummy `onSearchChange={() => {}}` to `PageToolbar`, rendering a dead empty search box. | Passed `hideSearch` prop on `<PageToolbar />`. |
| **Academy (`/academy`), Integrations (`/integrations`), Receipts (`/operations/receipts`), Customers (`/customers`), Audit Logs (`/admin/audit-logs`), AI Add-On (`/settings/ai`)** | Help guides, widget/eTurista, receipts, CRM, audit trail, AI allowance | Inspected across `1440×900` BS/EN; clean layouts, zero crashes or overflow; `arrow-right.svg` fix restored icons inside Academy `Read guide` buttons. | Verified `0` errors, balanced cards, and complete BS/EN copy parity. |

---

## 3. Performance, Bundle Splitting & Maintainability

- **Lazy Route & Panel Splitting:**
  - `src/App.tsx`: Lazy-loaded `AppLayout` behind `<Suspense fallback={<PageSkeleton />}>`.
  - `src/layout/AppLayout.tsx`: Lazy-loaded `AiAssistantPanel` when `isPanelOpen` or `activeReviewDocumentId` is active (preserving lazy chunk splitting while keeping `DocumentReviewModal` operational when triggered from `/admin/documents`; guarded by `src/tests/appLayoutDocumentReview.test.tsx`).
  - `src/context/QuickCreateContext.tsx`: Lazy-loaded `QuickCreateModal` only when `isOpen` is true.
  - `src/layout/AppHeader.tsx`: Lazy-loaded `GlobalSearch` only when `isSearchOpen` is true.
  - `vite.config.ts`: Added `i18n-bs`, `i18n-en`, and `vendor-axios` manual chunks.
- **Measured Bundle Impact (`vite build`):**
  - **Before:** `index-*.js` = `857.5 kB` (`268.36 kB` gzip)
  - **After:** `index-*.js` = `249.26 kB` (`80.64 kB` gzip) (**-70.9% main entry size**), with `AppLayout` (`66.40 kB`), `AiAssistantPanel` (`34.44 kB`), `vendor-axios` (`51.44 kB`), `i18n-bs` (`172.33 kB`), and `i18n-en` (`166.07 kB`) split cleanly.
- **ESLint Hook Hygiene:**
  - Resolved all **17** actionable `react-hooks/exhaustive-deps` warnings across 12 files (`SendMessage.tsx`, `AutoSeatingPanel.tsx`, `DrustvaTab.tsx`, `CreateReservationModal.tsx`, `AppContext.tsx`, `Inquiries.tsx`, `Itineraries.tsx`, `ItineraryDetail.tsx`, `QuotationDetail.tsx`, `Quotations.tsx`, `Suppliers.tsx`, `Settings.tsx`).
  - Admin lint status: **0 errors**, **29 warnings** (down from 44; 0 remaining `react-hooks/exhaustive-deps` warnings, only pre-existing `react-refresh/only-export-components` context/helper notices).
- **Backend Public Widget Integration Coverage:**
  - Added `nmt-analytics-api/src/tests/publicWidgetRoute.test.ts` (3 tests) verifying `GET /api/public/:orgId/widget` (200 HTML bound to valid `orgId`, 404 `ORG_NOT_FOUND` without `__ORG_ID__` template reflection) and strict `org_id` tenant isolation across `/api/public/:orgId/packages` and `/api/public/:orgId/departures`.

---

## 4. Staging Live AI Status & Verification Gate

- Verified against Staging Supabase (`hlyqrwytlrimtrjncmez`):
  - Platform AI provider `HCNSEC AI Models` (`openai_compatible`, `default_model: sensenova-6.8-flash-lite`, `is_active: true`, `last_test_status: "ok"`) is active.
  - `Travline Staging Demo Agency` (`62f35dc5-fb4b-44a1-ad54-0e5dd62ac5c1`) has `is_enabled: true`, `status: active`, `monthly_request_limit: 5000`.
- **Documented Blocker for Local Live LLM Execution:** Staging user passwords are not stored in the repository/environment, local `.env.local` has `TRAVLINE_SUPABASE_SERVICE_ROLE_KEY="[SENSITIVE]"`, and local Docker daemon is offline. Auth checks were never bypassed (`auth.users` untouched). Live external HCNSEC execution remains gated behind owner-supplied Staging credentials or Staging Acceptance CI (`E2E_LIVE_AI_PROVIDER=1`).
