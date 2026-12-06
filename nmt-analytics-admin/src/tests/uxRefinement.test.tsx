import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { HelmetProvider } from 'react-helmet-async';

const h = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  listWorkflows: vi.fn(),
  listConversations: vi.fn(),
  getEntitlement: vi.fn(),
  listProviders: vi.fn(),
  listModels: vi.fn(),
  getETuristaStatus: vi.fn(),
  getETuristaHistory: vi.fn(),
  getDepartures: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  },
}));

vi.mock('../icons', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('../icons');
  return Object.fromEntries(Object.keys(actual).map((k) => [k, () => null]));
});

vi.mock('../layout/AppHeader', () => ({ default: () => <header data-testid="mock-header" /> }));
vi.mock('../layout/AppSidebar', () => ({ default: () => <aside data-testid="mock-sidebar" /> }));

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    userContext: {
      user: { id: 'user-ux-1', email: 'director@travline.test' },
      role: 'director',
      org: { id: 'org-ux-1', name: 'Demo Agency', currency: 'BAM' },
      modules: ['analytics', 'packages', 'departures', 'reservations', 'payments'],
    },
  }),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({
    success: h.toastSuccess,
    error: h.toastError,
    showSuccess: h.toastSuccess,
    showError: h.toastError,
  }),
}));

vi.mock('../api/aiAssistant', () => ({
  streamTravlineAssistant: vi.fn(),
  getExecutiveSignals: vi.fn().mockResolvedValue({ signals: [], grouped: {} }),
  listAiConversations: (...args: any[]) => h.listConversations(...args),
  getAiConversation: vi.fn(),
  deleteAiConversation: vi.fn(),
  confirmAiProposal: vi.fn(),
  rejectAiProposal: vi.fn(),
  listAiWorkflows: (...args: any[]) => h.listWorkflows(...args),
  createAiWorkflow: vi.fn(),
  updateAiWorkflow: vi.fn(),
  approveAiWorkflow: vi.fn(),
  executeAiWorkflow: vi.fn(),
  retryAiWorkflow: vi.fn(),
  cancelAiWorkflow: vi.fn(),
}));

vi.mock('../api/aiProviders', () => ({
  getOrgAiEntitlement: (...args: any[]) => h.getEntitlement(...args),
  listPlatformAiProviders: (...args: any[]) => h.listProviders(...args),
  listPlatformAiModels: (...args: any[]) => h.listModels(...args),
}));

vi.mock('../api/aiDocuments', () => ({
  listAiDocuments: vi.fn().mockResolvedValue([]),
  getAiDocumentCapabilities: vi.fn().mockResolvedValue(null),
  getAiDocumentSettings: vi.fn().mockResolvedValue(null),
  uploadAiDocument: vi.fn(),
}));

vi.mock('../api/packages', () => ({
  getPackages: vi.fn().mockResolvedValue({ data: [] }),
}));

vi.mock('../api/eturista', () => ({
  getETuristaStatus: (...args: any[]) => h.getETuristaStatus(...args),
  getETuristaHistory: (...args: any[]) => h.getETuristaHistory(...args),
  submitETurista: vi.fn(),
}));

vi.mock('../api/departures', () => ({
  getDepartures: (...args: any[]) => h.getDepartures(...args),
}));

import { I18nProvider } from '../lib/i18n/context';
import AppLayout from '../layout/AppLayout';
import { useSidebar } from '../context/SidebarContext';
import { GlobalAiBridgeContext, type GlobalAiContextValue } from '../context/GlobalAiBridge';
import LanguageToggleButton from '../components/common/LanguageToggleButton';
import ProposalCard from '../components/ai/ProposalCard';
import GlobalAiTrigger from '../components/ai/GlobalAiTrigger';
import { useGlobalAi } from '../context/GlobalAiBridge';
import ActiveWorkflowsCard from '../components/dashboard/ActiveWorkflowsCard';
import Academy from '../pages/Academy';
import Integrations from '../pages/admin/Integrations';

describe('UX Refinement Consolidation Suite', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    h.listWorkflows.mockResolvedValue([]);
    h.listConversations.mockResolvedValue({ persistenceAvailable: true, conversations: [] });
    h.getEntitlement.mockResolvedValue({
      entitlement: { is_enabled: true, status: 'active' },
      monthlyRequestsUsed: 1,
      monthlyTokensUsed: 100,
    });
    h.listProviders.mockResolvedValue([]);
    h.listModels.mockResolvedValue([]);
    h.getETuristaStatus.mockResolvedValue({ configured: false, endpoint: null });
    h.getETuristaHistory.mockResolvedValue([]);
    h.getDepartures.mockResolvedValue({ data: [], total: 0, page: 1, limit: 50, totalPages: 0 });
  });

  it('LanguageToggleButton renders the ACTIVE language code and toggles between EN and BS', () => {
    localStorage.setItem('travline_lang', 'en');
    render(
      <I18nProvider>
        <LanguageToggleButton />
      </I18nProvider>,
    );

    const btn = screen.getByTestId('language-toggle-btn');
    expect(btn).toHaveTextContent('EN');
    expect(btn).toHaveAttribute('aria-label', 'Switch to Bosnian');

    fireEvent.click(btn);
    expect(btn).toHaveTextContent('BS');
    expect(btn).toHaveAttribute('aria-label', 'Prebaci na engleski');
  });

  it('ProposalCard renders read-only executed summary without input fields or approve/reject actions', () => {
    localStorage.setItem('travline_lang', 'en');
    render(
      <MemoryRouter>
        <I18nProvider>
          <ProposalCard
            proposal={{
              id: 'prop-exec-1',
              action_type: 'create_package_draft',
              status: 'executed',
              prompt: 'Create Dubrovnik package',
              proposed_payload: {
                name: 'Dubrovnik New Year',
                destination: 'Dubrovnik',
                startDate: '2026-12-30',
                endDate: '2027-01-05',
                durationDays: 7,
                basePrice: 299,
                currency: 'BAM',
                transportType: 'flight',
                maxParticipants: 30,
              },
              execution_result: {
                entityType: 'package',
                entityId: 'pkg-123',
                route: '/packages/pkg-123',
              },
              created_at: '2026-12-01T10:00:00Z',
            }}
            payload={{
              name: 'Dubrovnik New Year',
              destination: 'Dubrovnik',
              startDate: '2026-12-30',
              endDate: '2027-01-05',
              durationDays: 7,
              basePrice: 299,
              currency: 'BAM',
              transportType: 'flight',
              maxParticipants: 30,
            }}
            onChangePayload={vi.fn()}
            onConfirm={vi.fn()}
            onReject={vi.fn()}
          />
        </I18nProvider>
      </MemoryRouter>,
    );

    const summary = screen.getByTestId('proposal-executed-summary');
    expect(summary).toBeInTheDocument();
    expect(summary.querySelectorAll('input, select, textarea').length).toBe(0);
    expect(screen.queryByRole('button', { name: /Confirm/i })).not.toBeInTheDocument();
  });

  it('ActiveWorkflowsCard separates active workflows from collapsible completed history', async () => {
    localStorage.setItem('travline_lang', 'en');
    h.listWorkflows.mockResolvedValue([
      {
        id: 'wf-active-1',
        template_key: 'package_builder',
        title: 'Active Split Tour Draft',
        status: 'awaiting_approval',
        version: 1,
        steps: [{ id: 's1', order: 0, title: 'Create package', action_type: 'create_package_draft', status: 'pending', payload: {} }],
        inputs: {},
        outputs: {},
        created_at: '2026-12-02T10:00:00Z',
        updated_at: '2026-12-02T10:00:00Z',
      },
      {
        id: 'wf-done-1',
        template_key: 'management_report',
        title: 'Completed Report Run',
        status: 'completed',
        version: 1,
        steps: [{ id: 's1', order: 0, title: 'Summary', action_type: 'read', status: 'completed', payload: {} }],
        inputs: {},
        outputs: {},
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
      },
    ]);

    render(
      <MemoryRouter>
        <I18nProvider>
          <GlobalAiBridgeContext.Provider
            value={{
              canUseAi: true,
              openPanel: vi.fn(),
              loadWorkflowIntoThread: vi.fn(),
              workflowsById: new Map(),
            } as unknown as GlobalAiContextValue}
          >
            <ActiveWorkflowsCard />
          </GlobalAiBridgeContext.Provider>
        </I18nProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Active Split Tour Draft')).toBeInTheDocument();
    expect(screen.queryByTestId('completed-workflows-list')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Completed Workflows/i }));
    expect(screen.getByTestId('completed-workflows-list')).toHaveTextContent('Completed Report Run');
  });

  it('Docked AI Panel exposes resize separator and auto-compacts sidebar on wide panel open', async () => {
    localStorage.setItem('travline_lang', 'en');
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1440 });

    function DockHarness() {
      const { isExpanded, isAutoCompacted } = useSidebar();
      const { setPanelWidth } = useGlobalAi();
      return (
        <div>
          <div data-testid="sidebar-state">{`${isExpanded}-${isAutoCompacted}`}</div>
          <GlobalAiTrigger />
          <button type="button" onClick={() => setPanelWidth(600)}>
            Widen AI
          </button>
        </div>
      );
    }

    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/dashboard']}>
          <I18nProvider>
            <Routes>
              <Route element={<AppLayout />}>
                <Route path="/dashboard" element={<DockHarness />} />
              </Route>
            </Routes>
          </I18nProvider>
        </MemoryRouter>
      </HelmetProvider>,
    );

    expect(screen.queryByTestId('global-ai-panel')).toBeNull();
    expect(screen.getByTestId('sidebar-state')).toHaveTextContent('true-false');

    fireEvent.click(await screen.findByTestId('global-ai-trigger'));
    expect(await screen.findByTestId('global-ai-panel')).toBeInTheDocument();
    expect(screen.getByRole('separator')).toBeInTheDocument();
    expect(screen.getByTestId('sidebar-state')).toHaveTextContent('false-true');

    fireEvent.click(screen.getByRole('button', { name: 'Widen AI' }));
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '600');
  });

  it('Academy opens detail article view and sends guide question to Global AI', () => {
    localStorage.setItem('travline_lang', 'en');
    const openPanel = vi.fn();
    const sendMessage = vi.fn().mockResolvedValue(undefined);

    render(
      <HelmetProvider>
        <MemoryRouter>
          <I18nProvider>
            <GlobalAiBridgeContext.Provider
              value={{ canUseAi: true, openPanel, sendMessage } as unknown as GlobalAiContextValue}
            >
              <Academy />
            </GlobalAiBridgeContext.Provider>
          </I18nProvider>
        </MemoryRouter>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByTestId('academy-open-guide-agency-setup'));
    expect(screen.getByRole('button', { name: /Back to all guides/i })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('academy-ask-ai-btn'));
    expect(openPanel).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.stringContaining('Agency Setup'));
  });

  it('Integrations renders honest channel cards and excludes fake session AI cards', async () => {
    localStorage.setItem('travline_lang', 'en');
    render(
      <HelmetProvider>
        <MemoryRouter>
          <I18nProvider>
            <Integrations />
          </I18nProvider>
        </MemoryRouter>
      </HelmetProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Booking Widget' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'CIS / eTurista' })).toBeInTheDocument();
    expect(screen.queryByText('Documents Q&A (RAG)')).not.toBeInTheDocument();
    expect(screen.queryByText('Crew Automations')).not.toBeInTheDocument();
    expect(screen.queryByText('Revenue Copilot')).not.toBeInTheDocument();
  });

  it('GlobalAiProvider avoids calling /platform/ai-providers for non-platform-admins and loads providers only when isPlatformAdmin is true', async () => {
    localStorage.setItem('travline_lang', 'en');
    h.getEntitlement.mockResolvedValue({
      entitlement: { is_enabled: true, status: 'active', emergency_disabled: false },
      consumption: { monthRequests: 0, monthTokens: 0 },
      isPlatformAdmin: false,
    });

    function AiAdminProbe() {
      const { canUseAi, isPlatformAdmin } = useGlobalAi();
      return <div data-testid="ai-probe">{`${canUseAi}:${isPlatformAdmin}`}</div>;
    }

    const firstRender = render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/dashboard']}>
          <I18nProvider>
            <Routes>
              <Route element={<AppLayout />}>
                <Route path="/dashboard" element={<AiAdminProbe />} />
              </Route>
            </Routes>
          </I18nProvider>
        </MemoryRouter>
      </HelmetProvider>,
    );

    expect(await screen.findByText('true:false')).toBeInTheDocument();
    expect(h.listProviders).not.toHaveBeenCalled();
    firstRender.unmount();

    h.getEntitlement.mockResolvedValue({
      entitlement: { is_enabled: true, status: 'active', emergency_disabled: false },
      consumption: { monthRequests: 0, monthTokens: 0 },
      isPlatformAdmin: true,
    });

    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/dashboard']}>
          <I18nProvider>
            <Routes>
              <Route element={<AppLayout />}>
                <Route path="/dashboard" element={<AiAdminProbe />} />
              </Route>
            </Routes>
          </I18nProvider>
        </MemoryRouter>
      </HelmetProvider>,
    );

    expect(await screen.findByText('true:true')).toBeInTheDocument();
    expect(h.listProviders).toHaveBeenCalledTimes(1);
  });
});
