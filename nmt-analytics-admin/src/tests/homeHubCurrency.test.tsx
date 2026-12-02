import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeHub from '../pages/Hub/HomeHub';

let overviewResponse: any;
let revenueResponse: any[];
let readinessResponse: any = { departures: [] };
let readinessError = false;
const getReadinessSummary = vi.fn(async () => {
  if (readinessError) throw new Error('readiness unavailable');
  return readinessResponse;
});

const getAnalyticsOverviewV2 = vi.fn(async (_filters?: any) => overviewResponse);
const getRevenueSeries = vi.fn(async (_filters?: any) => revenueResponse);
const getDepartures = vi.fn(async (_params?: any) => ({ data: [] }));
const getReservations = vi.fn(async (_params?: any) => ({ total: 0, data: [] }));
let paymentDashboardResponse: any = { metrics: { overdueCount: 0, openBalanceCount: 0, openBalanceAmount: 0 }, overdueReservations: [], openBalanceReservations: [] };
let paymentDashboardError = false;
const getPaymentDashboard = vi.fn(async (_currency?: string) => {
  if (paymentDashboardError) throw new Error('payment dashboard unavailable');
  return paymentDashboardResponse;
});

vi.mock('../api/analytics', () => ({
  getAnalyticsOverviewV2: (filters?: any) => getAnalyticsOverviewV2(filters),
  getRevenueSeries: (filters?: any) => getRevenueSeries(filters),
}));

vi.mock('../api/departures', () => ({
  getDepartures: (params?: any) => getDepartures(params),
  getReadinessSummary: () => getReadinessSummary(),
  getDeparture: vi.fn(),
  getDeparturePassengers: vi.fn(),
  generateRoomingProposal: vi.fn(),
}));

vi.mock('../api/reservations', () => ({
  getReservations: (params?: any) => getReservations(params),
}));

vi.mock('../api/payments', () => ({
  getPaymentDashboard: (currency?: string) => getPaymentDashboard(currency),
}));

const mockRole = { value: 'manager' as 'director' | 'manager' | 'agent' | 'viewer' };

vi.mock('../context/AppContext', () => ({
  useApp: () => ({ userContext: { role: mockRole.value, org: { name: 'Travline', currency: 'BAM' } } }),
}));

vi.mock('../context/QuickCreateContext', () => ({
  useQuickCreate: () => ({ openQuickCreate: vi.fn() }),
}));

vi.mock('../components/common/PageMeta', () => ({ default: () => null }));
vi.mock('../components/hub/QuickStart', () => ({ default: () => <div data-testid="quick-start" /> }));
vi.mock('../components/dashboard/ActiveWorkflowsCard', () => ({ default: () => null }));

vi.mock('../icons', async () => {
  const actual = await vi.importActual<typeof import('../icons')>('../icons');
  const Icon = (props: any) => <svg data-testid="icon" {...props} />;
  return {
    ...actual,
    ArrowRightIcon: Icon,
    PlusIcon: Icon,
    CalenderIcon: Icon,
    DollarLineIcon: Icon,
    TableIcon: Icon,
    BoxIconLine: Icon,
    PieChartIcon: Icon,
    UserCircleIcon: Icon,
    GroupIcon: Icon,
    CheckCircleIcon: Icon,
    LockIcon: Icon,
    AlertIcon: Icon,
  };
});

const mockLang = { value: 'bs' as 'bs' | 'en' };

const hub = {
  title: 'Hub',
  subtitle: 'Hub subtitle',
  good_night: 'Good night',
  good_morning: 'Good morning',
  good_afternoon: 'Good afternoon',
  good_evening: 'Good evening',
  focusNewReservation: 'New reservation',
  untitledDeparture: 'Untitled departure',
  alertSupplierConfirmations: 'Supplier confirmations outstanding: {count}',
  alertFlightMissing: 'Flight missing',
  alertDocumentsAttention: 'Documents {count}',
  alertRoomingMissingConfig: 'Rooming missing',
  alertGroupSplit: 'Groups {count}',
  alertRoomingUnassigned: 'Unassigned {count}',
  needsAttentionTitle: 'Needs attention',
  todayQueueTitle: 'Today queue',
  needsAttentionSubtitle: 'Queue subtitle',
  todayQueueSubtitle: 'Queue subtitle',
  todayPendingReservations: 'Pending reservations',
  attentionOutstanding: 'Outstanding',
  todayNearDepartures: 'Near departures',
  needsAttentionError: 'Queue error',
  todayQueueError: 'Queue error',
  needsAttentionClear: 'All clear',
  todayQueueClear: 'All clear',
  needsAttentionClearDetail: 'Nothing pending',
  todayQueueClearDetail: 'Nothing pending',
  recentDepartures: 'Recent departures',
  upcomingDeparturesTab: 'Predstojeći',
  pastDeparturesTab: 'Prošli',
  noDepartures: 'No departures',
  noPastDepartures: 'Nema prošlih polazaka.',
  financeLoadError: 'Financial data unavailable',
  quietPeriod: 'Quiet period',
  recent: 'Recent',
  kpiReservations: 'Reservations',
  psPaid: 'Paid',
  kpiRevenue: 'Revenue',
  kpiOutstanding: 'Outstanding',
  focusOutstanding: 'Outstanding focus',
  viewAll: 'View all',
  paymentsPanel: 'Payments panel',
  allSettled: 'All settled',
  workspacesTitle: 'Workspaces',
  shortcutsTitle: 'Shortcuts',
  finTitle: 'Finance',
  sysTitle: 'System',
  sReservations: 'Reservations',
  sPackages: 'Packages',
  sCalendar: 'Calendar',
  sCustomers: 'Customers',
  sReports: 'Reports',
  sBranding: 'Branding',
};

const hubT = {
  app: { name: 'Travline' },
  hub,
  dashboard: { bookingsTrend: 'Bookings trend' },
  reports: { selectCurrency: 'Select currency' },
  reservations: { customer: 'Customer' },
  common: { amount: 'Amount', currency: 'Currency', loadingWorkspace: 'Loading...' },
};

vi.mock('../lib/i18n/context', () => ({
  useTranslation: () => hubT,
  useT: () => ({
    t: hubT,
    lang: mockLang.value,
  }),
}));

function seedSingle(currency: string) {
  paymentDashboardError = false;
  paymentDashboardResponse = {
    currency,
    availableCurrencies: [currency],
    multiCurrency: false,
    metrics: {
      overdueCount: 0,
      openBalanceCount: 2,
      openBalanceAmount: currency === 'EUR' ? 50 : 20,
    },
    overdueReservations: [],
    openBalanceReservations: [],
  };
  overviewResponse = {
    reservations_count: 2,
    total_amount_sum: currency === 'EUR' ? 200 : 100,
    total_paid_sum: currency === 'EUR' ? 150 : 80,
    total_balance_sum: currency === 'EUR' ? 50 : 20,
    unpaid_count: 0,
    partially_paid_count: 2,
    paid_count: 0,
    avg_reservation_value: currency === 'EUR' ? 100 : 50,
    payments_count: 1,
    payments_sum: currency === 'EUR' ? 150 : 80,
    currency,
    availableCurrencies: [currency],
    multiCurrency: false,
    date_from: '2026-01-01',
    date_to: '2026-01-31',
  };
  revenueResponse = [
    { date: '2026-01-14', total_amount_sum: currency === 'EUR' ? 100 : 50, total_paid_sum: currency === 'EUR' ? 80 : 40, currency },
    { date: '2026-01-15', total_amount_sum: currency === 'EUR' ? 100 : 50, total_paid_sum: currency === 'EUR' ? 70 : 40, currency },
  ];
}

function seedMixed() {
  paymentDashboardError = false;
  paymentDashboardResponse = {
    currency: null,
    availableCurrencies: ['BAM', 'EUR'],
    multiCurrency: true,
    metrics: {
      overdueCount: 0,
      openBalanceCount: 2,
      openBalanceAmount: null,
    },
    overdueReservations: [],
    openBalanceReservations: [],
  };
  overviewResponse = {
    reservations_count: 2,
    total_amount_sum: null,
    total_paid_sum: null,
    total_balance_sum: null,
    unpaid_count: 0,
    partially_paid_count: 2,
    paid_count: 0,
    avg_reservation_value: null,
    payments_count: 2,
    payments_sum: null,
    currency: null,
    availableCurrencies: ['BAM', 'EUR'],
    multiCurrency: true,
    date_from: '2026-01-01',
    date_to: '2026-01-31',
  };
  revenueResponse = [
    { date: '2026-01-15', total_amount_sum: 100, total_paid_sum: 80, currency: 'BAM' },
    { date: '2026-01-15', total_amount_sum: 200, total_paid_sum: 150, currency: 'EUR' },
  ];
}

function renderHub() {
  return render(
    <MemoryRouter>
      <HomeHub />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockLang.value = 'bs';
  mockRole.value = 'manager';
  readinessResponse = { departures: [] };
  readinessError = false;
  paymentDashboardError = false;
  vi.clearAllMocks();
  seedSingle('BAM');
});

describe('HomeHub currency handling', () => {
  it('renders BAM-only finance data without mixed selector', async () => {
    seedSingle('BAM');
    renderHub();

    await screen.findAllByText('20 KM');
    expect(screen.queryByRole('button', { name: 'EUR' })).not.toBeInTheDocument();
    expect(screen.queryByText('Select currency')).not.toBeInTheDocument();
  });

  it('renders EUR-only finance data without relabeling it as KM', async () => {
    seedSingle('EUR');
    renderHub();

    await screen.findAllByText('50 EUR');
    expect(screen.getAllByText(/EUR/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/50 KM/)).not.toBeInTheDocument();
  });

  it('does not chart mixed currencies or show all settled for mixed balances', async () => {
    seedMixed();
    renderHub();

    expect(await screen.findByRole('button', { name: 'BAM' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'EUR' })).toBeInTheDocument();
    await screen.findAllByText('Select currency');
    expect(screen.queryByText('All settled')).not.toBeInTheDocument();
  });

  it('refetches monetary Hub analytics with EUR after selection', async () => {
    seedMixed();
    renderHub();

    const eur = await screen.findByRole('button', { name: 'EUR' });
    seedSingle('EUR');
    fireEvent.click(eur);

    await waitFor(() => {
      expect(getAnalyticsOverviewV2).toHaveBeenLastCalledWith(expect.objectContaining({ currency: 'EUR' }));
      expect(getRevenueSeries).toHaveBeenLastCalledWith(expect.objectContaining({ currency: 'EUR' }));
    });
    await screen.findAllByText('50 EUR');
  });
});

describe('HomeHub supplier readiness', () => {
  it('shows the outstanding count and opens the exact finance tab', async () => {
    seedSingle('BAM');
    readinessResponse = { departures: [{ departureId: 'near-departure', departAt: new Date(Date.now() + 86400000).toISOString(), departureLabel: 'Near Tour', supplierIssues: 2 }] };
    renderHub();
    const alert = await screen.findByText('Supplier confirmations outstanding: 2');
    expect(alert.closest('a')).toHaveAttribute('href', '/departures/near-departure?tab=finance');
    expect(getReadinessSummary).toHaveBeenCalled();
  });

  it('ignores distant and confirmed supplier services', async () => {
    seedSingle('BAM');
    readinessResponse = { departures: [
      { departureId: 'far', departAt: new Date(Date.now() + 30 * 86400000).toISOString(), supplierIssues: 2 },
      { departureId: 'ready', departAt: new Date(Date.now() + 86400000).toISOString(), supplierIssues: 0 },
    ] };
    renderHub();
    await screen.findAllByText('20 KM');
    expect(screen.queryByText(/Supplier confirmations outstanding/)).not.toBeInTheDocument();
  });

  it('shows the queue error if the supplier summary fails', async () => {
    seedSingle('BAM');
    readinessError = true;
    renderHub();
    expect(await screen.findByText('Queue error')).toBeInTheDocument();
  });
});

describe('HomeHub financial reconciliation & failure safety', () => {
  it('reconciles non-zero open balances (partial payment & refund) consistently across KPI, list, attention badge, and payment panel without $ leaks', async () => {
    seedSingle('BAM');
    paymentDashboardResponse = {
      currency: 'BAM',
      availableCurrencies: ['BAM'],
      multiCurrency: false,
      metrics: {
        overdueCount: 0,
        openBalanceCount: 2,
        openBalanceAmount: 2120,
      },
      overdueReservations: [],
      openBalanceReservations: [
        {
          id: 'res-1',
          customerName: 'Amina Hadžić',
          packageName: 'Istanbul Autumn',
          balanceDue: 1500,
          currency: 'BAM',
          departureDate: '2027-07-15T00:00:00.000Z',
          isOverdue: false,
        },
        {
          id: 'res-2',
          customerName: 'Emir Kovač',
          packageName: 'Mostar Weekend',
          balanceDue: 620,
          currency: 'BAM',
          departureDate: '2027-07-15T00:00:00.000Z',
          isOverdue: false,
        },
      ],
    };

    const { container } = renderHub();

    expect((await screen.findAllByText('2.120 KM')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Outstanding: 2')).toBeInTheDocument();
    expect(screen.getByText('1.500 KM')).toBeInTheDocument();
    expect(screen.getByText('620 KM')).toBeInTheDocument();
    expect(screen.queryByText('All settled')).not.toBeInTheDocument();
    expect(container.textContent).not.toContain('$');
    expect(screen.getByRole('button', { name: 'Prošli' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Past' })).not.toBeInTheDocument();
  });

  it('never renders fake zero balances or All settled when payment dashboard fails', async () => {
    seedSingle('BAM');
    paymentDashboardError = true;
    renderHub();

    expect((await screen.findAllByText('Financial data unavailable')).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('All settled')).not.toBeInTheDocument();
  });

  it('skips manager-only analytics/finance API calls and hides empty Workspaces card for agent role', async () => {
    mockRole.value = 'agent';
    seedSingle('BAM');
    renderHub();

    expect(await screen.findByText('Pending reservations: 0')).toBeInTheDocument();
    expect(getAnalyticsOverviewV2).not.toHaveBeenCalled();
    expect(getRevenueSeries).not.toHaveBeenCalled();
    expect(getPaymentDashboard).not.toHaveBeenCalled();
    expect(screen.queryByText('Workspaces')).not.toBeInTheDocument();
  });
});
