import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { HelmetProvider } from 'react-helmet-async';
import { I18nProvider, useT } from '../lib/i18n/context';
import { GlobalAiProvider } from '../context/GlobalAiContext';
import AiAssistantPanel from '../components/ai/AiAssistantPanel';
import DashboardIntelligenceCard from '../components/dashboard/DashboardIntelligenceCard';
import ExecutiveSignalsCard from '../components/dashboard/ExecutiveSignalsCard';
import ContextualSignalsBanner from '../components/ai/ContextualSignalsBanner';
import DepartureReadinessCard from '../components/operations/DepartureReadinessCard';

const mockStreamAssistant = vi.fn();
const mockGetProactiveSignals = vi.fn();
const mockUpdateSignalState = vi.fn();
const mockGetDailyBriefing = vi.fn();
const mockGenerateBriefingNarrative = vi.fn();
const mockGetDepartureReadiness = vi.fn();
const mockGetEntitlement = vi.fn();
const mockListProviders = vi.fn();
const mockListModels = vi.fn();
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
  streamTravlineAssistant: (...args: any[]) => mockStreamAssistant(...args),
  getProactiveSignals: (...args: any[]) => mockGetProactiveSignals(...args),
  updateProactiveSignalState: (...args: any[]) => mockUpdateSignalState(...args),
  getDailyBriefing: (...args: any[]) => mockGetDailyBriefing(...args),
  generateBriefingNarrative: (...args: any[]) => mockGenerateBriefingNarrative(...args),
  getDepartureReadiness: (...args: any[]) => mockGetDepartureReadiness(...args),
  getExecutiveSignals: vi.fn().mockResolvedValue({ generatedAt: '2026-12-01T10:00:00Z', signals: [] }),
  listAiConversations: (...args: any[]) => mockListConversations(...args),
  getAiConversation: vi.fn(),
  deleteAiConversation: vi.fn(),
  confirmAiProposal: vi.fn(),
  rejectAiProposal: vi.fn(),
}));

vi.mock('../api/aiProviders', () => ({
  getOrgAiEntitlement: (...args: any[]) => mockGetEntitlement(...args),
  listPlatformAiProviders: (...args: any[]) => mockListProviders(...args),
  listPlatformAiModels: (...args: any[]) => mockListModels(...args),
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

describe('M11 Proactive Intelligence UI Components', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListConversations.mockResolvedValue([]);
    mockGetEntitlement.mockResolvedValue({
      entitlement: { is_enabled: true, emergency_disabled: false, status: 'active' },
      consumption: { monthRequests: 0, monthTokens: 0 },
    });
    mockListProviders.mockResolvedValue([]);
    mockListModels.mockResolvedValue([]);
    mockStreamAssistant.mockResolvedValue({
      mode: 'answer',
      conversationId: 'conv-1',
      answer: 'Grounded investigation answer.',
      entityRefs: {},
      richCards: [],
      provider: 'hcnsec',
      model: 'sensenova-6.8-flash-lite',
      usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 },
      groundedAt: '2026-12-01T10:00:00Z',
      roleScope: 'full_financial',
      toolsUsed: [],
    });
  });

  it('ExecutiveSignalsCard filters categories, shows non-mixed currency evidence, distinguishes acknowledged warnings, and triggers Ask AI', async () => {
    mockGetProactiveSignals.mockResolvedValue({
      generatedAt: '2026-12-01T10:00:00Z',
      todayKey: '2026-12-01',
      summary: { totalActive: 2, totalAcknowledgedOrSnoozed: 1, criticalCount: 1 },
      signals: [
        {
          id: 'financial:overdue_installments:org',
          signalType: 'overdue_installments',
          orgId: 'org-1',
          severity: 'high',
          category: 'financial',
          moduleScope: 'payments',
          moduleScopes: ['payments', 'reservations', 'dashboard'],
          title: 'Overdue reservation installments',
          summary: '2 installment(s) past due (250.00 BAM + 100.00 EUR)',
          count: 2,
          entityRefs: [{ type: 'reservation', id: 'res-1', label: 'Amira K.', route: '/reservations/res-1' }],
          evidence: { byCurrency: { BAM: 250, EUR: 100 }, items: [] },
          detectedAt: '2026-12-01T10:00:00Z',
          recommendedActions: [
            { kind: 'open_entity', labelKey: 'openPayments', route: '/payments' },
            { kind: 'ask_ai', labelKey: 'investigateAi', promptEn: 'Inspect overdue installments', promptBs: 'Provjeri dospjele rate' },
          ],
          resolutionStatus: 'acknowledged',
          snoozedUntil: null,
          conditionActive: true,
          visibilityScope: 'manager',
        },
        {
          id: 'commercial:stale_inquiries:org',
          signalType: 'stale_inquiries',
          orgId: 'org-1',
          severity: 'medium',
          category: 'requires_attention',
          moduleScope: 'inquiries',
          moduleScopes: ['inquiries', 'dashboard'],
          title: 'Inquiries needing follow-up',
          summary: '1 open inquiry awaits follow-up',
          count: 1,
          entityRefs: [],
          evidence: { items: [] },
          detectedAt: '2026-12-01T10:00:00Z',
          recommendedActions: [
            { kind: 'open_entity', labelKey: 'openInquiries', route: '/inquiries' },
            { kind: 'ask_ai', labelKey: 'investigateAi', promptEn: 'Inspect stale inquiries', promptBs: 'Provjeri upite' },
          ],
          resolutionStatus: 'open',
          snoozedUntil: null,
          conditionActive: true,
          visibilityScope: 'agent',
        },
      ],
    });

    render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={['/dashboard']}>
            <GlobalAiProvider>
              <LangHarness>
                <ExecutiveSignalsCard />
                <AiAssistantPanel />
              </LangHarness>
            </GlobalAiProvider>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));

    await waitFor(() => {
      expect(screen.getByTestId('proactive-intelligence-center')).toBeInTheDocument();
    });

    expect(screen.getByText('Acknowledged (still active)')).toBeInTheDocument();

    // Expand Evidence shows exact separated currencies
    fireEvent.click(screen.getAllByRole('button', { name: 'Evidence' })[0]);
    expect(screen.getByText('250.00 BAM · 100.00 EUR')).toBeInTheDocument();

    // Category filter hides non-matching items
    fireEvent.click(screen.getByRole('button', { name: /Financial \(1\)/i }));
    expect(screen.queryByTestId('signal-card-stale_inquiries')).not.toBeInTheDocument();
    expect(screen.getByTestId('signal-card-overdue_installments')).toBeInTheDocument();

    // Ask AI opens Global AI Panel
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
    await waitFor(() => {
      expect(mockStreamAssistant).toHaveBeenCalledWith(
        'Inspect overdue installments',
        'en',
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });
    expect(screen.getByTestId('global-ai-panel')).toBeInTheDocument();
  });

  it('DashboardIntelligenceCard renders Daily Briefing with zero auto-LLM calls and displays deterministic fallback when requested', async () => {
    const briefingPayload = {
      generatedAt: '2026-12-01T10:00:00Z',
      todayKey: '2026-12-01',
      roleScope: 'full_financial' as const,
      cached: false,
      headline: {
        upcomingDepartures14d: 2,
        openDeadlinesCount: 1,
        operationalBlockersCount: 3,
        financialAlertsCount: 2,
        commercialOpportunitiesCount: 1,
        pendingReservationsCount: 1,
      },
      upcomingDepartures: [{ id: 'dep-1', packageName: 'Mostar Express', departDate: '2026-12-10', booked: 10, capacity: 30 }],
      sections: { requiresAttention: [], upcomingDeadlines: [], operationalBlockers: [], financialIssues: [], commercialOpportunities: [] },
    };
    mockGetDailyBriefing.mockResolvedValue(briefingPayload);
    mockGenerateBriefingNarrative.mockResolvedValue({
      narrative: '### Daily Agency Briefing\n- **Upcoming departures (14d):** 2',
      fallback: true,
      provider: 'deterministic',
      model: 'rule-engine',
      briefing: briefingPayload,
    });

    render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={['/dashboard']}>
            <GlobalAiProvider>
              <LangHarness>
                <DashboardIntelligenceCard />
              </LangHarness>
            </GlobalAiProvider>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));
    const briefingBtn = await screen.findByRole('button', { name: 'Daily Briefing' });
    expect(mockGetDailyBriefing).not.toHaveBeenCalled();
    expect(mockStreamAssistant).not.toHaveBeenCalled();

    fireEvent.click(briefingBtn);
    await waitFor(() => {
      expect(screen.getByTestId('daily-briefing-panel')).toBeInTheDocument();
    });
    expect(screen.getByText(/Mostar Express/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'AI Summary' }));
    await waitFor(() => {
      expect(screen.getByText(/Deterministic summary/i)).toBeInTheDocument();
    });
  });

  it('DepartureReadinessCard renders applicable checks, Not Ready badge for blocked checks, and switches EN/BS', async () => {
    mockGetDepartureReadiness.mockResolvedValue({
      departureId: 'dep-1',
      packageName: 'Jahorina Bus',
      destination: 'Jahorina',
      departAt: '2026-12-12T08:00:00Z',
      returnAt: '2026-12-14T18:00:00Z',
      departureStatus: 'active',
      overallStatus: 'not_ready',
      readinessPercent: 50,
      applicableCount: 2,
      passedChecksCount: 1,
      blockerCount: 1,
      warningCount: 0,
      booked: 5,
      capacity: 30,
      roleScope: 'full_financial',
      evaluatedAt: '2026-12-01T10:00:00Z',
      checks: [
        {
          id: 'passenger_info',
          applicable: true,
          required: true,
          status: 'passed',
          passedCount: 5,
          totalCount: 5,
          summary: '5/5 passengers registered',
          evidence: {},
          actionRoute: '/departures/dep-1?tab=passengers',
          aiPromptEn: 'Check roster',
          aiPromptBs: 'Provjeri spisak',
        },
        {
          id: 'transport_assignments',
          applicable: true,
          required: true,
          status: 'blocked',
          passedCount: 2,
          totalCount: 5,
          summary: '3 passenger(s) missing bus seat assignment',
          evidence: {},
          actionRoute: '/departures/dep-1?tab=seats',
          aiPromptEn: 'Check seats',
          aiPromptBs: 'Provjeri sjedišta',
        },
        {
          id: 'accommodation_assignments',
          applicable: false,
          required: false,
          status: 'not_applicable',
          passedCount: 0,
          totalCount: 0,
          summary: 'No accommodation included',
          evidence: {},
          actionRoute: '/departures/dep-1',
          aiPromptEn: '',
          aiPromptBs: '',
        },
      ],
    });

    render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={['/departures/dep-1']}>
            <LangHarness>
              <DepartureReadinessCard departureId="dep-1" />
            </LangHarness>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));

    await waitFor(() => {
      expect(screen.getByTestId('departure-readiness-checklist')).toBeInTheDocument();
    });
    expect(screen.getByTestId('departure-readiness-status-badge')).toHaveTextContent('Not Ready');
    expect(screen.getByText(/50% \(1\/2 applicable checks passed\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Not applicable:/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'lang-bs' }));
    expect(screen.getByTestId('departure-readiness-status-badge')).toHaveTextContent('Nije spremno');
  });

  it('ContextualSignalsBanner omits cleanly when empty and opens Global AI Panel when a signal exists', async () => {
    mockGetProactiveSignals.mockResolvedValueOnce({
      generatedAt: '2026-12-01T10:00:00Z',
      todayKey: '2026-12-01',
      summary: { totalActive: 0, totalAcknowledgedOrSnoozed: 0, criticalCount: 0 },
      signals: [],
    });

    const { unmount } = render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter>
            <ContextualSignalsBanner module="hotels" />
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    await waitFor(() => expect(mockGetProactiveSignals).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('contextual-signals-hotels')).not.toBeInTheDocument();
    unmount();

    mockGetProactiveSignals.mockResolvedValueOnce({
      generatedAt: '2026-12-01T10:00:00Z',
      todayKey: '2026-12-01',
      summary: { totalActive: 1, totalAcknowledgedOrSnoozed: 0, criticalCount: 0 },
      signals: [
        {
          id: 'operational:missing_room_assignments:org',
          signalType: 'missing_room_assignments',
          orgId: 'org-1',
          severity: 'medium',
          category: 'operational_readiness',
          moduleScope: 'hotels',
          moduleScopes: ['hotels', 'departures'],
          title: 'Passengers missing room assignments',
          summary: '4 passengers need room assignments',
          count: 4,
          entityRefs: [{ type: 'departure', id: 'dep-1', label: 'Budva Trip', route: '/departures/dep-1?tab=rooming' }],
          evidence: { items: [] },
          detectedAt: '2026-12-01T10:00:00Z',
          recommendedActions: [
            { kind: 'ask_ai', labelKey: 'askAi', promptEn: 'List unroomed passengers', promptBs: 'Prikaži putnike bez sobe' },
          ],
          resolutionStatus: 'open',
          snoozedUntil: null,
          conditionActive: true,
          visibilityScope: 'agent',
        },
      ],
    });

    render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter>
            <GlobalAiProvider>
              <LangHarness>
                <ContextualSignalsBanner module="hotels" />
                <AiAssistantPanel />
              </LangHarness>
            </GlobalAiProvider>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));
    await waitFor(() => {
      expect(screen.getByTestId('contextual-signals-hotels')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
    await waitFor(() => {
      expect(mockStreamAssistant).toHaveBeenCalledWith(
        'List unroomed passengers',
        'en',
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });
    expect(screen.getByTestId('global-ai-panel')).toBeInTheDocument();
  });
});
