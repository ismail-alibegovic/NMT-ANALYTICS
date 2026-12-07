import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import AiMarkdown from './AiMarkdown';
import AiRichCards from './AiRichCards';
import AiSuggestedActions from './AiSuggestedActions';
import ProposalCard from './ProposalCard';
import WorkflowCard from './WorkflowCard';
import DocumentExtractionCard from './DocumentExtractionCard';
import { useGlobalAi } from '../../context/GlobalAiContext';
import { useT } from '../../lib/i18n/context';
import { SparklesIcon } from '../../icons';

interface AiConversationViewProps {
  compact?: boolean;
  className?: string;
}

export default function AiConversationView({ compact = false, className = '' }: AiConversationViewProps) {
  const { t } = useT();
  const a = t.aiAssistant as Record<string, any>;
  const {
    messages,
    loading,
    noProvider,
    pageContext,
    sendMessage,
    proposalsById,
    editedPayloadById,
    suggestedFieldsById,
    updateProposalPayload,
    confirmProposal,
    rejectProposal,
    proposalBusy,
    workflowsById,
    workflowBusy,
    updateWorkflow,
    approveWorkflow,
    executeWorkflow,
    retryWorkflow,
    cancelWorkflow,
    documentJobsById,
    openDocumentReview,
    startWorkflow,
    packages,
    showDiagnostics,
    isPlatformAdmin,
  } = useGlobalAi();

  const endRef = useRef<HTMLDivElement | null>(null);

  // Only render a given proposal, workflow, or document job once in the thread, anchored to the latest message referencing it
  const latestMessageIdByProposalId = new Map<string, string>();
  const latestMessageIdByWorkflowId = new Map<string, string>();
  const latestMessageIdByDocJobId = new Map<string, string>();
  for (const msg of messages) {
    if (msg.proposalId) {
      latestMessageIdByProposalId.set(msg.proposalId, msg.id);
    }
    if (msg.workflowId) {
      latestMessageIdByWorkflowId.set(msg.workflowId, msg.id);
    }
    if (msg.documentJobId) {
      latestMessageIdByDocJobId.set(msg.documentJobId, msg.id);
    }
  }

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, loading]);

  return (
    <div data-testid="ai-conversation-thread" className={`flex-1 overflow-y-auto space-y-4 ${className}`}>
      {messages.length === 0 ? (
        <div className={`${compact ? 'py-6 px-1' : 'py-10 px-4'} max-w-xl mx-auto text-center space-y-5`}>
          <div className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
            <SparklesIcon className="size-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">{a.emptyTitle}</h2>
            <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">{a.emptyDescription}</p>
          </div>
          <AiSuggestedActions pageContext={pageContext} disabled={loading} compact={compact} grid onSelect={(prompt) => void sendMessage(prompt)} />
        </div>
      ) : (
        messages.map((m, idx) => {
          const prevUserMessage =
            m.role === 'error'
              ? [...messages.slice(0, idx)].reverse().find((prev) => prev.role === 'user')
              : undefined;
          const linkedProposal = m.proposalId ? proposalsById.get(m.proposalId) : undefined;
          const showLinkedProposal = Boolean(linkedProposal && latestMessageIdByProposalId.get(linkedProposal.id) === m.id);
          const linkedWorkflow = m.workflowId ? workflowsById?.get(m.workflowId) : undefined;
          const showLinkedWorkflow = Boolean(linkedWorkflow && latestMessageIdByWorkflowId.get(linkedWorkflow.id) === m.id);
          const linkedDocJob = m.documentJobId ? documentJobsById?.get(m.documentJobId) : undefined;
          const showLinkedDocJob = Boolean(linkedDocJob && latestMessageIdByDocJobId.get(linkedDocJob.id) === m.id);
          return (
            <div key={m.id} className="space-y-2.5">
              <div
                className={`rounded-xl px-3.5 py-3 text-sm ${
                  m.role === 'user'
                    ? 'ml-auto max-w-[85%] bg-brand-600 text-white'
                    : m.role === 'error'
                    ? 'border border-error-200 bg-error-50 text-error-700 dark:border-error-500/30 dark:bg-error-500/10 dark:text-error-300'
                    : 'mr-auto max-w-[96%] border border-gray-200 bg-white text-gray-800 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200'
                }`}
              >
                {m.role === 'assistant' ? (
                  <div className="space-y-3">
                    <AiMarkdown content={m.text} entityRefs={m.entityRefs} />
                    {m.richCards && m.richCards.length > 0 && !m.streaming && <AiRichCards cards={m.richCards} />}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="whitespace-pre-wrap">{m.text}</p>
                    {prevUserMessage && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => void sendMessage(prevUserMessage.text)}
                        className="inline-flex items-center rounded-md border border-error-300 bg-white px-2.5 py-1 text-xs font-medium text-error-700 hover:bg-error-100 disabled:opacity-50 dark:border-error-500/40 dark:bg-gray-900 dark:text-error-200 dark:hover:bg-error-500/20"
                      >
                        {t.common.tryAgain}
                      </button>
                    )}
                  </div>
                )}

                {showDiagnostics && m.meta && (
                  <p
                    data-testid="ai-diagnostics-meta"
                    className="mt-2 border-t border-gray-100 pt-1.5 font-mono text-[11px] text-gray-400 dark:border-gray-800"
                  >
                    {m.meta}
                  </p>
                )}
              </div>

              {showLinkedProposal && linkedProposal && (
                <ProposalCard
                  proposal={linkedProposal}
                  payload={editedPayloadById[linkedProposal.id] || linkedProposal.proposed_payload || {}}
                  busy={proposalBusy}
                  showDiagnostics={showDiagnostics}
                  packages={packages}
                  suggestedFields={m.suggestedFields || suggestedFieldsById[linkedProposal.id] || []}
                  onChangePayload={(next) => updateProposalPayload(linkedProposal.id, next, linkedProposal.status === 'draft')}
                  onConfirm={(prop, payload) => void confirmProposal(prop, payload)}
                  onReject={(prop) => void rejectProposal(prop)}
                />
              )}
              {showLinkedWorkflow && linkedWorkflow && (
                <WorkflowCard
                  workflow={linkedWorkflow}
                  busy={workflowBusy}
                  onUpdateInputs={updateWorkflow}
                  onApprove={approveWorkflow}
                  onExecute={executeWorkflow}
                  onRetry={retryWorkflow}
                  onCancel={cancelWorkflow}
                />
              )}
              {showLinkedDocJob && linkedDocJob && (
                <DocumentExtractionCard
                  job={linkedDocJob}
                  onReview={(jobId) => openDocumentReview(jobId, linkedDocJob)}
                  onStartPackageWorkflow={(docJob) => {
                    void startWorkflow({
                      templateKey: 'package_builder',
                      inputs: { documentJobId: docJob.id },
                      entityType: docJob.targetEntityType,
                      entityId: docJob.targetEntityId,
                    });
                  }}
                />
              )}
            </div>
          );
        })
      )}

      {loading && (
        <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          <span className="size-2 animate-pulse rounded-full bg-brand-500" />
          <span>{a.thinking}</span>
        </div>
      )}

      {noProvider && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span>{a.noProviderError}</span>
          {isPlatformAdmin ? (
            <Link to="/settings/ai" className="font-semibold underline">
              {a.configureProviderLink} →
            </Link>
          ) : (
            <span className="font-medium opacity-80">{a.contactAdminForAi || 'Contact your platform administrator.'}</span>
          )}
        </div>
      )}

      <div ref={endRef} />
    </div>
  );
}
