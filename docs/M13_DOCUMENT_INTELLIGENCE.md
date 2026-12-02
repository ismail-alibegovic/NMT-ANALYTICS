# Milestone 13 — Document Intelligence & Intelligent Data Import

Milestone 13 transforms everyday travel agency documents into validated, editable, human-approved operational data across Travline.

## Architecture Overview

- **Security & Validation (`nmt-analytics-api/src/lib/documentSecurity.ts`):**
  - Enforces allowed formats (`PDF` <= 15 MB, `JPEG`/`PNG`/`WebP` <= 10 MB, `XLSX` <= 10 MB, `CSV` <= 5 MB, `DOCX` <= 10 MB) with magic-byte sniffing, MIME-vs-header matching, encrypted-PDF (`/Encrypt`) rejection, bounded ZIP central-directory inspection (`<= 500` entries, `<= 25 MB` uncompressed, `<= 100x` ratio, no path traversal), spreadsheet formula-injection sanitization (`=`, `+`, `-`, `@`, `\t`, `\r`), SHA-256 checksum tracking, and prompt-injection delimiters (`UNTRUSTED_DOCUMENT_CONTENT_START` / `END`).
- **Deterministic Extraction (`nmt-analytics-api/src/lib/passportMrz.ts`, `documentParsers.ts`):**
  - Uses `pdf-parse/lib/pdf-parse.js` (with standalone `Uint8Array.from(buffer)` copy for Node 24 Buffer slab safety) with per-page reference capture (`sourceReferences`).
  - Uses `PapaParse` (`dynamicTyping: false` to preserve leading zeros) and `ExcelJS` for bulk passenger CSV/XLSX import with automatic EN/BS header matching, interactive column remapping, date/nationality normalization, and duplicate row flagging.
  - Uses bounded `zlib.inflateRawSync` extraction on `word/document.xml` for DOCX contracts/itineraries.
  - Uses ICAO 9303 TD3 (2 × 44-char) MRZ parsing and ISO/IEC 7501 check-digit validation, visual-vs-MRZ discrepancy flagging, and expiry/date-consistency validation.
- **Service & Human Approval Gate (`nmt-analytics-api/src/lib/documentIntelligenceService.ts`, `routes/aiDocuments.ts`):**
  - Stores uploads exclusively in private Supabase Storage (`documents` bucket under `${orgId}/ai-documents/...`) with 5-minute (`300s`) signed preview URLs.
  - Computes SHA-256 `approval_hash` bound to `(jobId, extractionVersion, documentType, targetEntityType, targetEntityId, editedData)` and optimistic lock `version`. Edits bump `extraction_version` and revoke previous approvals.
  - Executes imports strictly via existing Travline services (`assertPassengerCreationCapacity` for `departure_passengers`, `itineraries` + `itinerary_versions` + `itinerary_items`, `create_hotel_inventory` draft hotels, draft `flights`), enforces idempotency keys, and strictly blocks autonomous financial posting, invoice marking as paid, refunds, ticket purchases, or contract execution.
- **UI & Global AI Integration (`nmt-analytics-admin`):**
  - Reusable `DocumentUploadZone.tsx`, `DocumentExtractionCard.tsx`, `DocumentReviewModal.tsx` (desktop split preview/edit + mobile responsive toggle), `/admin/documents` Document Intelligence workspace tab (`DocumentIntelligenceSection.tsx`), inline Global AI Panel / `/ai-assistant` attachment upload, contextual `ImportFromDocumentButton.tsx` on `DepartureDetail`, `ReservationDetail`, `Hotels`, and `Flights`, plus M12 `package_builder` workflow handoff (`documentJobId`).

## Supported Document Types & Honest Limitations

| Type | Extraction & Import Behavior | Explicit Safety / Limitations |
|---|---|---|
| **Passport / ID** | ICAO TD3 MRZ checksums + visual cross-check; creates or updates `departure_passengers` with capacity checks | Image-only passports require vision-capable provider + org opt-in; otherwise enter manual side-by-side review (`manual_fallback`). No biometrics or facial recognition. |
| **Bulk Passenger List (CSV/XLSX)** | EN/BS column auto-mapping, column remapping, duplicate & row error detection, selective row import, capacity enforcement | Enforces `assertPassengerCreationCapacity` against target reservation & departure; requires explicit reservation target selection. |
| **Itinerary / Programme** | Title, destination, dates, duration, included/excluded services, day-by-day items -> creates draft `itinerary` + items OR starts M12 `package_builder` | Unstructured PDFs fall back cleanly to editable review without fabricating missing days. |
| **Hotel Offer / Confirmation** | Extracts property, dates, room quantities, meal plans, currency, cancellation/payment deadlines, matches existing org `hotels`/`suppliers` | Draft-only (`unconfirmed_offer` / `supplier_confirmation` distinction); never marks reservations confirmed; `manager+` required for catalog write. |
| **Flight Itinerary / Ticket** | Extracts airline, flight number, 3-letter IATA airports, ISO timestamps with timezone offsets, PNR, baggage -> draft `flights` row | Explicit `liveStatusVerified: false` banner; never checks live GDS or purchases tickets; `manager+` required. |
| **Supplier Invoice** | Extracts supplier, invoice number, dates, currency, integer-cent subtotal/tax/total arithmetic check, duplicate `supplier_payables` check | Draft review only (`financialPostingBlocked: true`); NEVER posts ledger entries, marks paid, records payments, or issues refunds. |
| **Contracts & Confirmations** | Separates `extractedFacts` (parties, dates, obligations with `sourcePage`) from `summary` | Explicit `notLegalAdvice: true` & `autoExecutionBlocked: true`; never auto-executes contractual obligations. |
