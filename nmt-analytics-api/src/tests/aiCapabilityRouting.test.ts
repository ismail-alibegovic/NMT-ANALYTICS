import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

process.env.AI_SECRETS_ENCRYPTION_KEY = 'test-master-key-for-capability-routing!';

const mockFrom = vi.fn();
const mockInvokeAiCompletion = vi.fn();

vi.mock('../lib/supabase', () => ({
  supabaseAdmin: {
    from: (...args: any[]) => mockFrom(...args),
  },
  handleSupabaseError: vi.fn((res: any, err: any) => res.status(500).json({ error: err?.message || 'db error' })),
}));

vi.mock('../middleware/authenticateToken', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: 'user-cap-1', role: req.headers['x-test-role'] || 'director' };
    next();
  },
}));

vi.mock('../middleware/requireOrgContext', () => ({
  requireOrgContext: (req: any, _res: any, next: any) => {
    req.orgId = 'org-cap-1';
    next();
  },
}));

vi.mock('../middleware/auditLogger', () => ({
  auditLog: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../lib/aiProviders', async () => {
  const actual = await vi.importActual<typeof import('../lib/aiProviders')>('../lib/aiProviders');
  return {
    ...actual,
    invokeAiCompletion: (...args: any[]) => mockInvokeAiCompletion(...args),
  };
});

import aiProvidersRouter from '../routes/aiProviders';
import { resolveProviderForCapability } from '../lib/aiProviderService';
import { resolveOrgDocumentAiCapabilities } from '../lib/aiProviderCapabilities';
import { encryptSecret } from '../lib/secretVault';

function createChain(result: { data?: any; error?: any }) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    neq: vi.fn(() => chain),
    is: vi.fn(() => chain),
    in: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    update: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null })),
    single: vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null })),
    then: (resolve: any) => Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(resolve),
  };
  return chain;
}

function makeProviderRow(overrides: Partial<Record<string, any>> = {}) {
  return {
    id: 'prov-platform-1',
    scope: 'platform',
    org_id: null,
    provider_type: 'openai_compatible',
    protocol: 'openai_chat_completions',
    auth_method: 'bearer',
    display_name: 'HCNSEC Gateway',
    base_url: 'https://api.hcnsec.cn/v1',
    encrypted_api_key: encryptSecret('sk-test-secret-token-12345'),
    custom_headers_encrypted: null,
    default_model: 'Qwen3.8-Flash-Next',
    fallback_model: null,
    request_timeout_ms: 15000,
    max_output_tokens: 2048,
    priority: 1,
    is_default: true,
    is_fallback: false,
    is_active: true,
    ...overrides,
  };
}

describe('Capability-aware AI provider routing & model diagnostics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('never selects a non-vision model or infers vision from model name strings', async () => {
    const provider = makeProviderRow({ default_model: 'Qwen3.8-Flash-Next' });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'ai_providers') {
        const chain = createChain({ data: [] });
        chain.is = vi.fn(() => createChain({ data: [provider] }));
        return chain;
      }
      if (table === 'ai_models') {
        return createChain({
          data: [
            {
              model_id: 'Qwen3.8-Flash-Next',
              category: 'chat',
              is_enabled: true,
              is_default_chat: true,
              is_default_tools: true,
              advertised_capabilities: { chat: true, toolCalling: true, structuredOutput: true, vision: false },
              verified_capabilities: {},
            },
            // Even a misleadingly named model without explicit vision capability must NEVER match vision
            {
              model_id: 'gemini-custom-text-alias',
              category: 'chat',
              is_enabled: true,
              is_default_chat: false,
              is_default_tools: false,
              advertised_capabilities: { chat: true, vision: false },
              verified_capabilities: {},
            },
          ],
        });
      }
      if (table === 'ai_document_settings') {
        return createChain({ data: { allow_external_vision_processing: true } });
      }
      return createChain({ data: null });
    });

    const visionRes = await resolveProviderForCapability('org-cap-1', 'vision');
    expect(visionRes.provider).toBeNull();
    expect(visionRes.capabilitySource).toBe('none');
    expect(visionRes.reason).toBe('NO_CAPABLE_MODEL_CONFIGURED');

    const docCaps = await resolveOrgDocumentAiCapabilities('org-cap-1');
    expect(docCaps.configured).toBe(true);
    expect(docCaps.vision).toBe(false);
    expect(docCaps.visionModelId).toBeNull();
  });

  it('enforces org external vision opt-in even when an explicit vision model exists', async () => {
    const provider = makeProviderRow();
    const models = [
      {
        model_id: 'Qwen3.8-Flash-Next',
        category: 'chat',
        is_enabled: true,
        is_default_chat: true,
        is_default_tools: true,
        advertised_capabilities: { chat: true, toolCalling: true, vision: false },
        verified_capabilities: {},
      },
      {
        model_id: 'qwen-vl-max',
        category: 'vision',
        is_enabled: true,
        is_default_chat: false,
        is_default_tools: false,
        advertised_capabilities: { chat: true, vision: true },
        verified_capabilities: { vision: true },
      },
    ];

    let allowExternal = false;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'ai_providers') {
        let isPlatform = false;
        const chain: any = createChain({ data: [] });
        chain.is = vi.fn(() => {
          isPlatform = true;
          return chain;
        });
        chain.then = (resolve: any) =>
          Promise.resolve({ data: isPlatform ? [provider] : [], error: null }).then(resolve);
        return chain;
      }
      if (table === 'ai_models') {
        return createChain({ data: models });
      }
      if (table === 'ai_document_settings') {
        return createChain({ data: { allow_external_vision_processing: allowExternal } });
      }
      return createChain({ data: null });
    });

    const blocked = await resolveProviderForCapability('org-cap-1', 'vision');
    expect(blocked.provider).toBeNull();
    expect(blocked.reason).toBe('EXTERNAL_VISION_DISABLED');

    allowExternal = true;
    const allowed = await resolveProviderForCapability('org-cap-1', 'vision');
    expect(allowed.provider).not.toBeNull();
    expect(allowed.provider?.model).toBe('qwen-vl-max');
    expect(allowed.capabilitySource).toBe('verified');
  });

  it('excludes models whose verified_capabilities explicitly mark vision false', async () => {
    const provider = makeProviderRow();
    mockFrom.mockImplementation((table: string) => {
      if (table === 'ai_providers') {
        let isPlatform = false;
        const chain: any = createChain({ data: [] });
        chain.is = vi.fn(() => {
          isPlatform = true;
          return chain;
        });
        chain.then = (resolve: any) =>
          Promise.resolve({ data: isPlatform ? [provider] : [], error: null }).then(resolve);
        return chain;
      }
      if (table === 'ai_models') {
        return createChain({
          data: [
            {
              model_id: 'broken-vl-model',
              category: 'vision',
              is_enabled: true,
              advertised_capabilities: { chat: true, vision: true },
              verified_capabilities: { vision: false },
            },
          ],
        });
      }
      if (table === 'ai_document_settings') {
        return createChain({ data: { allow_external_vision_processing: true } });
      }
      return createChain({ data: null });
    });

    const res = await resolveProviderForCapability('org-cap-1', 'vision');
    expect(res.provider).toBeNull();
    expect(res.reason).toBe('NO_CAPABLE_MODEL_CONFIGURED');
  });

  it('POST /api/platform/ai-models/:id/test rejects non-platform admins and persists verified diagnostics on success', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', aiProvidersRouter);

    const updatedPayloads: any[] = [];
    const modelRow = {
      id: 'model-row-1',
      provider_id: 'prov-platform-1',
      model_id: 'Qwen3.8-Flash-Next',
      display_name: 'Qwen3.8-Flash-Next',
      category: 'chat',
      advertised_capabilities: { chat: true, toolCalling: true, structuredOutput: true, vision: false },
      verified_capabilities: {},
      ai_providers: makeProviderRow(),
    };

    mockFrom.mockImplementation((table: string) => {
      if (table === 'platform_admins') {
        return createChain({ data: null });
      }
      return createChain({ data: null });
    });

    const forbidden = await request(app).post('/api/platform/ai-models/model-row-1/test').send({});
    expect(forbidden.status).toBe(403);

    mockFrom.mockImplementation((table: string) => {
      if (table === 'platform_admins') {
        return createChain({ data: { user_id: 'user-cap-1', is_active: true } });
      }
      if (table === 'ai_models') {
        const chain = createChain({ data: modelRow });
        chain.update = vi.fn((payload: any) => {
          updatedPayloads.push(payload);
          return chain;
        });
        return chain;
      }
      return createChain({ data: null });
    });

    mockInvokeAiCompletion.mockResolvedValueOnce({
      text: 'OK',
      model: 'Qwen3.8-Flash-Next',
      routedModel: 'Qwen3.8-Flash-Next',
      usage: { promptTokens: 8, completionTokens: 2, totalTokens: 10 },
    });

    const okRes = await request(app).post('/api/platform/ai-models/model-row-1/test').send({});
    expect(okRes.status).toBe(200);
    expect(okRes.body.ok).toBe(true);
    expect(okRes.body.verifiedCapabilities.chat).toBe(true);
    expect(okRes.body.verifiedCapabilities.vision).toBeUndefined();
    expect(okRes.body.verifiedCapabilities.lastStatus).toBe('ok');
    expect(updatedPayloads.length).toBe(1);
    expect(updatedPayloads[0].verified_capabilities.lastStatus).toBe('ok');

    // Secret token redaction on error
    mockInvokeAiCompletion.mockRejectedValueOnce(new Error('Upstream failed with sk-test-secret-token-12345'));
    const failRes = await request(app).post('/api/platform/ai-models/model-row-1/test').send({});
    expect(failRes.status).toBe(502);
    expect(failRes.body.ok).toBe(false);
    expect(failRes.body.error).not.toContain('sk-test-secret-token-12345');
    expect(failRes.body.verifiedCapabilities.lastStatus).toBe('failed');
  });
});
