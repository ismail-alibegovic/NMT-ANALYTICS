import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  GlobalAiBridgeContext,
  useGlobalAi,
  useOptionalGlobalAi,
  useRegisterAiContext,
  type AiChatMessage,
  type GlobalAiContextValue,
} from './GlobalAiBridge';
import { useLocation } from 'react-router';
import { useApp } from './AppContext';
import { useT } from '../lib/i18n/context';
import { hasAccess } from '../types/roles';
import {
  confirmAiProposal,
  deleteAiConversation,
  getAiConversation,
  listAiConversations,
  rejectAiProposal,
  streamTravlineAssistant,
  type AiActionProposalDto,
  type AiConversationSummary,
  type AiPageContext,
  type AiRichCard,
} from '../api/aiAssistant';
import {
  getOrgAiEntitlement,
  listPlatformAiModels,
  listPlatformAiProviders,
  type AiModelDto,
  type AiProviderDto,
} from '../api/aiProviders';
import { get } from '../api/client';
import type { VerifiedEntityRef } from '../components/ai/AiMarkdown';
import type { OrgPackageOption } from '../components/ai/ProposalCard';
import { resolveAiContextFromLocation } from '../lib/aiContextResolver';

export function GlobalAiProvider({ children }: { children: ReactNode }) {
  const { userContext } = useApp();
  const { t, lang } = useT();
  const location = useLocation();
  const a = t.aiAssistant as Record<string, any>;

  const role = userContext?.role || 'viewer';
  const roleEligible = hasAccess('agent', role);

  const [aiEntitled, setAiEntitled] = useState<boolean | null>(null);
  const [noProvider, setNoProvider] = useState(false);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [registeredOverride, setRegisteredOverride] = useState<Partial<AiPageContext> | null>(null);

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [conversations, setConversations] = useState<AiConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [loadingConversations, setLoadingConversations] = useState(false);

  const [proposals, setProposals] = useState<AiActionProposalDto[]>([]);
  const [editedPayloadById, setEditedPayloadById] = useState<Record<string, Record<string, any>>>({});
  const [suggestedFieldsById, setSuggestedFieldsById] = useState<Record<string, string[]>>({});
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null);
  const [proposalBusy, setProposalBusy] = useState(false);
  const [packages, setPackages] = useState<OrgPackageOption[]>([]);

  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [platformProviders, setPlatformProviders] = useState<AiProviderDto[]>([]);
  const [platformModels, setPlatformModels] = useState<AiModelDto[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('');

  const streamAbortRef = useRef<AbortController | null>(null);
  const loadedPackagesRef = useRef(false);
  const loadedHistoryRef = useRef(false);
  const prevScopeKeyRef = useRef<string | null>(null);

  const canUseAi = Boolean(roleEligible && aiEntitled !== false);

  const scopeKey = `${userContext?.org?.id || ''}:${userContext?.user?.id || ''}`;

  // Clear cross-organization or cross-user AI state whenever active org or user changes
  useEffect(() => {
    if (prevScopeKeyRef.current !== null && prevScopeKeyRef.current !== scopeKey) {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      setIsPanelOpen(false);
      setIsExpanded(false);
      setLoading(false);
      setIsStreaming(false);
      setMessages([]);
      setConversations([]);
      setActiveConversationId(null);
      setProposals([]);
      setEditedPayloadById({});
      setSuggestedFieldsById({});
      setActiveProposalId(null);
      setPackages([]);
      setNoProvider(false);
      setRegisteredOverride(null);
      loadedPackagesRef.current = false;
      loadedHistoryRef.current = false;
    }
    prevScopeKeyRef.current = scopeKey;
  }, [scopeKey]);

  const pageContext = useMemo(
    () => resolveAiContextFromLocation(location.pathname, location.search, registeredOverride),
    [location.pathname, location.search, registeredOverride],
  );

  // Clear component-level registered context when switching routes cleanly
  useEffect(() => {
    setRegisteredOverride(null);
  }, [location.pathname]);

  // Single-flight entitlement & platform-admin lookup per org/user change
  useEffect(() => {
    if (!roleEligible || !userContext?.org?.id) {
      setAiEntitled(false);
      return;
    }
    let active = true;
    getOrgAiEntitlement()
      .then((ent) => {
        if (active) {
          const enabled = Boolean(ent?.entitlement?.is_enabled && !ent?.entitlement?.emergency_disabled);
          setAiEntitled(enabled);
        }
      })
      .catch(() => {
        if (active) setAiEntitled(true);
      });

    listPlatformAiProviders()
      .then((provRes) => {
        if (!active) return;
        const rows = Array.isArray(provRes) ? provRes : [];
        setIsPlatformAdmin(true);
        setPlatformProviders(rows);
        if (rows.length > 0) {
          listPlatformAiModels()
            .then((modRes) => {
              if (active) setPlatformModels(Array.isArray(modRes) ? modRes : []);
            })
            .catch(() => undefined);
        }
      })
      .catch(() => {
        if (active) setIsPlatformAdmin(false);
      });

    return () => {
      active = false;
    };
  }, [roleEligible, userContext?.org?.id, userContext?.user?.id]);

  const refreshConversations = useCallback(async () => {
    if (!canUseAi) return;
    setLoadingConversations(true);
    try {
      const list = await listAiConversations();
      setConversations(list);
    } catch {
      // Non-blocking
    } finally {
      setLoadingConversations(false);
    }
  }, [canUseAi]);

  // Lazy-load conversation history & packages only when panel opens or AI workspace mounts
  const ensureSupportingData = useCallback(() => {
    if (!canUseAi) return;
    if (!loadedHistoryRef.current) {
      loadedHistoryRef.current = true;
      void refreshConversations();
    }
    if (!loadedPackagesRef.current) {
      loadedPackagesRef.current = true;
      get('/packages?limit=50')
        .then((res) => {
          const rows = res?.data?.data || res?.data || [];
          if (Array.isArray(rows)) {
            setPackages(rows.map((r: any) => ({ id: r.id, name: r.name, destination: r.destination })));
          }
        })
        .catch(() => undefined);
    }
  }, [canUseAi, refreshConversations]);

  useEffect(() => {
    if (isPanelOpen || location.pathname.startsWith('/ai-assistant')) {
      ensureSupportingData();
    }
  }, [isPanelOpen, location.pathname, ensureSupportingData]);

  // Keyboard shortcut: Cmd+J / Ctrl+J toggles global panel; Escape closes open panel
  useEffect(() => {
    if (!canUseAi) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setIsPanelOpen((prev) => !prev);
      } else if (e.key === 'Escape' && isPanelOpen) {
        setIsPanelOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [canUseAi, isPanelOpen]);

  const proposalsById = useMemo(() => {
    const map = new Map<string, AiActionProposalDto>();
    for (const p of proposals) map.set(p.id, p);
    return map;
  }, [proposals]);

  const upsertProposal = useCallback((p: AiActionProposalDto, suggestedFields?: string[]) => {
    setProposals((prev) => {
      const idx = prev.findIndex((x) => x.id === p.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = p;
        return copy;
      }
      return [p, ...prev];
    });
    setEditedPayloadById((prev) => ({
      ...prev,
      [p.id]: p.edited_payload || p.proposed_payload || prev[p.id] || {},
    }));
    if (suggestedFields?.length) {
      setSuggestedFieldsById((prev) => ({ ...prev, [p.id]: suggestedFields }));
    }
    if (p.status === 'draft') {
      setActiveProposalId(p.id);
    } else {
      setActiveProposalId((cur) => (cur === p.id ? null : cur));
    }
  }, []);

  const abortStream = useCallback(() => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setLoading(false);
    setIsStreaming(false);
  }, []);

  const sendMessage = useCallback(
    async (rawText: string, opts?: { openPanel?: boolean }) => {
      const text = rawText.trim();
      if (!text || loading || !canUseAi) return;
      if (opts?.openPanel) setIsPanelOpen(true);

      const userMsgId = `u-${Date.now()}`;
      const streamMsgId = `a-${Date.now() + 1}`;
      const historyForApi = messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .slice(-8)
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.text }));

      setMessages((prev) => [...prev, { id: userMsgId, role: 'user', text }]);
      setLoading(true);
      setIsStreaming(true);
      setNoProvider(false);

      const controller = new AbortController();
      streamAbortRef.current = controller;

      const activeProp = activeProposalId ? proposalsById.get(activeProposalId) : undefined;
      let streamStarted = false;
      let streamedText = '';
      let streamMeta: { entityRefs?: Record<string, VerifiedEntityRef>; richCards?: AiRichCard[]; conversationId?: string | null } = {};

      try {
        const res = await streamTravlineAssistant(
          text,
          lang === 'en' ? 'en' : 'bs',
          {
            conversationId: activeConversationId || undefined,
            ...(selectedProviderId ? { providerId: selectedProviderId } : {}),
            ...(selectedModelId ? { modelId: selectedModelId } : {}),
            ...(activeProp && activeProp.status === 'draft'
              ? {
                  activeProposalId: activeProp.id,
                  activeProposalPayload: editedPayloadById[activeProp.id] || activeProp.edited_payload || activeProp.proposed_payload || {},
                }
              : {}),
            history: historyForApi,
            pageContext,
          },
          {
            onMeta: (meta) => {
              streamMeta = meta;
              if (meta.conversationId && !activeConversationId) {
                setActiveConversationId(meta.conversationId);
              }
            },
            onDelta: (delta) => {
              streamedText += delta;
              if (!streamStarted) {
                streamStarted = true;
                setMessages((prev) => [
                  ...prev,
                  {
                    id: streamMsgId,
                    role: 'assistant',
                    text: streamedText,
                    entityRefs: streamMeta.entityRefs,
                    richCards: streamMeta.richCards,
                    streaming: true,
                  },
                ]);
              } else {
                setMessages((prev) => prev.map((m) => (m.id === streamMsgId ? { ...m, text: streamedText } : m)));
              }
            },
          },
          controller.signal,
        );

        if (res.conversationId) {
          setActiveConversationId(res.conversationId);
          void refreshConversations();
        }

        if (res.proposal) {
          upsertProposal(res.proposal, res.suggestedFields);
        }

        const metaText = `${res.provider} / ${res.routedModel || res.model} · ${res.usage?.totalTokens ?? 0} tokens${
          res.latencyMs ? ` · ${res.latencyMs}ms` : ''
        }`;

        const finalMsg: AiChatMessage = {
          id: streamStarted ? streamMsgId : `a-${Date.now() + 2}`,
          role: 'assistant',
          text: res.answer,
          entityRefs: res.entityRefs || streamMeta.entityRefs,
          richCards: res.richCards || streamMeta.richCards,
          proposalId: res.proposal?.id,
          suggestedFields: res.suggestedFields,
          meta: metaText,
          streaming: false,
        };

        setMessages((prev) => {
          if (streamStarted) {
            return prev.map((m) => (m.id === streamMsgId ? finalMsg : m));
          }
          return [...prev, finalMsg];
        });
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          if (streamStarted) {
            setMessages((prev) => prev.map((m) => (m.id === streamMsgId ? { ...m, streaming: false } : m)));
          }
          return;
        }
        const code = err?.code || err?.response?.data?.code;
        if (code === 'NO_ACTIVE_AI_PROVIDER') setNoProvider(true);
        const msg = err?.message || err?.response?.data?.message || (code === 'NO_ACTIVE_AI_PROVIDER' ? a.noProviderError : a.genericError);
        setMessages((prev) => {
          const cleaned = streamStarted ? prev.filter((m) => m.id !== streamMsgId) : prev;
          return [...cleaned, { id: `e-${Date.now()}`, role: 'error', text: msg }];
        });
      } finally {
        streamAbortRef.current = null;
        setLoading(false);
        setIsStreaming(false);
      }
    },
    [
      a.genericError,
      a.noProviderError,
      activeConversationId,
      activeProposalId,
      canUseAi,
      editedPayloadById,
      lang,
      loading,
      messages,
      pageContext,
      proposalsById,
      refreshConversations,
      selectedModelId,
      selectedProviderId,
      upsertProposal,
    ],
  );

  const startNewChat = useCallback(() => {
    abortStream();
    setActiveConversationId(null);
    setMessages([]);
    setActiveProposalId(null);
    setNoProvider(false);
  }, [abortStream]);

  const loadConversation = useCallback(
    async (id: string) => {
      abortStream();
      setLoading(true);
      try {
        const detail = await getAiConversation(id);
        setActiveConversationId(detail.conversation.id);
        for (const p of detail.proposals || []) {
          upsertProposal(p);
        }
        setMessages(
          (detail.messages || []).map((m) => ({
            id: m.id,
            role: m.role,
            text: m.content,
            entityRefs: m.entity_refs,
            richCards: m.structured_cards,
            proposalId: m.proposal_id || undefined,
            meta: m.diagnostics?.model
              ? `${m.diagnostics.provider || 'ai'} / ${m.diagnostics.routedModel || m.diagnostics.model} · ${m.diagnostics.usage?.totalTokens ?? 0} tokens${m.diagnostics.latencyMs ? ` · ${m.diagnostics.latencyMs}ms` : ''}`
              : undefined,
          })),
        );
      } catch {
        // Keep current thread if loading fails
      } finally {
        setLoading(false);
      }
    },
    [abortStream, upsertProposal],
  );

  const removeConversation = useCallback(
    async (id: string) => {
      try {
        await deleteAiConversation(id);
        setConversations((prev) => prev.filter((c) => c.id !== id));
        if (activeConversationId === id) {
          startNewChat();
        }
      } catch {
        // ignore
      }
    },
    [activeConversationId, startNewChat],
  );

  const updateProposalPayload = useCallback((proposalId: string, next: Record<string, any>, isDraft: boolean) => {
    setEditedPayloadById((prev) => ({ ...prev, [proposalId]: next }));
    if (isDraft) setActiveProposalId(proposalId);
  }, []);

  const confirmProposal = useCallback(
    async (proposal: AiActionProposalDto, editedPayload: Record<string, any>) => {
      setProposalBusy(true);
      try {
        const idempotencyKey = `confirm-${proposal.id}-${Date.now()}`;
        const res = await confirmAiProposal(proposal.id, idempotencyKey, editedPayload);
        upsertProposal(res.proposal);
      } finally {
        setProposalBusy(false);
      }
    },
    [upsertProposal],
  );

  const rejectProposal = useCallback(
    async (proposal: AiActionProposalDto) => {
      setProposalBusy(true);
      try {
        const updated = await rejectAiProposal(proposal.id);
        upsertProposal(updated);
      } finally {
        setProposalBusy(false);
      }
    },
    [upsertProposal],
  );

  const selectProvider = useCallback(
    (id: string) => {
      setSelectedProviderId(id);
      const prov = platformProviders.find((p) => p.id === id);
      setSelectedModelId(prov?.defaultModel || '');
    },
    [platformProviders],
  );

  const value: GlobalAiContextValue = {
    canUseAi,
    aiEntitled,
    noProvider,
    isPanelOpen,
    isExpanded,
    openPanel: () => setIsPanelOpen(true),
    closePanel: () => setIsPanelOpen(false),
    togglePanel: () => setIsPanelOpen((v) => !v),
    toggleExpanded: () => setIsExpanded((v) => !v),
    pageContext,
    registerPageContext: setRegisteredOverride,
    messages,
    loading,
    isStreaming,
    sendMessage,
    abortStream,
    startNewChat,
    conversations,
    activeConversationId,
    loadingConversations,
    loadConversation,
    removeConversation,
    refreshConversations,
    proposalsById,
    proposals,
    editedPayloadById,
    suggestedFieldsById,
    activeProposalId,
    proposalBusy,
    updateProposalPayload,
    confirmProposal,
    rejectProposal,
    packages,
    showDiagnostics,
    setShowDiagnostics,
    isPlatformAdmin,
    platformProviders,
    platformModels,
    selectedProviderId,
    selectedModelId,
    selectProvider,
    setSelectedModelId,
  };

  return <GlobalAiBridgeContext.Provider value={value}>{children}</GlobalAiBridgeContext.Provider>;
}

export { useGlobalAi, useOptionalGlobalAi, useRegisterAiContext };
export type { AiChatMessage };
