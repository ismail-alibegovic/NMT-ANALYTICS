import { useState } from 'react';
import { Link } from 'react-router';
import AiContextIndicator from './AiContextIndicator';
import AiSuggestedActions from './AiSuggestedActions';
import AiConversationView from './AiConversationView';
import AiComposer from './AiComposer';
import DocumentReviewModal from './DocumentReviewModal';
import { useGlobalAi } from '../../context/GlobalAiContext';
import { useT } from '../../lib/i18n/context';
import { CloseIcon, ShootingStarIcon, TrashBinIcon } from '../../icons';

export default function AiAssistantPanel() {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const {
    canUseAi,
    isPanelOpen,
    isExpanded,
    closePanel,
    toggleExpanded,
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
    uploadDocumentInChat,
    documentJobsById,
    activeReviewDocumentId,
    closeDocumentReview,
    syncDocumentJob,
    removeDocumentJobState,
    startWorkflow,
  } = useGlobalAi();

  const [historyOpen, setHistoryOpen] = useState(false);

  if (!canUseAi) return null;

  const reviewModal = activeReviewDocumentId ? (
    <DocumentReviewModal
      jobId={activeReviewDocumentId}
      initialJob={documentJobsById.get(activeReviewDocumentId) || null}
      onClose={closeDocumentReview}
      onJobUpdated={syncDocumentJob}
      onJobDeleted={removeDocumentJobState}
      onStartPackageWorkflow={(docJob) => {
        closeDocumentReview();
        void startWorkflow({
          templateKey: 'package_builder',
          inputs: { documentJobId: docJob.id },
          entityType: docJob.targetEntityType,
          entityId: docJob.targetEntityId,
        });
      }}
    />
  ) : null;

  if (!isPanelOpen) return reviewModal;

  return (
    <>
    <aside
      role="dialog"
      aria-label={a.pageTitle}
      data-testid="global-ai-panel"
      className={`fixed z-[100000] flex flex-col border-gray-200 bg-white shadow-2xl transition-all duration-200 dark:border-gray-800 dark:bg-gray-950 ${
        isExpanded
          ? 'inset-0'
          : 'inset-0 sm:inset-auto sm:top-0 sm:right-0 sm:bottom-0 sm:w-[440px] sm:max-w-[92vw] sm:border-l'
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-800">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
            <ShootingStarIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-gray-900 dark:text-white">Travline AI</h2>
            <AiContextIndicator pageContext={pageContext} compact />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="rounded-lg px-2 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            {a.historyLabel || 'Conversations'}
          </button>
          <button
            type="button"
            onClick={() => {
              startNewChat();
              setHistoryOpen(false);
            }}
            className="rounded-lg px-2 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/10"
          >
            {a.newChat}
          </button>
          <button
            type="button"
            onClick={toggleExpanded}
            aria-label={isExpanded ? a.collapseLabel : a.expandLabel}
            className="hidden sm:inline-flex rounded-lg px-2 py-1.5 text-xs font-medium text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            {isExpanded ? '↙' : '↗'}
          </button>
          <Link
            to="/ai-assistant"
            onClick={closePanel}
            title={a.openWorkspace}
            className="rounded-lg px-2 py-1.5 text-xs font-medium text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            ⊞
          </Link>
          <button
            type="button"
            onClick={closePanel}
            aria-label={a.closePanel || 'Close'}
            className="flex size-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
      </div>

      {historyOpen && (
        <div className="max-h-56 overflow-y-auto border-b border-gray-200 bg-gray-50 p-3 space-y-1.5 dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">{a.historyLabel}</span>
            <button
              type="button"
              onClick={() => setShowDiagnostics(!showDiagnostics)}
              className="text-[11px] text-gray-500 hover:underline"
            >
              {a.diagnosticsToggle}: {showDiagnostics ? 'ON' : 'OFF'}
            </button>
          </div>
          {conversations.length === 0 ? (
            <p className="text-xs text-gray-500">{a.emptyHistory}</p>
          ) : (
            conversations.map((c) => (
              <div
                key={c.id}
                className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
                  c.id === activeConversationId
                    ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
                    : 'bg-white text-gray-700 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    void loadConversation(c.id);
                    setHistoryOpen(false);
                  }}
                  className="min-w-0 flex-1 truncate text-left font-medium"
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  onClick={() => void removeConversation(c.id)}
                  aria-label={a.deleteConversation}
                  className="text-gray-400 hover:text-error-600"
                >
                  <TrashBinIcon className="size-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      <AiConversationView compact={!isExpanded} className="bg-gray-50/40 px-4 py-4 dark:bg-gray-950" />

      <div className="border-t border-gray-200 bg-white px-4 py-3 space-y-2.5 dark:border-gray-800 dark:bg-gray-900">
        {messages.length > 0 && (
          <AiSuggestedActions pageContext={pageContext} disabled={loading} compact onSelect={(p) => void sendMessage(p)} />
        )}
        <AiComposer
          loading={loading}
          onSend={(text) => sendMessage(text)}
          onUploadFile={(file) => uploadDocumentInChat(file)}
          onStop={abortStream}
        />
      </div>
    </aside>
    {reviewModal}
    </>
  );
}
