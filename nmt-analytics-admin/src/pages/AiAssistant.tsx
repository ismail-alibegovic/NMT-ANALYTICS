import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import PageMeta from '../components/common/PageMeta';
import Badge from '../components/ui/badge/Badge';
import Button from '../components/ui/button/Button';
import Input from '../components/form/input/InputField';
import AiMarkdown, { type VerifiedEntityRef } from '../components/ai/AiMarkdown';
import ProposalCard, { type OrgPackageOption } from '../components/ai/ProposalCard';
import { useT } from '../lib/i18n/context';
import { get } from '../api/client';
import {
  askTravlineAssistant,
  listAiProposals,
  createAiProposal,
  confirmAiProposal,
  rejectAiProposal,
  type AiActionProposalDto,
  type AiActionType,
  type AiAssistantResponse,
} from '../api/aiAssistant';
import {
  getOrgAiEntitlement,
  listPlatformAiProviders,
  listPlatformAiModels,
  type AiProviderDto,
  type AiModelDto,
} from '../api/aiProviders';

interface MessageItem {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  entityRefs?: Record<string, VerifiedEntityRef>;
  proposalId?: string;
  suggestedFields?: string[];
  meta?: string;
}

function getErrCode(err: any): string | undefined {
  return err?.code || err?.response?.data?.code;
}

function getErrMsg(err: any, fallback: string): string {
  return err?.message || err?.response?.data?.message || fallback;
}

export default function AiAssistant() {
  const { t, lang } = useT();
  const a = t.aiAssistant as Record<string, any>;

  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [noProvider, setNoProvider] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  // Platform admin runtime switcher (hidden for ordinary agency users)
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [platformProviders, setPlatformProviders] = useState<AiProviderDto[]>([]);
  const [platformModels, setPlatformModels] = useState<AiModelDto[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('');

  // Proposals state (shared between inline conversation cards and Pending Drafts list)
  const [actionType, setActionType] = useState<AiActionType>('create_package_draft');
  const [proposalPrompt, setProposalPrompt] = useState('');
  const [proposalBusy, setProposalBusy] = useState(false);
  const [proposals, setProposals] = useState<AiActionProposalDto[]>([]);
  const [editedPayloadById, setEditedPayloadById] = useState<Record<string, Record<string, any>>>({});
  const [suggestedFieldsById, setSuggestedFieldsById] = useState<Record<string, string[]>>({});
  const [proposalError, setProposalError] = useState<string | null>(null);
  const [aiEntitled, setAiEntitled] = useState<boolean | null>(null);
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null);
  const [packages, setPackages] = useState<OrgPackageOption[]>([]);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, loading]);

  const syncProposalsIntoState = (list: AiActionProposalDto[]) => {
    setProposals(list);
    setEditedPayloadById((prev) => {
      const next = { ...prev };
      for (const p of list) {
        if (!next[p.id] || p.status !== 'draft') {
          next[p.id] = p.edited_payload || p.proposed_payload || {};
        }
      }
      return next;
    });
  };

  const upsertProposal = (p: AiActionProposalDto, suggestedFields?: string[]) => {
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
      [p.id]: p.edited_payload || p.proposed_payload || {},
    }));
    if (suggestedFields?.length) {
      setSuggestedFieldsById((prev) => ({ ...prev, [p.id]: suggestedFields }));
    }
  };

  const loadProposals = async () => {
    try {
      const list = await listAiProposals();
      syncProposalsIntoState(list);
    } catch {
      // Non-blocking initial load
    }
  };

  useEffect(() => {
    getOrgAiEntitlement()
      .then((res) => {
        const enabled = Boolean(res?.entitlement?.is_enabled && !res?.entitlement?.emergency_disabled);
        setAiEntitled(enabled);
        if (enabled) void loadProposals();
      })
      .catch(() => setAiEntitled(false));

    get<{ data?: any[] }>('/packages?limit=50')
      .then((res) => {
        const list = Array.isArray(res?.data?.data) ? res.data.data : [];
        setPackages(list.map((p: any) => ({ id: p.id, name: p.name, destination: p.destination })));
      })
      .catch(() => {
        // Optional dropdown data
      });

    get<{ user?: { isPlatformAdmin?: boolean } }>('/admin/me')
      .then(async (meRes) => {
        if (meRes.data?.user?.isPlatformAdmin) {
          setIsPlatformAdmin(true);
          const [pList, mList] = await Promise.all([
            listPlatformAiProviders().catch(() => []),
            listPlatformAiModels().catch(() => []),
          ]);
          setPlatformProviders(pList);
          setPlatformModels(mList);
        }
      })
      .catch(() => {
        // Ordinary org user
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const availableModelsForSelectedProvider = useMemo(() => {
    if (!selectedProviderId) return [];
    return platformModels.filter(
      (m) => m.provider_id === selectedProviderId && m.is_enabled && m.category !== 'embedding' && m.category !== 'audio_asr' && m.category !== 'audio_tts',
    );
  }, [platformModels, selectedProviderId]);

  const handleProviderSelect = (nextId: string) => {
    setSelectedProviderId(nextId);
    const chosen = platformProviders.find((p) => p.id === nextId);
    setSelectedModelId(chosen ? chosen.defaultModel : '');
  };

  const proposalsById = useMemo(() => {
    const map = new Map<string, AiActionProposalDto>();
    for (const p of proposals) map.set(p.id, p);
    return map;
  }, [proposals]);

  const inlineProposalIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of messages) {
      if (m.proposalId) ids.add(m.proposalId);
    }
    return ids;
  }, [messages]);

  const handleGenerateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposalPrompt.trim() || proposalBusy) return;
    setProposalBusy(true);
    setProposalError(null);
    try {
      const created = await createAiProposal(
        actionType,
        proposalPrompt.trim(),
        lang === 'en' ? 'en' : 'bs',
        selectedProviderId ? { providerId: selectedProviderId, modelId: selectedModelId || undefined } : undefined,
      );
      setProposalPrompt('');
      upsertProposal(created, created.suggestedFields);
      setActiveProposalId(created.id);
    } catch (err: any) {
      setProposalError(getErrMsg(err, a.genericError));
    } finally {
      setProposalBusy(false);
    }
  };

  const handleConfirmProposal = async (p: AiActionProposalDto, payloadToConfirm: Record<string, any>) => {
    setProposalError(null);
    setProposalBusy(true);
    try {
      const res = await confirmAiProposal(p.id, `confirm-${p.id}`, payloadToConfirm);
      if (res?.proposal) {
        upsertProposal(res.proposal);
      } else {
        await loadProposals();
      }
      if (activeProposalId === p.id) {
        setActiveProposalId(null);
      }
    } catch (err: any) {
      setProposalError(getErrMsg(err, a.genericError));
    } finally {
      setProposalBusy(false);
    }
  };

  const handleRejectProposal = async (p: AiActionProposalDto) => {
    setProposalBusy(true);
    setProposalError(null);
    try {
      const rejected = await rejectAiProposal(p.id);
      upsertProposal(rejected);
      if (activeProposalId === p.id) {
        setActiveProposalId(null);
      }
    } catch (err: any) {
      setProposalError(getErrMsg(err, a.genericError));
    } finally {
      setProposalBusy(false);
    }
  };

  const submitQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed || loading) return;

    const historyPayload = messages
      .filter((m): m is MessageItem & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.text }));

    const currentActiveProposal = activeProposalId ? proposalsById.get(activeProposalId) : undefined;
    const validActiveProposalId = currentActiveProposal?.status === 'draft' ? currentActiveProposal.id : undefined;

    setNoProvider(false);
    setProposalError(null);
    setQuestion('');
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: trimmed }]);
    setLoading(true);

    try {
      const res: AiAssistantResponse = await askTravlineAssistant(
        trimmed,
        lang === 'en' ? 'en' : 'bs',
        {
          ...(selectedProviderId ? { providerId: selectedProviderId, modelId: selectedModelId || undefined } : {}),
          ...(validActiveProposalId ? {
            activeProposalId: validActiveProposalId,
            activeProposalPayload: editedPayloadById[validActiveProposalId] || currentActiveProposal?.proposed_payload,
          } : {}),
          ...(historyPayload.length ? { history: historyPayload } : {}),
          pageContext: { route: '/ai-assistant' },
        },
      );

      let attachedProposalId: string | undefined;
      if (res.proposal) {
        upsertProposal(res.proposal, res.suggestedFields);
        if (res.proposal.status === 'draft') {
          setActiveProposalId(res.proposal.id);
        }
        // Only attach a new inline card in the message when creating a new draft; updates modify the existing inline card in place
        if (res.mode === 'proposal' || !inlineProposalIds.has(res.proposal.id)) {
          attachedProposalId = res.proposal.id;
        }
      }

      const shownModel = res.routedModel && res.routedModel !== res.model ? `${res.model} -> ${res.routedModel}` : res.model;
      const timing = res.latencyMs ? ` · ${res.latencyMs}ms` : '';
      const meta = res.usage?.totalTokens || res.provider !== 'policy_guard'
        ? `${res.provider} · ${shownModel} · ${res.usage?.totalTokens ?? 0} tokens${timing}`
        : undefined;

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.answer,
          entityRefs: res.entityRefs,
          proposalId: attachedProposalId,
          suggestedFields: res.suggestedFields,
          meta,
        },
      ]);
    } catch (err: any) {
      const code = getErrCode(err);
      if (code === 'NO_ACTIVE_AI_PROVIDER') {
        setNoProvider(true);
        setMessages((prev) => [...prev, { id: `e-${Date.now()}`, role: 'error', text: a.noProviderError }]);
      } else {
        setMessages((prev) => [...prev, { id: `e-${Date.now()}`, role: 'error', text: getErrMsg(err, a.genericError) }]);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  // Proposals not already rendered inline in the current chat thread (e.g. previous sessions / direct form)
  const standaloneProposals = useMemo(
    () => proposals.filter((p) => !inlineProposalIds.has(p.id)).slice(0, 6),
    [proposals, inlineProposalIds],
  );

  return (
    <div className="space-y-6">
      <PageMeta title={`${a.pageTitle} | Travline`} description={a.pageDescription} />

      {aiEntitled === false && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {a.noProviderError}
        </div>
      )}

      <header className="border-b border-gray-200 pb-4 dark:border-gray-800">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{a.pageTitle}</h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{a.pageDescription}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {messages.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => { setMessages([]); setActiveProposalId(null); }}>
                {a.newChat}
              </Button>
            )}
            <button
              type="button"
              onClick={() => setShowDiagnostics((v) => !v)}
              aria-pressed={showDiagnostics}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showDiagnostics
                  ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
                  : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              {a.diagnosticsToggle}
            </button>
            <Badge color="info">{a.readOnlyBadge}</Badge>
          </div>
        </div>

        {isPlatformAdmin && platformProviders.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs dark:border-gray-800 dark:bg-gray-900">
            <span className="font-semibold text-gray-600 dark:text-gray-300">{a.providerRoutingLabel}:</span>
            <select
              value={selectedProviderId}
              onChange={(e) => handleProviderSelect(e.target.value)}
              aria-label="Select AI provider"
              className="rounded border border-gray-300 bg-white px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            >
              <option value="">{a.defaultRoutingOption}</option>
              {platformProviders.filter((p) => p.isActive).map((p) => (
                <option key={p.id} value={p.id}>{p.displayName} ({p.defaultModel})</option>
              ))}
            </select>
            {selectedProviderId && (
              <select
                value={selectedModelId}
                onChange={(e) => setSelectedModelId(e.target.value)}
                aria-label="Select AI model"
                className="rounded border border-gray-300 bg-white px-2 py-1 font-mono text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              >
                {platformProviders.find((p) => p.id === selectedProviderId)?.defaultModel && (
                  <option value={platformProviders.find((p) => p.id === selectedProviderId)!.defaultModel}>
                    {platformProviders.find((p) => p.id === selectedProviderId)!.defaultModel} (default)
                  </option>
                )}
                {availableModelsForSelectedProvider.map((m) => (
                  <option key={m.id} value={m.model_id}>{m.model_id}</option>
                ))}
              </select>
            )}
          </div>
        )}
      </header>

      <div className="rounded-xl border border-gray-200 bg-white p-5 space-y-4 dark:border-gray-800 dark:bg-gray-900">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
            {a.quickPromptsLabel}
          </p>
          <div className="flex flex-wrap gap-2">
            {(a.quickPrompts as string[]).map((prompt, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => void submitQuestion(prompt)}
                disabled={loading}
                className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-[280px] max-h-[580px] overflow-y-auto space-y-4 rounded-lg border border-gray-100 bg-gray-50/50 p-4 dark:border-gray-800 dark:bg-gray-950/40">
          {messages.length === 0 ? (
            <div className="py-12 text-center">
              <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{a.emptyTitle}</h2>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{a.emptyDescription}</p>
            </div>
          ) : (
            messages.map((m) => {
              const linkedProposal = m.proposalId ? proposalsById.get(m.proposalId) : undefined;
              return (
                <div key={m.id} className="space-y-2.5">
                  <div
                    className={`rounded-xl p-3.5 text-sm ${
                      m.role === 'user'
                        ? 'ml-auto max-w-[85%] bg-brand-600 text-white'
                        : m.role === 'error'
                        ? 'border border-error-200 bg-error-50 text-error-700 dark:border-error-500/30 dark:bg-error-500/10 dark:text-error-300'
                        : 'mr-auto max-w-[95%] border border-gray-200 bg-white text-gray-800 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200'
                    }`}
                  >
                    {m.role === 'assistant' ? (
                      <AiMarkdown content={m.text} entityRefs={m.entityRefs} />
                    ) : (
                      <p className="whitespace-pre-wrap">{m.text}</p>
                    )}
                    {showDiagnostics && m.meta && (
                      <p data-testid="ai-diagnostics-meta" className="mt-2 border-t border-gray-100 pt-1.5 font-mono text-[11px] text-gray-400 dark:border-gray-800">
                        {m.meta}
                      </p>
                    )}
                  </div>

                  {linkedProposal && (
                    <ProposalCard
                      proposal={linkedProposal}
                      payload={editedPayloadById[linkedProposal.id] || linkedProposal.proposed_payload || {}}
                      busy={proposalBusy}
                      showDiagnostics={showDiagnostics}
                      packages={packages}
                      suggestedFields={m.suggestedFields || suggestedFieldsById[linkedProposal.id] || []}
                      onChangePayload={(next) => {
                        setEditedPayloadById((prev) => ({ ...prev, [linkedProposal.id]: next }));
                        if (linkedProposal.status === 'draft') setActiveProposalId(linkedProposal.id);
                      }}
                      onConfirm={(prop, payload) => void handleConfirmProposal(prop, payload)}
                      onReject={(prop) => void handleRejectProposal(prop)}
                    />
                  )}
                </div>
              );
            })
          )}
          {loading && <p className="text-xs text-gray-500">{a.thinking}</p>}
          <div ref={chatEndRef} />
        </div>

        {noProvider && (
          <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <span>{a.noProviderError}</span>
            <Link to="/settings/ai" className="font-semibold underline">
              {a.configureProviderLink} →
            </Link>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex gap-2">
          <div className="flex-1">
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={a.placeholder}
              aria-label={a.placeholder}
            />
          </div>
          <Button type="submit" disabled={loading || !question.trim()}>
            {loading ? a.thinking : a.sendButton}
          </Button>
        </form>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-4 dark:border-gray-800 dark:bg-gray-900">
        <div>
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">{a.proposalsTitle}</h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">{a.proposalsDesc}</p>
        </div>

        <form onSubmit={handleGenerateDraft} className="flex flex-col gap-2 sm:flex-row">
          <select
            value={actionType}
            onChange={(e) => setActionType(e.target.value as AiActionType)}
            aria-label={a.actionTypeLabel}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            <option value="create_package_draft">{a.actionTypes.create_package_draft}</option>
            <option value="create_departure_draft">{a.actionTypes.create_departure_draft}</option>
            <option value="create_inquiry">{a.actionTypes.create_inquiry}</option>
            <option value="create_quotation_draft">{a.actionTypes.create_quotation_draft}</option>
            <option value="create_customer_draft">{a.actionTypes.create_customer_draft}</option>
          </select>
          <div className="flex-1">
            <Input
              value={proposalPrompt}
              onChange={(e) => setProposalPrompt(e.target.value)}
              placeholder={a.proposalPromptPlaceholder}
            />
          </div>
          <Button type="submit" disabled={proposalBusy || !proposalPrompt.trim()}>
            {proposalBusy ? a.generatingDraftButton : a.generateDraftButton}
          </Button>
        </form>

        {proposalError && (
          <div className="rounded-lg border border-error-200 bg-error-50 px-3 py-2 text-xs text-error-700 dark:border-error-500/30 dark:bg-error-500/10 dark:text-error-300">
            {proposalError}
          </div>
        )}

        {standaloneProposals.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-gray-400">{a.noDraftsYet}</p>
        ) : (
          <div className="space-y-3">
            {standaloneProposals.map((p) => (
              <ProposalCard
                key={p.id}
                proposal={p}
                payload={editedPayloadById[p.id] || p.proposed_payload || {}}
                busy={proposalBusy}
                showDiagnostics={showDiagnostics}
                packages={packages}
                suggestedFields={suggestedFieldsById[p.id] || []}
                onChangePayload={(next) => {
                  setEditedPayloadById((prev) => ({ ...prev, [p.id]: next }));
                  if (p.status === 'draft') setActiveProposalId(p.id);
                }}
                onConfirm={(prop, payload) => void handleConfirmProposal(prop, payload)}
                onReject={(prop) => void handleRejectProposal(prop)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
