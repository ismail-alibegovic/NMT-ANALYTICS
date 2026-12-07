import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import RevenueCopilotCard from '../components/dashboard/RevenueCopilotCard';
import { I18nProvider } from '../lib/i18n/context';

const mockAnalyzeRevenueDrop = vi.fn();
const mockSuccess = vi.fn();
const mockError = vi.fn();
let currentRole: string | undefined = 'manager';

vi.mock('../api/ai', () => ({
  analyzeRevenueDrop: (...args: any[]) => mockAnalyzeRevenueDrop(...args),
}));

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    userContext: currentRole ? { role: currentRole, org: { currency: 'BAM' } } : null,
  }),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({
    success: (...args: any[]) => mockSuccess(...args),
    error: (...args: any[]) => mockError(...args),
  }),
}));

describe('RevenueCopilotCard authorization and currency safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentRole = 'manager';
  });

  it('does not render for agent or viewer roles', () => {
    for (const role of ['viewer', 'agent']) {
      currentRole = role;
      const { unmount } = render(
        <I18nProvider>
          <RevenueCopilotCard currency="EUR" />
        </I18nProvider>,
      );
      expect(screen.queryByTestId('revenue-copilot-card')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('passes selected currency to analyzeRevenueDrop for manager+ roles', async () => {
    mockAnalyzeRevenueDrop.mockResolvedValue({
      period: { from: '2026-02-01T00:00:00.000Z', to: '2026-02-28T23:59:59.999Z' },
      previous: { from: '2026-01-04T00:00:00.000Z', to: '2026-01-31T23:59:59.999Z' },
      currency: 'EUR',
      multiCurrency: false,
      availableCurrencies: ['BAM', 'EUR'],
      metrics: {
        revenue_current: 500,
        revenue_previous: 400,
        revenue_change_pct: 25,
        payment_count_current: 2,
        payment_count_previous: 2,
        avg_payment_current: 250,
        avg_payment_previous: 200,
        failed_count_current: 0,
        failed_count_previous: 0,
        pending_count_current: 0,
        pending_count_previous: 0,
        refunded_count_current: 0,
        refunded_count_previous: 0,
      },
      signals: [],
    });

    render(
      <I18nProvider>
        <RevenueCopilotCard currency="EUR" />
      </I18nProvider>,
    );

    expect(screen.getByTestId('revenue-copilot-card')).toBeInTheDocument();
    fireEvent.change(document.getElementById('analytics-copilot-from')!, { target: { value: '2026-02-01' } });
    fireEvent.change(document.getElementById('analytics-copilot-to')!, { target: { value: '2026-02-28' } });
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => {
      expect(mockAnalyzeRevenueDrop).toHaveBeenCalledWith('2026-02-01', '2026-02-28', 'EUR');
    });
  });
});
