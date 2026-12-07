import { createContext, useContext, useEffect } from 'react';
import type {
  AiActionProposalDto,
  AiConversationSummary,
  AiPageContext,
  AiRichCard,
  AiWorkflowDto,
  AiWorkflowTemplateKey,
} from '../api/aiAssistant';
import type { AiModelDto, AiProviderDto } from '../api/aiProviders';
import type { AiDocumentJobDto } from '../api/aiDocuments';
import type { VerifiedEntityRef } from '../components/ai/AiMarkdown';
import type { OrgPackageOption } from '../components/ai/ProposalCard';

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  entityRefs?: Record<string, VerifiedEntityRef>;
  richCards?: AiRichCard[];
  proposalId?: string;
  workflowId?: string;
  documentJobId?: string;
  suggestedFields?: string[];
  meta?: string;
  streaming?: boolean;
}

export interface StartWorkflowOptions {
  templateKey: AiWorkflowTemplateKey;
  inputs?: Record<string, any>;
  entityType?: string | null;
  entityId?: string | null;
  signalKey?: string | null;
  openPanel?: boolean;
}

export interface GlobalAiContextValue {
  canUseAi: boolean;
  aiEntitled: boolean | null;
  noProvider: boolean;
  isPanelOpen: boolean;
  isExpanded: boolean;
  panelWidth: number;
  dockedWidth: number;
  canDock: boolean;
  viewportWidth: number;
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  toggleExpanded: () => void;
  setPanelWidth: (width: number) => void;
  pageContext: AiPageContext;
  registerPageContext: (ctx: Partial<AiPageContext> | null) => void;
  messages: AiChatMessage[];
  loading: boolean;
  isStreaming: boolean;
  uploadingDocument?: boolean;
  sendMessage: (text: string, opts?: { openPanel?: boolean }) => Promise<void>;
  abortStream: () => void;
  startNewChat: () => void;
  conversations: AiConversationSummary[];
  activeConversationId: string | null;
  loadingConversations: boolean;
  loadConversation: (id: string) => Promise<void>;
  removeConversation: (id: string) => Promise<void>;
  refreshConversations: () => Promise<void>;
  proposalsById: Map<string, AiActionProposalDto>;
  proposals: AiActionProposalDto[];
  editedPayloadById: Record<string, Record<string, any>>;
  suggestedFieldsById: Record<string, string[]>;
  activeProposalId: string | null;
  proposalBusy: boolean;
  updateProposalPayload: (proposalId: string, next: Record<string, any>, isDraft: boolean) => void;
  confirmProposal: (proposal: AiActionProposalDto, editedPayload: Record<string, any>) => Promise<void>;
  rejectProposal: (proposal: AiActionProposalDto) => Promise<void>;
  workflowsById: Map<string, AiWorkflowDto>;
  workflowBusy: boolean;
  startWorkflow: (opts: StartWorkflowOptions) => Promise<AiWorkflowDto | null>;
  openExistingWorkflow: (workflow: AiWorkflowDto) => void;
  updateWorkflow: (workflowId: string, inputs: Record<string, any>, expectedVersion?: number) => Promise<AiWorkflowDto | null>;
  approveWorkflow: (workflow: AiWorkflowDto, note?: string) => Promise<AiWorkflowDto | null>;
  executeWorkflow: (workflowId: string) => Promise<AiWorkflowDto | null>;
  retryWorkflow: (workflowId: string) => Promise<AiWorkflowDto | null>;
  cancelWorkflow: (workflowId: string, note?: string) => Promise<AiWorkflowDto | null>;
  documentJobsById: Map<string, AiDocumentJobDto>;
  activeReviewDocumentId: string | null;
  openDocumentReview: (jobId: string, job?: AiDocumentJobDto) => void;
  closeDocumentReview: () => void;
  uploadDocumentInChat: (file: File, opts?: { documentTypeHint?: string; targetEntityType?: string | null; targetEntityId?: string | null; openPanel?: boolean }) => Promise<AiDocumentJobDto | null>;
  syncDocumentJob: (job: AiDocumentJobDto) => void;
  removeDocumentJobState: (jobId: string) => void;
  packages: OrgPackageOption[];
  showDiagnostics: boolean;
  setShowDiagnostics: (next: boolean) => void;
  isPlatformAdmin: boolean;
  platformProviders: AiProviderDto[];
  platformModels: AiModelDto[];
  selectedProviderId: string;
  selectedModelId: string;
  selectProvider: (id: string) => void;
  setSelectedModelId: (id: string) => void;
}

export const GlobalAiBridgeContext = createContext<GlobalAiContextValue | null>(null);

export function useGlobalAi(): GlobalAiContextValue {
  const ctx = useContext(GlobalAiBridgeContext);
  if (!ctx) throw new Error('useGlobalAi must be used within a GlobalAiProvider');
  return ctx;
}

export function useOptionalGlobalAi(): GlobalAiContextValue | null {
  return useContext(GlobalAiBridgeContext);
}

export function useRegisterAiContext(ctx: Partial<AiPageContext> | null) {
  const ai = useOptionalGlobalAi();
  const key = JSON.stringify(ctx);
  useEffect(() => {
    if (!ai) return;
    ai.registerPageContext(ctx);
    return () => ai.registerPageContext(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
