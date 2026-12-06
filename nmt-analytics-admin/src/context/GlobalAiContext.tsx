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
  approveAiWorkflow,
  cancelAiWorkflow,
  confirmAiProposal,
  createAiWorkflow,
  deleteAiConversation,
  executeAiWorkflow,
  getAiConversation,
  listAiConversations,
  listAiProposals,
  rejectAiProposal,
  retryAiWorkflow,
  streamTravlineAssistant,
  updateAiWorkflow,
  type AiActionProposalDto,
  type AiConversationSummary,
  type AiPageContext,
  type AiRichCard,
  type AiWorkflowDto,
} from '../api/aiAssistant';
import type { StartWorkflowOptions } from './GlobalAiBridge';
import {
  getOrgAiEntitlement,
  listPlatformAiModels,
  listPlatformAiProviders,
  type AiModelDto,
  type AiProviderDto,
} from '../api/aiProviders';
import { uploadAiDocument, type AiDocumentJobDto } from '../api/aiDocuments';
import { get } from '../api/client';
import type { VerifiedEntityRef } from '../components/ai/AiMarkdown';
import type { OrgPackageOption } from '../components/ai/ProposalCard';
import { resolveAiContextFromLocation } from '../lib/aiContextResolver';

const AI_PANEL_WIDTH_KEY = 'travline_ai_panel_width';
const AI_PANEL_MIN_WIDTH = 380;
const AI_PANEL_MAX_WIDTH = 650;
const AI_PANEL_DEFAULT_WIDTH = 440;

function clampPanelWidth(w: number): number {
  if (!Number.isFinite(w)) return AI_PANEL_DEFAULT_WIDTH;
  return Math.max(AI_PANEL_MIN_WIDTH, Math.min(AI_PANEL_MAX_WIDTH, Math.round(w)));
}

function readStoredPanelWidth(): number {
  try {
    const raw = localStorage.getItem(AI_PANEL_WIDTH_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= AI_PANEL_MIN_WIDTH) {
        return clampPanelWidth(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return AI_PANEL_DEFAULT_WIDTH;
}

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
  const [panelWidth, setPanelWidthState] = useState<number>(() => readStoredPanelWidth());
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440,
  );
  const [registeredOverride, setRegisteredOverride] = useState<Partial<AiPageContext> | null>(null);

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [uploadingDocument, setUploadingDocument] = useState(false);
  const [conversations, setConversations] = useState<AiConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [loadingConversations, setLoadingConversations] = useState(false);

  const [proposals, setProposals] = useState<AiActionProposalDto[]>([]);
  const [editedPayloadById, setEditedPayloadById] = useState<Record<string, Record<string, any>>>({});
  const [suggestedFieldsById, setSuggestedFieldsById] = useState<Record<string, string[]>>({});
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null);
  const [proposalBusy, setProposalBusy] = useState(false);
  const [workflows, setWorkflows] = useState<AiWorkflowDto[]>([]);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [documentJobs, setDocumentJobs] = useState<AiDocumentJobDto[]>([]);
  const [activeReviewDocumentId, setActiveReviewDocumentId] = useState<string | null>(null);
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

  const canUseAi = Boolean(roleEligible && aiEntitled === true);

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
      setWorkflows([]);
      setWorkflowBusy(false);
      setDocumentJobs([]);
      setActiveReviewDocumentId(null);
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
      setIsPlatformAdmin(false);
      setPlatformProviders([]);
      setPlatformModels([]);
      return;
    }
    let active = true;
    getOrgAiEntitlement()
      .then((ent) => {
        if (!active) return;
        const enabled = Boolean(
          ent?.entitlement?.is_enabled &&
            !ent?.entitlement?.emergency_disabled &&
            (!ent?.entitlement?.status || ['trial', 'active'].includes(ent.entitlement.status)),
        );
        setAiEntitled(enabled);

        if (ent?.isPlatformAdmin === true) {
          setIsPlatformAdmin(true);
          listPlatformAiProviders()
            .then((provRes) => {
              if (!active) return;
              const rows = Array.isArray(provRes) ? provRes : [];
              setPlatformProviders(rows);
              if (rows.length > 0) {
                listPlatformAiModels()
                  .then((modRes) => {
                    if (active) setPlatformModels(Array.isArray(modRes) ? modRes : []);
                  })
                  .catch(() => undefined);
              }
            })
            .catch(() => undefined);
        } else {
          setIsPlatformAdmin(false);
          setPlatformProviders([]);
          setPlatformModels([]);
        }
      })
      .catch(() => {
        if (!active) return;
        setAiEntitled(false);
        setIsPlatformAdmin(false);
        setPlatformProviders([]);
        setPlatformModels([]);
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

  const workflowsById = useMemo(() => {
    const map = new Map<string, AiWorkflowDto>();
    for (const w of workflows) map.set(w.id, w);
    return map;
  }, [workflows]);

  const documentJobsById = useMemo(() => {
    const map = new Map<string, AiDocumentJobDto>();
    for (const doc of documentJobs) map.set(doc.id, doc);
    return map;
  }, [documentJobs]);

  const syncDocumentJob = useCallback((doc: AiDocumentJobDto) => {
    setDocumentJobs((prev) => {
      const idx = prev.findIndex((x) => x.id === doc.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = doc;
        return copy;
      }
      return [doc, ...prev];
    });
  }, []);

  const removeDocumentJobState = useCallback((jobId: string) => {
    setDocumentJobs((prev) => prev.filter((x) => x.id !== jobId));
    setActiveReviewDocumentId((cur) => (cur === jobId ? null : cur));
  }, []);

  const upsertWorkflow = useCallback((wf: AiWorkflowDto) => {
    setWorkflows((prev) => {
      const idx = prev.findIndex((x) => x.id === wf.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = wf;
        return copy;
      }
      return [wf, ...prev];
    });
  }, []);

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
        if (res.workflow) {
          upsertWorkflow(res.workflow);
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
          workflowId: res.workflow?.id,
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
      upsertWorkflow,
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
        for (const w of detail.workflows || []) {
          upsertWorkflow(w);
        }
        for (const dj of detail.documentJobs || []) {
          syncDocumentJob({
            id: dj.id,
            orgId: dj.org_id,
            createdBy: dj.created_by,
            documentId: dj.document_id ?? null,
            conversationId: dj.conversation_id ?? null,
            workflowId: dj.workflow_id ?? null,
            fileName: dj.file_name,
            mimeType: dj.mime_type,
            fileSize: Number(dj.file_size || 0),
            sha256Hash: dj.sha256_hash,
            documentType: dj.document_type,
            status: dj.status,
            processingMode: dj.processing_mode,
            providerDisclosureAcknowledged: Boolean(dj.provider_disclosure_acknowledged),
            targetEntityType: dj.target_entity_type ?? null,
            targetEntityId: dj.target_entity_id ?? null,
            extractedData: dj.extracted_data || {},
            editedData: dj.edited_data || dj.extracted_data || {},
            validationIssues: Array.isArray(dj.validation_issues) ? dj.validation_issues : [],
            warnings: Array.isArray(dj.warnings) ? dj.warnings : [],
            sourceReferences: Array.isArray(dj.source_references) ? dj.source_references : [],
            extractionVersion: Number(dj.extraction_version || 1),
            approvalHash: dj.approval_hash ?? null,
            approvedBy: dj.approved_by ?? null,
            approvedAt: dj.approved_at ?? null,
            version: Number(dj.version || 1),
            importIdempotencyKey: dj.import_idempotency_key ?? null,
            importResult: dj.import_result ?? null,
            importedBy: dj.imported_by ?? null,
            importedAt: dj.imported_at ?? null,
            errorMessage: dj.error_message ?? null,
            retentionExpiresAt: dj.retention_expires_at ?? null,
            previewUrl: null,
            previewExpiresInSeconds: null,
            createdAt: dj.created_at,
            updatedAt: dj.updated_at,
          });
        }
        setMessages(
          (detail.messages || []).map((m) => ({
            id: m.id,
            role: m.role,
            text: m.content,
            entityRefs: m.entity_refs,
            richCards: m.structured_cards,
            proposalId: m.proposal_id || undefined,
            workflowId: m.workflow_id || undefined,
            documentJobId: m.document_job_id || undefined,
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
    [abortStream, syncDocumentJob, upsertProposal, upsertWorkflow],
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

  const confirmingProposalIdsRef = useRef<Set<string>>(new Set());

  const confirmProposal = useCallback(
    async (proposal: AiActionProposalDto, editedPayload: Record<string, any>) => {
      if (confirmingProposalIdsRef.current.has(proposal.id)) return;
      confirmingProposalIdsRef.current.add(proposal.id);
      setProposalBusy(true);
      try {
        const idempotencyKey = `confirm-${proposal.id}`;
        const res = await confirmAiProposal(proposal.id, idempotencyKey, editedPayload);
        if (res?.proposal) {
          upsertProposal(res.proposal);
        }
      } catch (err: any) {
        if (err?.code === 'PROPOSAL_EXECUTION_IN_PROGRESS') {
          const freshList = await listAiProposals().catch(() => null);
          const fresh = freshList?.find((p) => p.id === proposal.id);
          if (fresh) upsertProposal(fresh);
          return;
        }
        throw err;
      } finally {
        confirmingProposalIdsRef.current.delete(proposal.id);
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

  const startWorkflow = useCallback(
    async (opts: StartWorkflowOptions): Promise<AiWorkflowDto | null> => {
      if (!canUseAi) return null;
      if (opts.openPanel !== false) setIsPanelOpen(true);
      setWorkflowBusy(true);
      try {
        const res = await createAiWorkflow({
          templateKey: opts.templateKey,
          inputs: opts.inputs,
          conversationId: activeConversationId,
          entityType: opts.entityType,
          entityId: opts.entityId,
          signalKey: opts.signalKey,
          locale: lang === 'en' ? 'en' : 'bs',
        });
        upsertWorkflow(res.workflow);
        setMessages((prev) => [
          ...prev,
          {
            id: `wf-${res.workflow.id}-${Date.now()}`,
            role: 'assistant',
            text: res.workflow.title,
            workflowId: res.workflow.id,
          },
        ]);
        return res.workflow;
      } catch (err: any) {
        const msg = err?.message || err?.response?.data?.message || a.genericError;
        setMessages((prev) => [...prev, { id: `wferr-${Date.now()}`, role: 'error', text: msg }]);
        return null;
      } finally {
        setWorkflowBusy(false);
      }
    },
    [a.genericError, activeConversationId, canUseAi, lang, upsertWorkflow],
  );

  const openExistingWorkflow = useCallback(
    (wf: AiWorkflowDto) => {
      if (!canUseAi) return;
      upsertWorkflow(wf);
      setIsPanelOpen(true);
      setMessages((prev) => {
        if (prev.some((m) => m.workflowId === wf.id)) return prev;
        return [
          ...prev,
          {
            id: `wf-resume-${wf.id}-${Date.now()}`,
            role: 'assistant',
            text: wf.title,
            workflowId: wf.id,
          },
        ];
      });
    },
    [canUseAi, upsertWorkflow],
  );

  const updateWorkflow = useCallback(
    async (workflowId: string, inputs: Record<string, any>, expectedVersion?: number): Promise<AiWorkflowDto | null> => {
      setWorkflowBusy(true);
      try {
        const updated = await updateAiWorkflow(workflowId, {
          inputs,
          expectedVersion,
          locale: lang === 'en' ? 'en' : 'bs',
        });
        upsertWorkflow(updated);
        return updated;
      } finally {
        setWorkflowBusy(false);
      }
    },
    [lang, upsertWorkflow],
  );

  const approveWorkflowAction = useCallback(
    async (workflow: AiWorkflowDto, note?: string): Promise<AiWorkflowDto | null> => {
      setWorkflowBusy(true);
      try {
        const updated = await approveAiWorkflow(workflow.id, {
          proposalVersion: workflow.proposal_version,
          approvalHash: workflow.approval_hash,
          note,
          locale: lang === 'en' ? 'en' : 'bs',
        });
        upsertWorkflow(updated);
        return updated;
      } finally {
        setWorkflowBusy(false);
      }
    },
    [lang, upsertWorkflow],
  );

  const executeWorkflowAction = useCallback(
    async (workflowId: string): Promise<AiWorkflowDto | null> => {
      setWorkflowBusy(true);
      try {
        const updated = await executeAiWorkflow(workflowId, lang === 'en' ? 'en' : 'bs');
        upsertWorkflow(updated);
        return updated;
      } finally {
        setWorkflowBusy(false);
      }
    },
    [lang, upsertWorkflow],
  );

  const retryWorkflowAction = useCallback(
    async (workflowId: string): Promise<AiWorkflowDto | null> => {
      setWorkflowBusy(true);
      try {
        const updated = await retryAiWorkflow(workflowId, lang === 'en' ? 'en' : 'bs');
        upsertWorkflow(updated);
        return updated;
      } finally {
        setWorkflowBusy(false);
      }
    },
    [lang, upsertWorkflow],
  );

  const cancelWorkflowAction = useCallback(
    async (workflowId: string, note?: string): Promise<AiWorkflowDto | null> => {
      setWorkflowBusy(true);
      try {
        const updated = await cancelAiWorkflow(workflowId, {
          note,
          locale: lang === 'en' ? 'en' : 'bs',
        });
        upsertWorkflow(updated);
        return updated;
      } finally {
        setWorkflowBusy(false);
      }
    },
    [lang, upsertWorkflow],
  );

  const openDocumentReview = useCallback(
    (jobId: string, doc?: AiDocumentJobDto) => {
      if (doc) syncDocumentJob(doc);
      setActiveReviewDocumentId(jobId);
    },
    [syncDocumentJob],
  );

  const closeDocumentReview = useCallback(() => {
    setActiveReviewDocumentId(null);
  }, []);

  const uploadDocumentInChat = useCallback(
    async (
      file: File,
      opts?: { documentTypeHint?: string; targetEntityType?: string | null; targetEntityId?: string | null; openPanel?: boolean },
    ): Promise<AiDocumentJobDto | null> => {
      if (!canUseAi) return null;
      if (opts?.openPanel) setIsPanelOpen(true);
      setMessages((prev) => [
        ...prev,
        { id: `doc-u-${Date.now()}`, role: 'user', text: file.name },
      ]);
      setLoading(true);
      setUploadingDocument(true);
      try {
        const res = await uploadAiDocument({
          file,
          documentTypeHint: opts?.documentTypeHint,
          targetEntityType: opts?.targetEntityType ?? pageContext.entityType ?? null,
          targetEntityId: opts?.targetEntityId ?? pageContext.entityId ?? null,
          conversationId: activeConversationId,
        });
        syncDocumentJob(res.job);
        setMessages((prev) => [
          ...prev,
          {
            id: `doc-a-${res.job.id}-${Date.now()}`,
            role: 'assistant',
            text: `${res.job.fileName} (${res.job.documentType})`,
            documentJobId: res.job.id,
          },
        ]);
        return res.job;
      } catch (err: any) {
        const msg = err?.response?.data?.message || err?.response?.data?.error?.message || err?.message || a.genericError;
        setMessages((prev) => [...prev, { id: `doc-err-${Date.now()}`, role: 'error', text: msg }]);
        return null;
      } finally {
        setUploadingDocument(false);
        setLoading(false);
      }
    },
    [a.genericError, activeConversationId, canUseAi, pageContext.entityId, pageContext.entityType, syncDocumentJob],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const setPanelWidth = useCallback((width: number) => {
    const next = clampPanelWidth(width);
    setPanelWidthState(next);
    try {
      localStorage.setItem(AI_PANEL_WIDTH_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  const canDock = !isExpanded && viewportWidth >= 1024;
  const maxSafeDockWidth = Math.max(AI_PANEL_MIN_WIDTH, Math.min(AI_PANEL_MAX_WIDTH, viewportWidth - 76 - 480));
  const dockedWidth = canDock ? Math.min(panelWidth, maxSafeDockWidth) : panelWidth;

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
    panelWidth,
    dockedWidth,
    canDock,
    viewportWidth,
    openPanel: () => setIsPanelOpen(true),
    closePanel: () => setIsPanelOpen(false),
    togglePanel: () => setIsPanelOpen((v) => !v),
    toggleExpanded: () => setIsExpanded((v) => !v),
    setPanelWidth,
    pageContext,
    registerPageContext: setRegisteredOverride,
    messages,
    loading,
    isStreaming,
    uploadingDocument,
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
    workflowsById,
    workflowBusy,
    startWorkflow,
    openExistingWorkflow,
    updateWorkflow,
    approveWorkflow: approveWorkflowAction,
    executeWorkflow: executeWorkflowAction,
    retryWorkflow: retryWorkflowAction,
    cancelWorkflow: cancelWorkflowAction,
    documentJobsById,
    activeReviewDocumentId,
    openDocumentReview,
    closeDocumentReview,
    uploadDocumentInChat,
    syncDocumentJob,
    removeDocumentJobState,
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
