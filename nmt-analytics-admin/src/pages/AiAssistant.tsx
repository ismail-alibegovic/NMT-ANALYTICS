import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import PageMeta from '../components/common/PageMeta';
import AiContextIndicator from '../components/ai/AiContextIndicator';
import AiConversationView from '../components/ai/AiConversationView';
import AiComposer from '../components/ai/AiComposer';
import AiSuggestedActions from '../components/ai/AiSuggestedActions';
import { useGlobalAi } from '../context/GlobalAiContext';
import { useT } from '../lib/i18n/context';
import { HistoryIcon, ShootingStarIcon, TrashBinIcon } from '../icons';

export default function AiAssistant() {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const {
    pageContext,
    messages,
    loading,
    sendMessage,
    abortStream,
    startNewChat,
    conversations,
    activeConversationId,
    loadConversation,
    removeConversation,
    showDiagnostics,
    setShowDiagnostics,
    isPlatformAdmin,
    platformProviders,
    platformModels,
    selectedProviderId,
    selectedModelId,
    selectProvider,
    setSelectedModelId,
    aiEntitled,
    uploadingDocument,
    uploadDocumentInChat,
  } = useGlobalAi();

  const [sidebarOpen, setSidebarOpen] = useState(true);

  const availableModelsForSelectedProvider = useMemo(() => {
    if (!selectedProviderId) return [];
    const selProv = platformProviders.find((p) => p.id === selectedProviderId);
    return platformModels.filter(
      (m) =>
        m.provider_id === selectedProviderId &&
        m.is_enabled &&
        m.model_id !== selProv?.defaultModel,
    );
  }, [platformModels, platformProviders, selectedProviderId]);

  if (aiEntitled === null) {
    return (
      <div className="mx-auto max-w-4xl py-10">
        <PageMeta title={`${a.pageTitle} | Travline`} description={a.pageDescription} />
        <div className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
          <div className="h-6 w-48 animate-pulse rounded bg-gray-200 dark:bg-gray-800" />
          <div className="h-4 w-72 animate-pulse rounded bg-gray-100 dark:bg-gray-800/70" />
          <div className="h-32 w-full animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800/50" />
        </div>
      </div>
    );
  }

  if (aiEntitled === false) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <PageMeta title={`${a.pageTitle} | Travline`} description={a.pageDescription} />
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {a.noProviderError}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="ai-full-workspace"
      className="-m-4 md:-m-6 flex h-[calc(100dvh-72px)] overflow-hidden bg-gray-50/40 dark:bg-gray-950"
    >
      <PageMeta title={`${a.pageTitle} | Travline`} description={a.pageDescription} />

      {/* Left Conversation History Rail */}
      {sidebarOpen && (
        <aside className="flex w-64 shrink-0 flex-col border-r border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center justify-between border-b border-gray-200 px-3.5 py-3 dark:border-gray-800">
            <button
              type="button"
              onClick={startNewChat}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
            >
              <ShootingStarIcon className="size-3.5" />
              <span>{a.newChat}</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
            <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
              {a.historyLabel || 'Conversations'}
            </p>
            {conversations.length === 0 ? (
              <p className="px-2 py-3 text-xs text-gray-500 dark:text-gray-400">{a.emptyHistory}</p>
            ) : (
              conversations.map((conv) => (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-2 text-xs transition ${
                    conv.id === activeConversationId
                      ? 'bg-brand-50 font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
                      : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void loadConversation(conv.id)}
                    className="min-w-0 flex-1 truncate text-left"
                  >
                    {conv.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeConversation(conv.id)}
                    aria-label={a.deleteConversation}
                    className="opacity-60 hover:text-error-600 hover:opacity-100"
                  >
                    <TrashBinIcon className="size-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          {isPlatformAdmin && (
            <div className="border-t border-gray-200 px-3.5 py-2.5 dark:border-gray-800">
              <Link
                to="/settings/ai"
                className="block rounded-lg px-2 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white"
              >
                {a.configureProviderLink} →
              </Link>
            </div>
          )}
        </aside>
      )}

      {/* Main Conversational Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                aria-label={a.historyLabel || 'Conversations'}
                title={a.historyLabel || 'Conversations'}
                className="flex size-8 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                <HistoryIcon className="size-4" />
              </button>
              <h1 className="text-base font-semibold text-gray-900 dark:text-white">{a.pageTitle}</h1>
              <AiContextIndicator pageContext={pageContext} />
            </div>

            <div className="flex items-center gap-2">
              {!sidebarOpen && (
                <button
                  type="button"
                  onClick={startNewChat}
                  className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                >
                  {a.newChat}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowDiagnostics(!showDiagnostics)}
                aria-pressed={showDiagnostics}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  showDiagnostics
                    ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/15 dark:text-brand-300'
                    : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
                }`}
              >
                {a.diagnosticsToggle}
              </button>
            </div>
          </div>

          {showDiagnostics && isPlatformAdmin && platformProviders.length > 0 && (
            <div className="mx-auto mt-2.5 flex max-w-4xl flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs dark:border-gray-800 dark:bg-gray-950">
              <span className="font-semibold text-gray-600 dark:text-gray-300">{a.providerRoutingLabel}:</span>
              <select
                value={selectedProviderId}
                onChange={(e) => selectProvider(e.target.value)}
                aria-label="Select AI provider"
                className="rounded border border-gray-300 bg-white px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              >
                <option value="">{a.defaultRoutingOption}</option>
                {platformProviders
                  .filter((p) => p.isActive)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName} ({p.defaultModel})
                    </option>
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
                    <option key={m.id} value={m.model_id}>
                      {m.model_id}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </header>

        <AiConversationView className="mx-auto w-full max-w-4xl px-4 py-6" />

        <footer className="border-t border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
          <div className="mx-auto max-w-4xl space-y-2">
            {messages.length > 0 && (
              <AiSuggestedActions pageContext={pageContext} disabled={loading} compact onSelect={(p) => void sendMessage(p)} />
            )}
            <AiComposer
              loading={loading}
              uploading={Boolean(uploadingDocument)}
              onSend={(text) => sendMessage(text)}
              onUploadFile={(file) => uploadDocumentInChat(file)}
              onStop={abortStream}
            />
          </div>
        </footer>
      </div>
    </div>
  );
}
