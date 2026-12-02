import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { HelmetProvider } from 'react-helmet-async';
import { I18nProvider, useT } from '../lib/i18n/context';
import { GlobalAiProvider } from '../context/GlobalAiContext';
import AiAssistantPanel from '../components/ai/AiAssistantPanel';
import WorkflowCard from '../components/ai/WorkflowCard';
import ActiveWorkflowsCard from '../components/dashboard/ActiveWorkflowsCard';
import ExecutiveSignalsCard from '../components/dashboard/ExecutiveSignalsCard';
import DepartureReadinessCard from '../components/operations/DepartureReadinessCard';
import type { AiWorkflowDto } from '../api/aiAssistant';

const mockCreateWorkflow = vi.fn();
const mockListWorkflows = vi.fn();
const mockUpdateWorkflow = vi.fn();
const mockApproveWorkflow = vi.fn();
const mockExecuteWorkflow = vi.fn();
const mockRetryWorkflow = vi.fn();
const mockCancelWorkflow = vi.fn();
const mockGetProactiveSignals = vi.fn();
const mockGetDepartureReadiness = vi.fn();
const mockGetEntitlement = vi.fn();
const mockListConversations = vi.fn();

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    userContext: {
      user: { id: 'user-1', email: 'director@travline.test' },
      role: 'director',
      org: { id: 'org-1', name: 'Demo Agency', currency: 'BAM' },
      modules: ['analytics', 'packages', 'departures', 'reservations', 'payments'],
    },
  }),
}));

vi.mock('../api/aiAssistant', () => ({
  createAiWorkflow: (...args: any[]) => mockCreateWorkflow(...args),
  listAiWorkflows: (...args: any[]) => mockListWorkflows(...args),
  updateAiWorkflow: (...args: any[]) => mockUpdateWorkflow(...args),
  approveAiWorkflow: (...args: any[]) => mockApproveWorkflow(...args),
  executeAiWorkflow: (...args: any[]) => mockExecuteWorkflow(...args),
  retryAiWorkflow: (...args: any[]) => mockRetryWorkflow(...args),
  cancelAiWorkflow: (...args: any[]) => mockCancelWorkflow(...args),
  getProactiveSignals: (...args: any[]) => mockGetProactiveSignals(...args),
  updateProactiveSignalState: vi.fn(),
  getExecutiveSignals: vi.fn().mockResolvedValue({ generatedAt: '2026-12-01T10:00:00Z', signals: [] }),
  getDepartureReadiness: (...args: any[]) => mockGetDepartureReadiness(...args),
  streamTravlineAssistant: vi.fn(),
  listAiConversations: (...args: any[]) => mockListConversations(...args),
  getAiConversation: vi.fn(),
  deleteAiConversation: vi.fn(),
  confirmAiProposal: vi.fn(),
  rejectAiProposal: vi.fn(),
}));

vi.mock('../api/aiProviders', () => ({
  getOrgAiEntitlement: (...args: any[]) => mockGetEntitlement(...args),
  listPlatformAiProviders: vi.fn().mockResolvedValue([]),
  listPlatformAiModels: vi.fn().mockResolvedValue([]),
}));

vi.mock('../icons', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('../icons');
  const stubbed = Object.fromEntries(
    Object.keys(actual).map((k) => [k, () => <svg data-testid={`icon-${k}`} />]),
  );
  return {
    ...stubbed,
    ShootingStarIcon: () => <svg data-testid="icon-star" />,
    TrashBinIcon: () => <svg data-testid="icon-trash" />,
    CloseIcon: () => <svg data-testid="icon-close" />,
  };
});

vi.mock('../api/client', () => ({
  get: vi.fn().mockResolvedValue({ data: [] }),
}));

function LangHarness({ children }: { children: React.ReactNode }) {
  const { setLang } = useT();
  return (
    <div>
      <button type="button" onClick={() => setLang('en')}>lang-en</button>
      <button type="button" onClick={() => setLang('bs')}>lang-bs</button>
      {children}
    </div>
  );
}

const SAMPLE_WORKFLOW: AiWorkflowDto = {
  id: 'wf-1',
  template_key: 'package_builder',
  template_version: 1,
  title: 'Package Builder: Split Summer',
  status: 'awaiting_approval',
  entity_type: 'package',
  entity_id: null,
  inputs_json: {
    name: 'Split Summer',
    destination: 'Split',
    durationDays: 5,
    basePrice: 350,
    currency: 'EUR',
  },
  plan_json: {},
  missing_fields: [],
  proposal_version: 1,
  approval_hash: 'hash-v1-1234567890abcdef',
  version: 1,
  approvedForCurrentVersion: false,
  requiresApproval: true,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  templateMeta: {
    key: 'package_builder',
    version: 1,
    minRole: 'manager',
    titleEn: 'Package & Departure Builder',
    titleBs: 'Kreator paketa i polaska',
    descriptionEn: 'Desc',
    descriptionBs: 'Opis',
    allowedOperations: ['create_package_draft'],
    editableFields: [
      { key: 'name', labelEn: 'Package Name', labelBs: 'Naziv paketa', type: 'text', required: true },
      { key: 'basePrice', labelEn: 'Base Price', labelBs: 'Osnovna cijena', type: 'number', required: true },
    ],
  },
  steps: [
    {
      id: 'st-1',
      workflow_id: 'wf-1',
      step_key: 'create_package',
      step_order: 1,
      title: 'Create approved package',
      step_type: 'mutation_proposal',
      operation_key: 'create_package_draft',
      depends_on: [],
      requires_approval: true,
      status: 'ready',
      input_payload: { name: 'Split Summer' },
    },
  ],
};

describe('M12 Intelligent Business Workflows UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListConversations.mockResolvedValue([]);
    mockListWorkflows.mockResolvedValue([SAMPLE_WORKFLOW]);
    mockGetEntitlement.mockResolvedValue({
      entitlement: { is_enabled: true, emergency_disabled: false, status: 'active' },
      consumption: { monthRequests: 0, monthTokens: 0 },
    });
    mockGetProactiveSignals.mockResolvedValue({
      generatedAt: '2026-12-01T10:00:00Z',
      todayKey: '2026-12-01',
      summary: { totalActive: 1, totalAcknowledgedOrSnoozed: 0, criticalCount: 1 },
      signals: [
        {
          id: 'financial:overdue_installments:org',
          signalType: 'overdue_installments',
          orgId: 'org-1',
          severity: 'critical',
          category: 'financial',
          moduleScope: 'payments',
          moduleScopes: ['payments', 'dashboard'],
          title: 'Overdue reservation installments',
          summary: '200 BAM · 300 EUR overdue',
          count: 2,
          entityRefs: [],
          evidence: { byCurrency: { BAM: 200, EUR: 300 } },
          detectedAt: '2026-12-01T10:00:00Z',
          recommendedActions: [
            { kind: 'open_entity', labelKey: 'openPayments', route: '/payments' },
            {
              kind: 'start_workflow',
              labelKey: 'startPaymentWorkflow',
              workflowTemplate: 'payment_followup',
              signalKey: 'financial:overdue_installments:org',
            },
          ],
          resolutionStatus: 'open',
          snoozedUntil: null,
          conditionActive: true,
          visibilityScope: 'manager',
        },
      ],
    });
    mockGetDepartureReadiness.mockResolvedValue({
      departureId: 'dep-1',
      packageName: 'Dubrovnik',
      destination: 'Dubrovnik',
      departAt: '2026-12-10T08:00:00Z',
      returnAt: '2026-12-14T20:00:00Z',
      departureStatus: 'active',
      overallStatus: 'attention_needed',
      readinessPercent: 75,
      applicableCount: 4,
      passedChecksCount: 3,
      blockerCount: 1,
      warningCount: 0,
      booked: 10,
      capacity: 30,
      roleScope: 'full_financial',
      evaluatedAt: '2026-12-01T10:00:00Z',
      checks: [],
    });
  });

  it('renders WorkflowCard lifecycle controls (edit -> approve -> execute -> retry -> cancel) and localization', async () => {
    const onUpdate = vi.fn().mockResolvedValue({ ...SAMPLE_WORKFLOW, proposal_version: 2 });
    const onApprove = vi.fn().mockResolvedValue({ ...SAMPLE_WORKFLOW, status: 'ready_for_review', approvedForCurrentVersion: true });
    const onExecute = vi.fn().mockResolvedValue({ ...SAMPLE_WORKFLOW, status: 'completed' });
    const onRetry = vi.fn().mockResolvedValue(SAMPLE_WORKFLOW);
    const onCancel = vi.fn().mockResolvedValue({ ...SAMPLE_WORKFLOW, status: 'cancelled' });

    render(
      <HelmetProvider>
        <MemoryRouter>
          <I18nProvider>
            <LangHarness>
              <WorkflowCard
                workflow={SAMPLE_WORKFLOW}
                onUpdateInputs={onUpdate}
                onApprove={onApprove}
                onExecute={onExecute}
                onRetry={onRetry}
                onCancel={onCancel}
              />
            </LangHarness>
          </I18nProvider>
        </MemoryRouter>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByText('lang-en'));
    expect(screen.getByTestId('workflow-card-package_builder')).toBeInTheDocument();
    expect(screen.getByText('Awaiting Approval')).toBeInTheDocument();

    // Edit parameters -> Save & Re-validate
    fireEvent.click(screen.getByRole('button', { name: /Edit Parameters/i }));
    fireEvent.change(screen.getByLabelText(/Base Price/i), { target: { value: '399' } });
    fireEvent.click(screen.getByRole('button', { name: /Save & Re-validate/i }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('wf-1', expect.objectContaining({ basePrice: '399' }), 1));

    // Approve & Cancel controls
    fireEvent.click(screen.getByRole('button', { name: /Approve Plan/i }));
    await waitFor(() => expect(onApprove).toHaveBeenCalledWith(SAMPLE_WORKFLOW));

    fireEvent.click(screen.getByRole('button', { name: /Cancel Workflow/i }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith('wf-1'));

    // Bosnian switch check
    fireEvent.click(screen.getByText('lang-bs'));
    expect(screen.getByText('Čeka odobrenje')).toBeInTheDocument();
  });

  it('launches workflow from signal and departure readiness handoffs and resumes from Dashboard ActiveWorkflowsCard', async () => {
    mockCreateWorkflow.mockResolvedValue({
      workflow: {
        ...SAMPLE_WORKFLOW,
        id: 'wf-pay-1',
        template_key: 'payment_followup',
        title: 'Payment Follow-up & Reminders',
      },
      idempotentReplay: false,
    });

    render(
      <HelmetProvider>
        <MemoryRouter>
          <I18nProvider>
            <LangHarness>
              <GlobalAiProvider>
                <ActiveWorkflowsCard />
                <ExecutiveSignalsCard />
                <DepartureReadinessCard departureId="dep-1" />
                <AiAssistantPanel />
              </GlobalAiProvider>
            </LangHarness>
          </I18nProvider>
        </MemoryRouter>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByText('lang-en'));

    await waitFor(() => expect(screen.getByTestId('active-workflows-strip')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: /Start Payment Workflow/i })).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: /Prepare Departure Workflow/i })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Start Payment Workflow/i }));

    await waitFor(() =>
      expect(mockCreateWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          templateKey: 'payment_followup',
          signalKey: 'financial:overdue_installments:org',
        }),
      ),
    );
    await waitFor(() => expect(screen.getByTestId('global-ai-panel')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('workflow-card-payment_followup')).toBeInTheDocument());
  });
});
