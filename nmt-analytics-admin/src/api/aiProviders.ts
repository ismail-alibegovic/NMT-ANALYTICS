import { get, post, patch, put, del } from './client';

export type AiProviderType = 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';
export type AiProtocol =
  | 'openai_chat_completions'
  | 'openai_responses'
  | 'anthropic_messages'
  | 'gemini_generate_content'
  | 'ollama_compatible';

export interface AiProviderDto {
  id: string;
  scope: 'platform' | 'org';
  orgId: string | null;
  providerSlug: string | null;
  providerType: AiProviderType;
  protocol: AiProtocol;
  authMethod: string;
  displayName: string;
  baseUrl: string | null;
  modelsEndpoint: string | null;
  keyHint: string;
  defaultModel: string;
  fallbackModel: string | null;
  connectTimeoutMs: number;
  requestTimeoutMs: number;
  maxOutputTokens: number;
  isDefault: boolean;
  isFallback: boolean;
  isActive: boolean;
  priority: number;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastTestError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAiProviderPayload {
  providerSlug?: string | null;
  providerType: AiProviderType;
  protocol?: AiProtocol;
  authMethod?: string;
  displayName: string;
  baseUrl?: string | null;
  modelsEndpoint?: string | null;
  customHeaders?: Record<string, string> | null;
  apiKey: string;
  defaultModel: string;
  fallbackModel?: string | null;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxOutputTokens?: number;
  isDefault?: boolean;
  isFallback?: boolean;
  isActive?: boolean;
  priority?: number;
}

export interface AiModelDto {
  id: string;
  provider_id: string;
  model_id: string;
  display_name: string;
  category: 'chat' | 'reasoning' | 'embedding' | 'audio_asr' | 'audio_tts' | 'vision' | 'other';
  source: 'discovered' | 'manual';
  is_enabled: boolean;
  is_default_chat: boolean;
  is_default_tools: boolean;
  is_fallback: boolean;
  advertised_capabilities: Record<string, boolean>;
  verified_capabilities?: Record<string, any>;
  context_window: number | null;
  pricing_type: 'token' | 'per_request' | 'free' | 'unknown';
  input_cost_per_1m: number | null;
  output_cost_per_1m: number | null;
  ai_providers?: { id: string; display_name: string; provider_type: string; provider_slug: string | null };
}

export interface AiUsageLogDto {
  id: string;
  org_id?: string;
  provider_type: string;
  model: string;
  feature_key: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd?: number | null;
  actual_cost_usd?: number | null;
  cost_status?: string;
  status: string;
  latency_ms: number;
  ttft_ms?: number | null;
  tokens_per_sec?: number | null;
  error_message?: string | null;
  created_at: string;
}

export interface OrgAiEntitlementResponse {
  entitlement: {
    org_id: string;
    is_enabled: boolean;
    status: 'disabled' | 'trial' | 'active' | 'suspended' | 'expired';
    monthly_request_limit: number;
    monthly_token_limit: number;
    per_user_daily_request_limit: number;
    emergency_disabled: boolean;
  };
  consumption: {
    monthRequests: number;
    monthTokens: number;
  };
  isPlatformAdmin?: boolean;
}

const AI_LONG_TIMEOUT = { timeout: 60000 };

function readBrowserAuthToken(): string | null {
  try {
    const token = localStorage.getItem('nmt_auth_token') || localStorage.getItem('nmt_token');
    if (token) return token;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.includes('-auth-token')) {
        const val = localStorage.getItem(key);
        if (val) {
          const parsed = JSON.parse(val);
          if (parsed?.access_token) return parsed.access_token;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function getOrgAiEntitlement(): Promise<OrgAiEntitlementResponse> {
  const { data } = await get<OrgAiEntitlementResponse>('/ai-entitlement');
  return data;
}

export async function getOrgAiUsage(): Promise<{ logs: AiUsageLogDto[]; summary: { count: number; totalTokens: number } }> {
  const { data } = await get<{ logs: AiUsageLogDto[]; summary: { count: number; totalTokens: number } }>('/ai-usage');
  return data;
}

export async function listPlatformAiProviders(): Promise<AiProviderDto[]> {
  const { data } = await get<{ providers: AiProviderDto[] }>('/platform/ai-providers');
  return data.providers || [];
}

export async function createPlatformAiProvider(payload: CreateAiProviderPayload): Promise<AiProviderDto> {
  const { data } = await post<AiProviderDto>('/platform/ai-providers', payload);
  return data;
}

export async function updatePlatformAiProvider(id: string, payload: Partial<CreateAiProviderPayload>): Promise<AiProviderDto> {
  const { data } = await patch<AiProviderDto>(`/platform/ai-providers/${id}`, payload);
  return data;
}

export async function deletePlatformAiProvider(id: string): Promise<void> {
  await del(`/platform/ai-providers/${id}`);
}

export async function testPlatformAiProvider(id: string, model?: string): Promise<{
  ok: boolean;
  latencyMs: number;
  routedModel?: string;
  discoverySupported?: boolean;
  discoveredCount?: number;
  discoveryError?: string | null;
  sampleReply?: string;
  error?: string;
}> {
  const { data } = await post<any>(`/platform/ai-providers/${id}/test`, model ? { model } : {}, AI_LONG_TIMEOUT);
  return data;
}

export async function discoverPlatformAiModels(id: string): Promise<{ supported: boolean; models: any[]; savedCount?: number; error?: string }> {
  const { data } = await post<any>(`/platform/ai-providers/${id}/discover-models`, {}, AI_LONG_TIMEOUT);
  return data;
}

export async function listPlatformAiModels(params?: { providerId?: string; category?: string; q?: string }): Promise<AiModelDto[]> {
  const { data } = await get<{ models: AiModelDto[] }>('/platform/ai-models', { params: params || {} });
  return data.models || [];
}

export async function createManualPlatformModel(payload: {
  providerId: string;
  modelId: string;
  displayName: string;
  category: AiModelDto['category'];
  pricingType?: 'token' | 'per_request' | 'free' | 'unknown';
}): Promise<AiModelDto> {
  const { data } = await post<AiModelDto>('/platform/ai-models', payload);
  return data;
}

export async function updatePlatformAiModel(
  id: string,
  payload: { isEnabled?: boolean; isDefaultChat?: boolean; isDefaultTools?: boolean; isFallback?: boolean },
): Promise<AiModelDto> {
  const { data } = await patch<AiModelDto>(`/platform/ai-models/${id}`, payload);
  return data;
}

export interface TestPlatformAiModelResult {
  ok: boolean;
  id: string;
  modelId: string;
  routedModel?: string;
  latencyMs: number;
  verifiedCapabilities?: Record<string, any>;
  advertisedCapabilities?: Record<string, any>;
  diagnostics?: string;
  error?: string;
}

export async function testPlatformAiModel(id: string): Promise<TestPlatformAiModelResult> {
  const { data } = await post<TestPlatformAiModelResult>(`/platform/ai-models/${id}/test`, {}, AI_LONG_TIMEOUT);
  return data;
}

export async function runPlatformPlayground(payload: {
  providerId: string;
  modelId: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'text' | 'json_object';
  testTools?: boolean;
}): Promise<any> {
  const { data } = await post<any>('/platform/ai-playground/run', payload, AI_LONG_TIMEOUT);
  return data;
}

export async function streamPlatformPlayground(
  payload: {
    providerId: string;
    modelId: string;
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    temperature?: number;
    maxTokens?: number;
    responseFormat?: 'text' | 'json_object';
    testTools?: boolean;
  },
  onChunk: (delta: string) => void,
  signal?: AbortSignal,
): Promise<any> {
  const token = readBrowserAuthToken();
  const base = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
  const resp = await fetch(`${base}/platform/ai-playground/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok) {
    let errText = `HTTP ${resp.status}`;
    try {
      const json: any = await resp.json();
      errText = json?.error || json?.message || errText;
    } catch {
      // ignore
    }
    throw new Error(errText);
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/event-stream') || !resp.body) {
    return resp.json();
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: any = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const raw = trimmed.slice(5).trim();
      if (!raw) continue;
      const evt = JSON.parse(raw);
      if (evt.type === 'delta' && evt.text) {
        onChunk(evt.text);
      } else if (evt.type === 'done') {
        finalResult = evt.result;
      } else if (evt.type === 'error') {
        throw new Error(evt.error || 'Playground stream failed');
      }
    }
  }
  return finalResult;
}

export async function listPlatformAiEntitlements(): Promise<Array<{ id: string; name: string; slug: string; plan: string; entitlement: any }>> {
  const { data } = await get<{ organizations: any[] }>('/platform/ai-entitlements');
  return data.organizations || [];
}

export async function updatePlatformAiEntitlement(orgId: string, payload: any): Promise<any> {
  const { data } = await put<any>(`/platform/ai-entitlements/${orgId}`, payload);
  return data;
}

export async function getPlatformAiUsage(): Promise<{ logs: AiUsageLogDto[]; summary: { count: number; totalTokens: number; totalKnownCostUsd: number } }> {
  const { data } = await get<any>('/platform/ai-usage');
  return data;
}
