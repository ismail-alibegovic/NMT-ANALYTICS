import { del, get, patch, post } from './client';
import { getApiAuthToken, getApiBaseUrl, joinUrl } from '../lib/apiClient';
import type { VerifiedEntityRef } from '../components/ai/AiMarkdown';

export type AiActionType =
  | 'create_inquiry'
  | 'create_quotation_draft'
  | 'create_customer_draft'
  | 'create_package_draft'
  | 'create_departure_draft';

export interface AiPageContext {
  module: string;
  route?: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  selectedEntityIds?: string[];
  filters?: Record<string, unknown>;
}

export type AiRichCard =
  | {
      type: 'entity_summary';
      entityType: string;
      title: string;
      subtitle?: string;
      route: string;
      metrics: Array<{ label: string; value: string }>;
      missingFields?: string[];
    }
  | {
      type: 'departure_capacity';
      title: string;
      items: Array<{
        id: string;
        packageName: string;
        destination?: string;
        departAt: string;
        capacity: number;
        booked: number;
        availableSeats: number;
        route: string;
      }>;
    }
  | {
      type: 'balance_table';
      title: string;
      items: Array<{
        id: string;
        customerName: string;
        packageName?: string | null;
        balanceDue: number;
        currency: string;
        route: string;
      }>;
      totalByCurrency: Record<string, number>;
    }
  | {
      type: 'financial_summary';
      title: string;
      receivedByCurrency: Record<string, number>;
      refundsByCurrency: Record<string, number>;
      unpaidObligationsByCurrency: Record<string, number>;
    }
  | {
      type: 'operational_warning';
      title: string;
      items: Array<{
        label: string;
        count: number;
        route: string;
        severity: 'high' | 'medium' | 'info';
      }>;
    }
  | {
      type: 'passenger_list';
      title: string;
      route: string;
      totalCount: number;
      items: Array<{
        id: string;
        fullName: string;
        seatNumber: string | null;
        roomAssigned: boolean;
      }>;
    };

export interface AiActionProposalDto {
  id: string;
  action_type: AiActionType;
  status: 'draft' | 'executed' | 'rejected';
  prompt: string;
  proposed_payload: Record<string, any>;
  edited_payload?: Record<string, any> | null;
  missing_fields?: string[] | null;
  missingFields?: string[];
  fieldErrors?: Record<string, string>;
  suggestedFields?: string[];
  expires_at?: string | null;
  execution_result?: { entityType: string; entityId: string; route: string } | null;
  created_at: string;
}

export interface AiAssistantResponse {
  mode?: 'answer' | 'proposal' | 'proposal_updated' | 'unsupported';
  conversationId?: string | null;
  resolvedContext?: AiPageContext;
  answer: string;
  entityRefs?: Record<string, VerifiedEntityRef>;
  richCards?: AiRichCard[];
  proposal?: AiActionProposalDto;
  missingFields?: string[];
  fieldErrors?: Record<string, string>;
  suggestedFields?: string[];
  provider: string;
  model: string;
  routedModel?: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  latencyMs?: number;
  tokensPerSec?: number | null;
  groundedAt: string;
  roleScope: 'operational' | 'full_financial';
  toolsUsed?: string[];
}

export interface AiConversationSummary {
  id: string;
  title: string;
  module?: string | null;
  route?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  created_at: string;
  updated_at: string;
  expires_at?: string;
}

export interface AiConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  structured_cards?: AiRichCard[];
  entity_refs?: Record<string, VerifiedEntityRef>;
  proposal_id?: string | null;
  diagnostics?: Record<string, any> | null;
  created_at: string;
}

export interface AiConversationDetail {
  conversation: AiConversationSummary;
  messages: AiConversationMessage[];
  proposals: AiActionProposalDto[];
}

export type ExecutiveSignalCategory =
  | 'requires_attention'
  | 'financial_overview'
  | 'operational_readiness'
  | 'upcoming_deadlines'
  | 'commercial_opportunities';

export interface ExecutiveSignalItem {
  key:
    | 'low_occupancy_departures'
    | 'open_balance_reservations'
    | 'stale_inquiries'
    | 'missing_seat_assignments'
    | 'missing_room_assignments';
  category?: ExecutiveSignalCategory;
  severity: 'high' | 'medium' | 'info';
  count: number;
  route: string;
  items: any[];
}

export interface AskAssistantOptions {
  conversationId?: string;
  providerId?: string;
  modelId?: string;
  activeProposalId?: string;
  activeProposalPayload?: Record<string, any>;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  pageContext?: AiPageContext;
}

const AI_CHAT_TIMEOUT = { timeout: 60000 };

function buildAssistantRequestBody(question: string, locale: 'bs' | 'en', options?: AskAssistantOptions) {
  return {
    question,
    locale,
    ...(options?.conversationId ? { conversationId: options.conversationId } : {}),
    ...(options?.providerId ? { providerId: options.providerId } : {}),
    ...(options?.modelId ? { modelId: options.modelId } : {}),
    ...(options?.activeProposalId ? { activeProposalId: options.activeProposalId } : {}),
    ...(options?.activeProposalPayload ? { activeProposalPayload: options.activeProposalPayload } : {}),
    ...(options?.history?.length ? { history: options.history } : {}),
    ...(options?.pageContext ? { pageContext: options.pageContext } : {}),
  };
}

export async function askTravlineAssistant(
  question: string,
  locale: 'bs' | 'en',
  options?: AskAssistantOptions,
): Promise<AiAssistantResponse> {
  const { data } = await post<AiAssistantResponse>(
    '/ai/assistant',
    buildAssistantRequestBody(question, locale, options),
    AI_CHAT_TIMEOUT,
  );
  return data;
}

export async function streamTravlineAssistant(
  question: string,
  locale: 'bs' | 'en',
  options: AskAssistantOptions | undefined,
  handlers: {
    onMeta?: (meta: {
      conversationId?: string | null;
      resolvedContext?: AiPageContext;
      entityRefs?: Record<string, VerifiedEntityRef>;
      richCards?: AiRichCard[];
    }) => void;
    onDelta?: (delta: string) => void;
  },
  signal?: AbortSignal,
): Promise<AiAssistantResponse> {
  const url = joinUrl(getApiBaseUrl(), '/ai/assistant/stream');
  const token = getApiAuthToken();
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(buildAssistantRequestBody(question, locale, options)),
      signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError' || signal?.aborted) throw err;
    return askTravlineAssistant(question, locale, options);
  }

  if (!resp.ok || !resp.body || !resp.headers.get('content-type')?.includes('text/event-stream')) {
    if (!resp.ok) {
      let parsed: any = null;
      try {
        parsed = await resp.json();
      } catch {
        parsed = null;
      }
      const err: any = new Error(parsed?.message || `HTTP ${resp.status}`);
      err.code = parsed?.code;
      err.status = resp.status;
      throw err;
    }
    return askTravlineAssistant(question, locale, options);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResponse: AiAssistantResponse | null = null;
  let streamError: { code?: string; message?: string } | null = null;

  const processBlock = (rawBlock: string) => {
    const lines = rawBlock.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    let payload: any;
    try {
      payload = JSON.parse(dataLines.join('\n'));
    } catch {
      return;
    }
    if (eventName === 'meta') handlers.onMeta?.(payload);
    else if (eventName === 'delta' && typeof payload?.text === 'string') handlers.onDelta?.(payload.text);
    else if (eventName === 'done') finalResponse = payload as AiAssistantResponse;
    else if (eventName === 'error') streamError = payload;
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      processBlock(chunk);
    }
  }
  if (buffer.trim()) processBlock(buffer);

  if (streamError) {
    const e: any = new Error((streamError as any).message || 'AI stream failed');
    e.code = (streamError as any).code;
    throw e;
  }
  if (!finalResponse) {
    return askTravlineAssistant(question, locale, options);
  }
  return finalResponse;
}

export async function listAiConversations(): Promise<AiConversationSummary[]> {
  const { data } = await get<{ conversations: AiConversationSummary[] }>('/ai/conversations');
  return data.conversations || [];
}

export async function getAiConversation(id: string): Promise<AiConversationDetail> {
  const { data } = await get<AiConversationDetail>(`/ai/conversations/${id}`);
  return data;
}

export async function deleteAiConversation(id: string): Promise<void> {
  await del(`/ai/conversations/${id}`);
}

export async function getExecutiveSignals(): Promise<{ generatedAt: string; signals: ExecutiveSignalItem[] }> {
  const { data } = await get<{ generatedAt: string; signals: ExecutiveSignalItem[] }>('/ai/signals');
  return data;
}

export async function listAiProposals(): Promise<AiActionProposalDto[]> {
  const { data } = await get<{ proposals: AiActionProposalDto[] }>('/ai/proposals');
  return data.proposals || [];
}

export async function createAiProposal(
  actionType: AiActionType,
  prompt: string,
  locale: 'bs' | 'en',
  options?: { providerId?: string; modelId?: string },
): Promise<AiActionProposalDto> {
  const { data } = await post<AiActionProposalDto>(
    '/ai/proposals',
    {
      actionType,
      prompt,
      locale,
      ...(options?.providerId ? { providerId: options.providerId } : {}),
      ...(options?.modelId ? { modelId: options.modelId } : {}),
    },
    AI_CHAT_TIMEOUT,
  );
  return data;
}

export async function patchAiProposal(
  id: string,
  payload: {
    editedPayload?: Record<string, any>;
    instruction?: string;
    currentPayload?: Record<string, any>;
    locale?: 'bs' | 'en';
    providerId?: string;
    modelId?: string;
  },
): Promise<AiActionProposalDto> {
  const { data } = await patch<AiActionProposalDto>(`/ai/proposals/${id}`, payload, AI_CHAT_TIMEOUT);
  return data;
}

export async function confirmAiProposal(
  id: string,
  idempotencyKey: string,
  editedPayload?: Record<string, any>,
): Promise<{ executed: boolean; idempotentReplay: boolean; proposal: AiActionProposalDto; result: any }> {
  const { data } = await post<{ executed: boolean; idempotentReplay: boolean; proposal: AiActionProposalDto; result: any }>(
    `/ai/proposals/${id}/confirm`,
    { idempotencyKey, editedPayload },
    AI_CHAT_TIMEOUT,
  );
  return data;
}

export async function rejectAiProposal(id: string): Promise<AiActionProposalDto> {
  const { data } = await post<AiActionProposalDto>(`/ai/proposals/${id}/reject`, {});
  return data;
}
