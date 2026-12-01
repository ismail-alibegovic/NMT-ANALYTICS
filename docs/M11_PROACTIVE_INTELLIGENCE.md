# Travline Milestone 11 — Proactive Intelligence

## Architecture Overview

Milestone 11 extends Travline's existing M8 Executive Signals (`GET /api/ai/signals`) and M10 Embedded AI experience into a unified, tenant-isolated, strictly deterministic proactive intelligence layer. Rather than creating a separate LLM-driven polling engine, all financial, operational, readiness, and commercial detections derive exclusively from verified Postgres business tables and existing domain libraries:

- [proactiveSignals.ts](file:///Users/ismailalibegovic/Documents/Codex/2026-11-23/new-chat-6/NMT-ANALYTICS/nmt-analytics-api/src/lib/proactiveSignals.ts) — Central deterministic signal registry & evaluator.
- [departureReadiness.ts](file:///Users/ismailalibegovic/Documents/Codex/2026-11-23/new-chat-6/NMT-ANALYTICS/nmt-analytics-api/src/lib/departureReadiness.ts) — Explainable 7-check Departure Readiness Checklist evaluator.
- [dailyBriefing.ts](file:///Users/ismailalibegovic/Documents/Codex/2026-11-23/new-chat-6/NMT-ANALYTICS/nmt-analytics-api/src/lib/dailyBriefing.ts) — Zero-LLM deterministic Daily Agency Briefing with per-(org, roleScope, day) caching (60s TTL), in-flight request deduplication, cache invalidation on signal/settings mutation, and deterministic EN/BS fallback summary when AI providers are unavailable.
- [proactiveIntelligence.ts](file:///Users/ismailalibegovic/Documents/Codex/2026-11-23/new-chat-6/NMT-ANALYTICS/nmt-analytics-api/src/routes/proactiveIntelligence.ts) — Org-scoped, role-guarded HTTP endpoints (`/api/ai/proactive-signals`, `/api/ai/proactive-signals/:signalKey/state`, `/api/ai/signals/settings`, `/api/ai/departures/:id/readiness`, `/api/ai/briefing`, `/api/ai/briefing/narrative`).

---

## Signal Registry

Every signal emits a canonical envelope (`id`, `signalType`, `orgId`, `severity`, `category`, `moduleScope`, `moduleScopes`, `title`, `summary`, `count`, `entityRefs`, `evidence`, `detectedAt`, `recommendedActions`, `resolutionStatus`, `snoozedUntil`, `conditionActive`, `visibilityScope`). Duplicate IDs are suppressed at registration time, and `conditionActive` stays `true` even when a user sets `acknowledged` or `snoozed`, separating human acknowledgement from genuine business resolution.

| Category | Signal Type (`signalType`) | Visibility | Deterministic Source & Guardrails |
|---|---|---|---|
| `financial` | `overdue_installments` | `manager+` | Pending `payments` with `due_date < todayKey` (`Europe/Sarajevo`) on non-cancelled reservations; currencies separated via `byCurrency` |
| `upcoming_deadlines` | `upcoming_payment_deadlines` | `manager+` | Pending `payments` with `todayKey <= due_date <= today + upcomingDeadlineDays`; distinct from overdue |
| `financial` | `unpaid_before_departure` | `manager+` | Non-cancelled reservations with `balance_due > 0` departing within `preDeparturePaymentDays`; separated by currency |
| `financial` | `failed_payments` | `manager+` | `payments` with `status = 'failed'` on non-cancelled reservations |
| `financial` | `refund_exceptions` | `manager+` | Cancelled reservations retaining `paid_amount > 0` OR refunded payments on active reservations |
| `requires_attention` | `payment_ledger_discrepancy` | `manager+` | Integer-cent comparison of `reservation.paid_amount` vs sum of `succeeded` payments (or multi-currency conflict) |
| `financial` | `overdue_supplier_payables` | `manager+` | `supplier_payables_overview` RPC (`status = 'overdue'`), separated by currency |
| `requires_attention` | `departure_capacity_conflict` | `agent+` | Active upcoming departures where canonical booked headcount exceeds `capacity` |
| `upcoming_deadlines` | `approaching_departure_blockers` | `agent+` | Active departures within `approachingDepartureDays` having ≥1 unresolved operational blocker |
| `operational_readiness` | `missing_passenger_records` | `agent+` | Non-cancelled reservations on active upcoming departures where registered `departure_passengers < party_size` |
| `operational_readiness` | `missing_seat_assignments` | `agent+` | Evaluated **only** when `resolveDepartureCapabilities(...).hasBusTransport === true` |
| `operational_readiness` | `missing_room_assignments` | `agent+` | Evaluated **only** when `hasAccommodation === true`, checking union of `accommodation_assignments` and `departure_room_slot_assignments` |
| `operational_readiness` | `accommodation_group_split` | `agent+` | `trip_passenger_groups` (`members >= 2`) partially assigned on upcoming departures with accommodation |
| `operational_readiness` | `missing_travel_documents` | `agent+` | Evaluated via `computePassengerDocumentReadiness` **only** when `needTravelDocuments === true` |
| `operational_readiness` | `missing_flight_configuration` | `agent+` | Evaluated **only** when `hasFlight === true && flightConfigured === false` |
| `operational_readiness` | `unsigned_waivers` | `agent+` | Active upcoming departure `waiver_tokens` with `consumed_at IS NULL AND revoked_at IS NULL` |
| `operational_readiness` | `unconfirmed_supplier_services` | `manager+` | Active approaching departures with `departure_cost_items` in `unconfirmed` / `requested` |
| `requires_attention` | `stale_inquiries` | `agent+` | Open `inquiries` untouched `> staleInquiryDays` or past `next_action_at` |
| `upcoming_deadlines` | `expiring_quotations` | `agent+` | Open (`draft`/`sent`) quotations with `valid_until <= today + expiringQuotationDays` |
| `commercial` | `pending_quotations` | `agent+` | `sent` quotations untouched `> staleInquiryDays` (deduplicated from expiring) |
| `requires_attention` | `pending_reservations` | `agent+` | `pending` reservations on active upcoming departures |
| `commercial` | `low_occupancy_departures` | `agent+` | Active departures within `lowOccupancyWindowDays` below `lowOccupancyThresholdPct` |

### Configurable Threshold Defaults (`ai_signal_settings`)
- `approachingDepartureDays`: `14` (1–90)
- `preDeparturePaymentDays`: `14` (1–90)
- `upcomingDeadlineDays`: `7` (1–60)
- `staleInquiryDays`: `3` (1–30)
- `expiringQuotationDays`: `5` (1–30)
- `lowOccupancyWindowDays`: `30` (7–180)
- `lowOccupancyThresholdPct`: `50` (10–90)

---

## Departure Readiness Checklist Checks

Evaluated in `evaluateDepartureReadinessFromSnapshot` / `computeDepartureReadiness` (`GET /api/ai/departures/:id/readiness`):

1. `passenger_info` — Party size vs registered passengers and non-empty names.
2. `reservation_status` — Confirmation state of active (non-cancelled) reservations.
3. `payment_status` — Manager+ only; open balances and overdue installments (never leaked to `agent` role).
4. `transport_assignments` — Applicable only when `hasBusTransport` (bus seat assignments) or `hasFlight` (configured segments).
5. `accommodation_assignments` — Applicable only when `hasAccommodation` (buildings/allocations, roomed passengers, split groups).
6. `travel_documentation` — Applicable only when `needTravelDocuments` or issued `waiver_tokens` exist.
7. `manifest_readiness` — Capacity bounds, operational sub-blockers, and (for manager+) supplier confirmations.

**Scoring rule:** Only `applicable` checks enter the denominator (`passedChecksCount / applicableCount`). If any required check is `blocked`, `overallStatus` is strictly `not_ready` (never `ready`). Cancelled/completed departures return `cancelled`/`completed` without false operational warnings.

---

## Migration Note

- Additive migration [20261201180000_proactive_signals_state.sql](file:///Users/ismailalibegovic/Documents/Codex/2026-11-23/new-chat-6/NMT-ANALYTICS/nmt-analytics-api/supabase/migrations/20261201180000_proactive_signals_state.sql) adds `public.ai_signal_states` and `public.ai_signal_settings` with `org_id` RLS.
- Both read and write API paths degrade cleanly (`42P01` / `PGRST205` safe handling) before database migration application so preview endpoints never emit HTTP 500s.
