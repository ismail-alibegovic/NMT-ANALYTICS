# Travline AI Provider Capabilities & Fallback Rules

Implemented in `nmt-analytics-api/src/lib/aiProviderCapabilities.ts`.

## Capability Matrix

| Capability Flag | Source | Purpose in Document Intelligence |
|---|---|---|
| `text` | `ai_models.advertised_capabilities.chat` / model classification | Enables optional schema-validated structured JSON assist on unstructured PDF/DOCX text |
| `vision` | `ai_models.advertised_capabilities.vision` + `verified_capabilities.vision` | Required to inspect JPEG/PNG/WebP document images via multimodal messages |
| `structuredOutput` | `ai_models.advertised_capabilities.structuredOutput` | Selects `json_object` response format when supported by the provider protocol |
| `fileInput` | Provider protocol (`gemini`, `openai`, `anthropic`) | Tracks native multimodal file support |
| `contextWindow` | `ai_models.context_window` | Bounds untrusted document prompt snippets safely |

## Fallback & External Vision Disclosure

1. **Deterministic-First Extraction:** PDFs, DOCX files, CSV/XLSX spreadsheets, and text-layer TD3 passport MRZs always execute deterministically first without sending data to external LLMs.
2. **External Vision Opt-In:** Organization managers must explicitly enable `allowExternalVisionProcessing` in `ai_document_settings` (on `/admin/documents` -> Document Intelligence), and uploaders acknowledge external image transmission before an image is ever sent to an external vision provider.
3. **Graceful Manual Fallback (`manual_fallback`):** When no vision-capable model is active, external vision opt-in is disabled, or a provider times out/errors, Travline places the document cleanly into side-by-side manual review using its short-lived private signed preview URL instead of failing the workflow or fabricating values.
4. **No Fabricated Confidence Scores:** Extraction statuses use explicit verification labels (`verified`, `needs_review`, `missing`, `mismatch`), never synthetic percentage guesses.
