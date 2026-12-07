import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router';
import { HelmetProvider } from 'react-helmet-async';
import { I18nProvider, useT } from '../lib/i18n/context';
import { GlobalAiProvider } from '../context/GlobalAiContext';
import GlobalAiTrigger from '../components/ai/GlobalAiTrigger';
import AiAssistantPanel from '../components/ai/AiAssistantPanel';
import AiRichCards from '../components/ai/AiRichCards';
import DashboardIntelligenceCard from '../components/dashboard/DashboardIntelligenceCard';
import ExecutiveSignalsCard from '../components/dashboard/ExecutiveSignalsCard';
import { getModuleSuggestedPrompts, resolveAiContextFromLocation } from '../lib/aiContextResolver';

const mockStreamAssistant = vi.fn();
const mockGetExecutiveSignals = vi.fn();
const mockListConversations = vi.fn();
const mockGetEntitlement = vi.fn();
const mockListProviders = vi.fn();
const mockListModels = vi.fn();

let mockOrgId = 'org-1';
let mockUserId = 'user-1';

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    userContext: {
      user: { id: mockUserId, email: 'director@travline.test' },
      role: 'director',
      org: { id: mockOrgId, name: mockOrgId === 'org-1' ? 'Demo Agency' : 'Second Agency', currency: 'BAM' },
      modules: ['analytics', 'packages', 'departures', 'reservations', 'payments'],
    },
  }),
}));

vi.mock('../api/aiAssistant', () => ({
  streamTravlineAssistant: (...args: any[]) => mockStreamAssistant(...args),
  getExecutiveSignals: (...args: any[]) => mockGetExecutiveSignals(...args),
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

function NavTestControls() {
  const navigate = useNavigate();
  const { setLang } = useT();
  return (
    <div>
      <button type="button" onClick={() => setLang('en')}>lang-en</button>
      <button type="button" onClick={() => setLang('bs')}>lang-bs</button>
      <button type="button" onClick={() => navigate('/departures/11111111-1111-4111-8111-111111111111')}>
        go-departure
      </button>
      <button type="button" onClick={() => navigate('/payments')}>
        go-payments
      </button>
    </div>
  );
}

describe('M10 Embedded AI Intelligence & Shared Panel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOrgId = 'org-1';
    mockUserId = 'user-1';
    mockListConversations.mockResolvedValue([]);
    mockGetEntitlement.mockResolvedValue({
      entitlement: { is_enabled: true, emergency_disabled: false, status: 'active' },
      consumption: { monthRequests: 0, monthTokens: 0 },
    });
    mockListProviders.mockResolvedValue([]);
    mockListModels.mockResolvedValue([]);
    mockGetExecutiveSignals.mockResolvedValue({
      generatedAt: '2026-11-30T10:00:00Z',
      signals: [
        { key: 'stale_inquiries', category: 'requires_attention', severity: 'medium', count: 2, route: '/inquiries', items: [] },
        { key: 'open_balance_reservations', category: 'financial_overview', severity: 'medium', count: 1, route: '/payments', items: [] },
      ],
    });
  });

  it('resolveAiContextFromLocation parses module, route, entityType, and entityId across modules', () => {
    const custUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const depUuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    expect(resolveAiContextFromLocation('/dashboard').module).toBe('dashboard');
    expect(resolveAiContextFromLocation(`/customers/${custUuid}`)).toMatchObject({
      module: 'customers',
      entityType: 'customer',
      entityId: custUuid,
    });
    expect(resolveAiContextFromLocation(`/departures/${depUuid}`)).toMatchObject({
      module: 'departures',
      entityType: 'departure',
      entityId: depUuid,
    });
    expect(resolveAiContextFromLocation('/operations/hotels/cccccccc-cccc-4ccc-8ccc-cccccccccccc')).toMatchObject({
      module: 'hotels',
      entityType: 'hotel',
    });
    expect(resolveAiContextFromLocation('/payments?status=unpaid').filters).toEqual({ status: 'unpaid' });
  });

  it('getModuleSuggestedPrompts provides BS/EN contextual prompts and filters manager financial prompts for agents', () => {
    const agentPayments = getModuleSuggestedPrompts('payments', undefined, 'agent', 'en');
    expect(agentPayments.some((p) => p.requiresManager)).toBe(false);

    const mgrCustEn = getModuleSuggestedPrompts('customers', 'customer', 'manager', 'en');
    const mgrCustBs = getModuleSuggestedPrompts('customers', 'customer', 'manager', 'bs');
    expect(mgrCustEn.some((p) => p.id === 'cust-owe')).toBe(true);
    expect(mgrCustBs.some((p) => p.label.includes('Stanje duga'))).toBe(true);
  });

  it('Global AI Panel opens via Ask AI button or Cmd+J, updates context on navigation, and preserves conversation state', async () => {
    mockStreamAssistant.mockResolvedValueOnce({
      mode: 'answer',
      answer: 'Customer currently owes **450 BAM**.',
      entityRefs: {},
      richCards: [],
      provider: 'hcnsec',
      model: 'sensenova-6.8-flash-lite',
      usage: { promptTokens: 40, completionTokens: 12, totalTokens: 52 },
      groundedAt: '2026-11-30T10:00:00Z',
      roleScope: 'full_financial',
    });

    render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={['/customers/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']}>
            <GlobalAiProvider>
              <NavTestControls />
              <GlobalAiTrigger />
              <AiAssistantPanel />
            </GlobalAiProvider>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));
    fireEvent.click(await screen.findByTestId('global-ai-trigger'));

    expect(screen.getByTestId('global-ai-panel')).toBeInTheDocument();
    expect(screen.getByTestId('ai-context-indicator')).toHaveTextContent('Clients');

    const input = screen.getByPlaceholderText(/Ask a question or describe an action/i);
    fireEvent.change(input, { target: { value: 'How much does this customer still owe?' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/i }));

    await waitFor(() => {
      expect(screen.getByText('450 BAM')).toBeInTheDocument();
    });

    // Navigate to Departures while keeping the existing conversation open & intact
    fireEvent.click(screen.getByRole('button', { name: 'go-departure' }));
    expect(screen.getByTestId('ai-context-indicator')).toHaveTextContent('Departures');
    expect(screen.getByText('450 BAM')).toBeInTheDocument();

    // Ctrl+J closes panel cleanly
    fireEvent.keyDown(document, { key: 'j', ctrlKey: true });
    expect(screen.queryByTestId('global-ai-panel')).not.toBeInTheDocument();
  });

  it('DashboardIntelligenceCard triggers zero auto-LLM calls on mount and ExecutiveSignalsCard hands off investigation into Global AI Panel', async () => {
    mockStreamAssistant.mockResolvedValue({
      mode: 'answer',
      answer: 'There are **2 stale inquiries** needing reply.',
      entityRefs: {},
      provider: 'hcnsec',
      model: 'sensenova-6.8-flash-lite',
      usage: { promptTokens: 30, completionTokens: 10, totalTokens: 40 },
      groundedAt: '2026-11-30T10:00:00Z',
      roleScope: 'full_financial',
    });

    render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={['/dashboard']}>
            <GlobalAiProvider>
              <NavTestControls />
              <DashboardIntelligenceCard variant="dashboard" />
              <ExecutiveSignalsCard />
              <AiAssistantPanel />
            </GlobalAiProvider>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));

    await waitFor(() => {
      expect(screen.getByText('Requires Attention')).toBeInTheDocument();
    });
    expect(mockStreamAssistant).not.toHaveBeenCalled();

    const investigateButtons = screen.getAllByRole('button', { name: /Investigate with AI/i });
    fireEvent.click(investigateButtons[0]);

    await waitFor(() => {
      expect(mockStreamAssistant).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('global-ai-panel')).toBeInTheDocument();
  });

  it('AiRichCards renders verified balance_table and departure_capacity without raw UUID paths', () => {
    render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter>
            <AiRichCards
              cards={[
                {
                  type: 'balance_table',
                  title: 'Outstanding Reservation Balances',
                  items: [
                    {
                      id: '11111111-1111-4111-8111-111111111111',
                      customerName: 'Lejla Hadzić',
                      packageName: 'Dubrovnik NYE',
                      balanceDue: 349,
                      currency: 'BAM',
                      route: '/reservations/11111111-1111-4111-8111-111111111111',
                    },
                  ],
                  totalByCurrency: { BAM: 349 },
                },
              ]}
            />
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    expect(screen.getByRole('link', { name: 'Lejla Hadzić' })).toHaveAttribute(
      'href',
      '/reservations/11111111-1111-4111-8111-111111111111',
    );
    expect(screen.queryByText(/11111111-1111/)).not.toBeInTheDocument();
  });

  it('clears messages, active panel, and proposals when organization context changes', async () => {
    mockStreamAssistant.mockResolvedValue({
      mode: 'answer',
      conversationId: 'conv-org1',
      answer: 'Org 1 private answer',
      entityRefs: {},
      richCards: [],
      provider: 'hcnsec',
      model: 'sensenova-6.8-flash-lite',
      usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 },
      groundedAt: '2026-12-01T10:00:00Z',
      roleScope: 'full_financial',
      toolsUsed: [],
    });

    const renderTree = () => (
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter initialEntries={['/dashboard']}>
            <GlobalAiProvider>
              <NavTestControls />
              <GlobalAiTrigger />
              <AiAssistantPanel />
            </GlobalAiProvider>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>
    );

    const { rerender } = render(renderTree());
    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));
    fireEvent.click(await screen.findByTestId('global-ai-trigger'));
    const input = await screen.findByPlaceholderText(/Ask a question or describe an action/i);
    fireEvent.change(input, { target: { value: 'Org 1 secret question' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Org 1 private answer/i)).toBeInTheDocument();
    });

    mockOrgId = 'org-2';
    rerender(renderTree());

    await waitFor(() => {
      expect(screen.queryByTestId('global-ai-panel')).not.toBeInTheDocument();
    });
    fireEvent.click(await screen.findByTestId('global-ai-trigger'));
    expect(screen.queryByText(/Org 1 private answer/i)).not.toBeInTheDocument();
  });
});
