import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { HelmetProvider } from 'react-helmet-async';
import { I18nProvider, useT } from '../lib/i18n/context';
import { GlobalAiProvider } from '../context/GlobalAiContext';
import AiMarkdown from '../components/ai/AiMarkdown';
import ProposalCard from '../components/ai/ProposalCard';
import AiAssistant from '../pages/AiAssistant';
import type { AiActionProposalDto } from '../api/aiAssistant';

const mockStreamAssistant = vi.fn();
const mockAskAssistant = vi.fn();
const mockListConversations = vi.fn();
const mockGetConversation = vi.fn();
const mockDeleteConversation = vi.fn();
const mockConfirmProposal = vi.fn();
const mockRejectProposal = vi.fn();
const mockGetEntitlement = vi.fn();
const mockListProviders = vi.fn();
const mockListModels = vi.fn();
const mockGet = vi.fn();

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    userContext: {
      user: { id: 'user-1', email: 'director@travline.test' },
      role: 'director',
      org: { id: 'org-1', name: 'Demo Agency', currency: 'BAM' },
      profile: { full_name: 'Ismail Director' },
      modules: ['analytics', 'packages', 'departures', 'reservations'],
    },
  }),
}));

vi.mock('../api/aiAssistant', () => ({
  streamTravlineAssistant: (...args: any[]) => mockStreamAssistant(...args),
  askTravlineAssistant: (...args: any[]) => mockAskAssistant(...args),
  listAiConversations: (...args: any[]) => mockListConversations(...args),
  getAiConversation: (...args: any[]) => mockGetConversation(...args),
  deleteAiConversation: (...args: any[]) => mockDeleteConversation(...args),
  confirmAiProposal: (...args: any[]) => mockConfirmProposal(...args),
  rejectAiProposal: (...args: any[]) => mockRejectProposal(...args),
}));

vi.mock('../api/aiProviders', () => ({
  getOrgAiEntitlement: (...args: any[]) => mockGetEntitlement(...args),
  listPlatformAiProviders: (...args: any[]) => mockListProviders(...args),
  listPlatformAiModels: (...args: any[]) => mockListModels(...args),
}));

vi.mock('../icons', async () => {
  const actual = await vi.importActual<typeof import('../icons')>('../icons');
  return {
    ...actual,
    ShootingStarIcon: () => <svg data-testid="icon-star" />,
    TrashBinIcon: () => <svg data-testid="icon-trash" />,
    CloseIcon: () => <svg data-testid="icon-close" />,
  };
});

vi.mock('../api/client', () => ({
  get: (...args: any[]) => mockGet(...args),
}));

function LangHarness({ children, lang = 'en' }: { children: React.ReactNode; lang?: 'en' | 'bs' }) {
  const { setLang } = useT();
  return (
    <div>
      <button type="button" onClick={() => setLang('en')}>lang-en</button>
      <button type="button" onClick={() => setLang('bs')}>lang-bs</button>
      <div data-default-lang={lang}>{children}</div>
    </div>
  );
}

function renderWithApp(ui: React.ReactNode, initialRoute = '/ai-assistant') {
  return render(
    <HelmetProvider>
      <I18nProvider>
        <MemoryRouter initialEntries={[initialRoute]}>
          <GlobalAiProvider>
            <LangHarness>{ui}</LangHarness>
          </GlobalAiProvider>
        </MemoryRouter>
      </I18nProvider>
    </HelmetProvider>,
  );
}

describe('Travline AI UI (AiMarkdown, ProposalCard, Redesigned AiAssistant)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListConversations.mockResolvedValue([]);
    mockGetEntitlement.mockResolvedValue({
      entitlement: { is_enabled: true, emergency_disabled: false, status: 'active' },
      consumption: { monthRequests: 0, monthTokens: 0 },
    });
    mockListProviders.mockResolvedValue([]);
    mockListModels.mockResolvedValue([]);
    mockGet.mockResolvedValue({ data: [] });
  });

  it('AiMarkdown renders bold, lists, tables, safe links, and hides raw UUID paths', () => {
    const resUuid = '12345678-1234-4234-8234-1234567890ab';
    renderWithApp(
      <AiMarkdown
        content={[
          '**Summary** of results:',
          '- Checked `/reservations/' + resUuid + '` and [Open departure](/departures/dep-1) for `1,250 BAM`',
          '- Blocked [XSS](javascript:alert(1)) link',
          '| Package | Price |',
          '| --- | --- |',
          '| Dubrovnik | 299 BAM |',
        ].join('\n')}
        entityRefs={{
          [`/reservations/${resUuid}`]: { type: 'reservation', route: `/reservations/${resUuid}`, label: 'Reservation: Amira (300 BAM)' },
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));

    expect(screen.getByText('Summary')).toBeInTheDocument();
    expect(screen.getByText('Dubrovnik')).toBeInTheDocument();
    expect(screen.getByText('299 BAM')).toBeInTheDocument();
    const resLink = screen.getByRole('link', { name: /Reservation: Amira \(300 BAM\)/i });
    expect(resLink).toHaveAttribute('href', `/reservations/${resUuid}`);
    expect(screen.getByRole('link', { name: /Open departure/i })).toHaveAttribute('href', '/departures/dep-1');
    expect(screen.queryByText(new RegExp(resUuid))).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'XSS' })).not.toBeInTheDocument();
  });

  it('ProposalCard renders ALL Dubrovnik schema fields including null name & durationDays, disables Confirm until valid, and calculates duration from dates', () => {
    const dubrovnikProposal: AiActionProposalDto = {
      id: 'prop-dbv-ui',
      action_type: 'create_package_draft',
      prompt: 'Dubrovnik NYE',
      status: 'draft',
      proposed_payload: {
        name: null,
        destination: 'Dubrovnik',
        startDate: '2026-12-30',
        endDate: '2027-01-05',
        currency: 'BAM',
        basePrice: 299,
        transportType: 'flight',
        maxParticipants: 30,
        durationDays: null,
        tripType: 'scheduled_group',
        description: null,
      },
      missing_fields: ['name', 'durationDays'],
      created_at: '2026-11-30T10:00:00Z',
    };

    const onConfirm = vi.fn();
    let currentPayload = { ...dubrovnikProposal.proposed_payload };

    const { rerender } = render(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter>
            <LangHarness>
              <ProposalCard
                proposal={dubrovnikProposal}
                payload={currentPayload}
                onChangePayload={(next) => {
                  currentPayload = next;
                }}
                onConfirm={onConfirm}
                onReject={vi.fn()}
              />
            </LangHarness>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));

    const nameInput = screen.getByLabelText(/Package Name/i) as HTMLInputElement;
    const durationInput = screen.getByLabelText(/Duration \(Days\)/i) as HTMLInputElement;
    expect(nameInput).toBeInTheDocument();
    expect(durationInput).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /Confirm & Execute/i });
    expect(confirmBtn).toBeDisabled();

    const endDateInput = screen.getByLabelText(/End Date/i);
    fireEvent.change(endDateInput, { target: { value: '2027-01-06' } });
    expect(currentPayload.durationDays).toBe(7);

    currentPayload = { ...currentPayload, name: 'Dubrovnik NYE 2026/27', durationDays: 6 };
    rerender(
      <HelmetProvider>
        <I18nProvider>
          <MemoryRouter>
            <LangHarness>
              <ProposalCard
                proposal={dubrovnikProposal}
                payload={currentPayload}
                onChangePayload={(next) => {
                  currentPayload = next;
                }}
                onConfirm={onConfirm}
                onReject={vi.fn()}
              />
            </LangHarness>
          </MemoryRouter>
        </I18nProvider>
      </HelmetProvider>,
    );

    const enabledBtn = screen.getByRole('button', { name: /Confirm & Execute/i });
    expect(enabledBtn).toBeEnabled();
    fireEvent.click(enabledBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'lang-bs' }));
    expect(screen.getByLabelText(/Naziv paketa/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Potvrdi i izvrši/i })).toBeEnabled();
  });

  it('Redesigned AiAssistant removes disconnected manual drafts form, renders inline proposal, updates conversationally, and hides diagnostics by default', async () => {
    const initialProposal: AiActionProposalDto = {
      id: 'prop-inline-1',
      action_type: 'create_package_draft',
      prompt: 'Dubrovnik 299 BAM',
      status: 'draft',
      proposed_payload: {
        name: 'Dubrovnik (30.12.2026 – 05.01.2027)',
        destination: 'Dubrovnik',
        startDate: '2026-12-30',
        endDate: '2027-01-05',
        durationDays: 6,
        basePrice: 299,
        currency: 'BAM',
        maxParticipants: 30,
        transportType: 'flight',
      },
      missing_fields: [],
      created_at: '2026-11-30T10:00:00Z',
    };

    mockStreamAssistant
      .mockResolvedValueOnce({
        mode: 'proposal',
        conversationId: 'conv-1',
        answer: '**Draft ready** for Dubrovnik.',
        proposal: initialProposal,
        suggestedFields: ['name'],
        entityRefs: {},
        provider: 'hcnsec',
        model: 'sensenova-6.8-flash-lite',
        usage: { promptTokens: 80, completionTokens: 20, totalTokens: 100 },
        latencyMs: 320,
        groundedAt: '2026-11-30T10:00:00Z',
        roleScope: 'full_financial',
        toolsUsed: ['proposal_create_package_draft'],
      })
      .mockResolvedValueOnce({
        mode: 'proposal_updated',
        conversationId: 'conv-1',
        answer: 'Updated **Base Price** to 349 BAM.',
        proposal: {
          ...initialProposal,
          edited_payload: {
            ...initialProposal.proposed_payload,
            basePrice: 349,
          },
        },
        entityRefs: {},
        provider: 'hcnsec',
        model: 'sensenova-6.8-flash-lite',
        usage: { promptTokens: 70, completionTokens: 15, totalTokens: 85 },
        latencyMs: 280,
        groundedAt: '2026-11-30T10:01:00Z',
        roleScope: 'full_financial',
        toolsUsed: ['proposal_create_package_draft_patch'],
      });

    renderWithApp(<AiAssistant />);
    fireEvent.click(screen.getByRole('button', { name: 'lang-en' }));

    // Disconnected manual Action Drafts dropdown is removed
    expect(screen.queryByRole('combobox', { name: /Action type/i })).not.toBeInTheDocument();

    const input = await screen.findByPlaceholderText(/Ask a question or describe an action/i);
    fireEvent.change(input, { target: { value: 'Create Dubrovnik package 299 BAM' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Dubrovnik (30.12.2026 – 05.01.2027)')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('ai-diagnostics-meta')).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Change the price to 349 BAM' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('349')).toBeInTheDocument();
    });
    expect(screen.getAllByRole('button', { name: /Confirm & Execute/i })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /Diagnostics/i }));
    expect(screen.getAllByTestId('ai-diagnostics-meta').length).toBeGreaterThan(0);
  });
});
