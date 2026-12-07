import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { I18nProvider } from '../lib/i18n/context';

const { globalAiState, getMockGlobalAi } = vi.hoisted(() => {
  const state = {
    canUseAi: true,
    isPanelOpen: false,
    canDock: true,
    isExpanded: false,
    viewportWidth: 1440,
    activeReviewDocumentId: null as string | null,
    documentJobsById: new Map<string, any>(),
  };
  return {
    globalAiState: state,
    getMockGlobalAi: () => ({
      ...state,
      dockedWidth: 420,
      setDockedWidth: vi.fn(),
      closePanel: vi.fn(),
      togglePanel: vi.fn(),
      toggleExpand: vi.fn(),
      loading: false,
      sendMessage: vi.fn(),
      abortStream: vi.fn(),
      startNewChat: vi.fn(),
      conversations: [],
      activeConversationId: null,
      loadConversation: vi.fn(),
      removeConversation: vi.fn(),
      showDiagnostics: false,
      setShowDiagnostics: vi.fn(),
      uploadDocumentInChat: vi.fn(),
      closeDocumentReview: vi.fn(),
      syncDocumentJob: vi.fn(),
      removeDocumentJobState: vi.fn(),
      startWorkflow: vi.fn(),
    }),
  };
});

vi.mock('../lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn(async () => ({ data: { session: null } })), onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })) } },
}));

vi.mock('../context/AppContext', () => ({
  useApp: () => ({ userContext: { role: 'director', org: { currency: 'BAM' } } }),
  useOptionalApp: () => ({ userContext: { role: 'director', org: { currency: 'BAM' } } }),
}));

vi.mock('../context/SidebarContext', () => ({
  SidebarProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSidebar: () => ({
    activeScope: 'operations',
    setActiveScope: vi.fn(),
    setAutoCompacted: vi.fn(),
  }),
  scopeFromPath: () => 'operations',
}));

vi.mock('../context/QuickCreateContext', () => ({
  QuickCreateProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../context/GlobalAiContext', () => ({
  GlobalAiProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useGlobalAi: () => getMockGlobalAi(),
  useOptionalGlobalAi: () => getMockGlobalAi(),
}));

vi.mock('../context/GlobalAiBridge', () => ({
  useGlobalAi: () => getMockGlobalAi(),
  useOptionalGlobalAi: () => getMockGlobalAi(),
}));

vi.mock('../layout/AppHeader', () => ({ default: () => <div data-testid="mock-header" /> }));
vi.mock('../layout/AppSidebar', () => ({ default: () => <div data-testid="mock-sidebar" /> }));
vi.mock('../layout/Backdrop', () => ({ default: () => null }));
vi.mock('../api/aiDocuments', () => ({
  getAiDocument: vi.fn(async (id: string) => ({
    id,
    orgId: 'org-1',
    createdBy: 'u-1',
    documentId: null,
    conversationId: null,
    workflowId: null,
    fileName: 'itinerary.pdf',
    mimeType: 'application/pdf',
    fileSize: 1024,
    sha256Hash: 'abc',
    documentType: 'itinerary',
    status: 'needs_review',
    processingMode: 'deterministic',
    providerDisclosureAcknowledged: false,
    targetEntityType: null,
    targetEntityId: null,
    extractedData: { title: 'Coastal Tour' },
    editedData: { title: 'Coastal Tour' },
    confidenceMap: { title: 0.9 },
    warnings: [],
    version: 1,
    importResult: null,
    errorMessage: null,
    createdAt: '2026-12-07T00:00:00Z',
    updatedAt: '2026-12-07T00:00:00Z',
  })),
  updateAiDocument: vi.fn(),
  approveAiDocument: vi.fn(),
  importAiDocument: vi.fn(),
  rejectAiDocument: vi.fn(),
  retryAiDocument: vi.fn(),
  deleteAiDocument: vi.fn(),
}));

import AppLayout from '../layout/AppLayout';

describe('AppLayout lazy AiAssistantPanel document review mounting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalAiState.isPanelOpen = false;
    globalAiState.activeReviewDocumentId = null;
    globalAiState.documentJobsById = new Map();
  });

  function renderLayout() {
    return render(
      <I18nProvider>
        <MemoryRouter initialEntries={['/admin/documents']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/admin/documents" element={<div>Documents page</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    );
  }

  it('mounts DocumentReviewModal via lazy AiAssistantPanel when activeReviewDocumentId is set while panel is closed', async () => {
    globalAiState.isPanelOpen = false;
    globalAiState.activeReviewDocumentId = 'doc-itinerary-1';
    globalAiState.documentJobsById.set('doc-itinerary-1', {
      id: 'doc-itinerary-1',
      fileName: 'itinerary.pdf',
      mimeType: 'application/pdf',
      documentType: 'itinerary',
      status: 'needs_review',
      processingMode: 'deterministic',
      extractedData: { title: 'Coastal Tour' },
      editedData: { title: 'Coastal Tour' },
      confidenceMap: {},
      warnings: [],
      version: 1,
    });

    renderLayout();

    await waitFor(() => {
      expect(screen.getByTestId('document-review-modal')).toBeInTheDocument();
    });
  });

  it('does not mount DocumentReviewModal when both isPanelOpen and activeReviewDocumentId are inactive', async () => {
    globalAiState.isPanelOpen = false;
    globalAiState.activeReviewDocumentId = null;

    renderLayout();

    expect(screen.getByText('Documents page')).toBeInTheDocument();
    expect(screen.queryByTestId('document-review-modal')).not.toBeInTheDocument();
  });
});
