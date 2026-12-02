import { supabaseAdmin } from './supabase';
import { classifyModel, type AiProviderType } from './aiProviders';
import { resolveActiveAiProvider, resolveProviderForCapability } from './aiProviderService';

export interface OrgDocumentAiCapabilities {
  configured: boolean;
  providerId: string | null;
  providerName: string | null;
  providerType: AiProviderType | null;
  modelId: string | null;
  visionProviderId?: string | null;
  visionModelId?: string | null;
  visionCapabilitySource?: 'verified' | 'advertised' | 'none';
  text: boolean;
  vision: boolean;
  structuredOutput: boolean;
  fileInput: boolean;
  contextWindow: number | null;
  externalProvider: boolean;
  allowExternalVisionProcessing: boolean;
  externalDisclosureAcknowledgedAt: string | null;
  retentionDays: number;
  visionFallbackMessage: string;
}

export interface OrgDocumentSettings {
  orgId: string;
  allowExternalVisionProcessing: boolean;
  externalDisclosureAcknowledgedAt: string | null;
  externalDisclosureAcknowledgedBy: string | null;
  retentionDays: number;
  updatedAt: string | null;
}

export async function getOrgDocumentSettings(orgId: string): Promise<OrgDocumentSettings> {
  try {
    const { data } = await supabaseAdmin
      .from('ai_document_settings')
      .select(
        'org_id, allow_external_vision_processing, external_disclosure_acknowledged_at, external_disclosure_acknowledged_by, retention_days, updated_at',
      )
      .eq('org_id', orgId)
      .maybeSingle();

    if (!data) {
      return {
        orgId,
        allowExternalVisionProcessing: false,
        externalDisclosureAcknowledgedAt: null,
        externalDisclosureAcknowledgedBy: null,
        retentionDays: 90,
        updatedAt: null,
      };
    }

    return {
      orgId,
      allowExternalVisionProcessing: Boolean((data as any).allow_external_vision_processing),
      externalDisclosureAcknowledgedAt: (data as any).external_disclosure_acknowledged_at ?? null,
      externalDisclosureAcknowledgedBy: (data as any).external_disclosure_acknowledged_by ?? null,
      retentionDays: Number((data as any).retention_days ?? 90),
      updatedAt: (data as any).updated_at ?? null,
    };
  } catch {
    return {
      orgId,
      allowExternalVisionProcessing: false,
      externalDisclosureAcknowledgedAt: null,
      externalDisclosureAcknowledgedBy: null,
      retentionDays: 90,
      updatedAt: null,
    };
  }
}

export async function resolveOrgDocumentAiCapabilities(orgId: string): Promise<OrgDocumentAiCapabilities> {
  const [provider, visionResolution, settings] = await Promise.all([
    resolveActiveAiProvider(orgId, 'tools'),
    resolveProviderForCapability(orgId, 'vision', { allowExternalVisionProcessing: true }).catch(() => ({
      provider: null,
      capabilitySource: 'none' as const,
      reason: 'NO_CAPABLE_MODEL_CONFIGURED' as const,
    })),
    getOrgDocumentSettings(orgId),
  ]);

  if (!provider) {
    const hasCatalogVision = Boolean(visionResolution.provider);
    return {
      configured: hasCatalogVision,
      providerId: visionResolution.provider?.id ?? null,
      providerName: visionResolution.provider?.providerType ?? null,
      providerType: visionResolution.provider?.providerType ?? null,
      modelId: visionResolution.provider?.model ?? null,
      visionProviderId: visionResolution.provider?.id ?? null,
      visionModelId: visionResolution.provider?.model ?? null,
      visionCapabilitySource: visionResolution.capabilitySource,
      text: false,
      vision: hasCatalogVision,
      structuredOutput: false,
      fileInput: false,
      contextWindow: null,
      externalProvider: hasCatalogVision,
      allowExternalVisionProcessing: settings.allowExternalVisionProcessing,
      externalDisclosureAcknowledgedAt: settings.externalDisclosureAcknowledgedAt,
      retentionDays: settings.retentionDays,
      visionFallbackMessage:
        'No active AI provider is configured. Deterministic PDF/MRZ/CSV/XLSX parsing works locally; image-only scans enter manual side-by-side review.',
    };
  }

  let providerName: string | null = null;
  let contextWindow: number | null = null;
  let modelCaps: Record<string, any> | null = null;

  try {
    const [{ data: provRow }, { data: modelRow }] = await Promise.all([
      supabaseAdmin
        .from('ai_providers')
        .select('display_name, provider_slug, base_url')
        .eq('id', provider.id)
        .maybeSingle(),
      supabaseAdmin
        .from('ai_models')
        .select('advertised_capabilities, verified_capabilities, context_window')
        .eq('provider_id', provider.id)
        .eq('model_id', provider.model)
        .maybeSingle(),
    ]);

    providerName = (provRow as any)?.display_name ?? null;
    if (modelRow) {
      contextWindow = Number((modelRow as any).context_window || 0) || null;
      const verified = ((modelRow as any).verified_capabilities || {}) as Record<string, any>;
      const advertised = ((modelRow as any).advertised_capabilities || {}) as Record<string, any>;
      modelCaps = { ...advertised, ...verified };
    }
  } catch {
    // Non-blocking metadata lookup
  }

  const fallbackClassification = classifyModel(provider.model).advertisedCapabilities;
  const text = Boolean(modelCaps?.chat ?? fallbackClassification.chat ?? true);
  // Strict capability routing: never infer vision from model names or fallback heuristics
  const vision = Boolean(visionResolution.provider);
  const structuredOutput = Boolean(modelCaps?.structuredOutput ?? fallbackClassification.structuredOutput ?? true);
  const fileInput = provider.providerType === 'gemini' || provider.providerType === 'openai' || provider.providerType === 'anthropic';

  const isLocalOllama =
    provider.protocol === 'ollama_compatible' ||
    Boolean(provider.baseUrl && /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(provider.baseUrl));

  return {
    configured: true,
    providerId: provider.id,
    providerName: providerName || provider.providerType,
    providerType: provider.providerType,
    modelId: provider.model,
    visionProviderId: visionResolution.provider?.id ?? null,
    visionModelId: visionResolution.provider?.model ?? null,
    visionCapabilitySource: visionResolution.capabilitySource,
    text,
    vision,
    structuredOutput,
    fileInput,
    contextWindow,
    externalProvider: !isLocalOllama,
    allowExternalVisionProcessing: settings.allowExternalVisionProcessing,
    externalDisclosureAcknowledgedAt: settings.externalDisclosureAcknowledgedAt,
    retentionDays: settings.retentionDays,
    visionFallbackMessage: vision
      ? settings.allowExternalVisionProcessing
        ? `Vision model (${visionResolution.provider?.model}) is available (${visionResolution.capabilitySource}) and external document vision processing is authorized by your organization.`
        : `Vision model (${visionResolution.provider?.model}) is available, but external vision processing requires explicit organization opt-in in Document Settings. Falling back to deterministic + manual review.`
      : 'No enabled AI model with verified or configured image/vision capability is active. Deterministic text/MRZ/table extraction will run and images will enter manual side-by-side review.',
  };
}
