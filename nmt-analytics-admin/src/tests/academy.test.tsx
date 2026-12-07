import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { HelmetProvider } from 'react-helmet-async';
import { I18nProvider, useT } from '../lib/i18n/context';
import { GlobalAiBridgeContext, type GlobalAiContextValue } from '../context/GlobalAiBridge';

vi.mock('../icons', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('../icons');
  return Object.fromEntries(Object.keys(actual).map((k) => [k, () => null]));
});

import Academy from '../pages/Academy';

function LangToggleWrapper() {
  const { setLang } = useT();
  return (
    <div>
      <button type="button" onClick={() => setLang('bs')}>
        set-bs
      </button>
      <button type="button" onClick={() => setLang('en')}>
        set-en
      </button>
      <Academy />
    </div>
  );
}

function renderAcademy(aiValue?: GlobalAiContextValue | null) {
  return render(
    <HelmetProvider>
      <I18nProvider>
        <GlobalAiBridgeContext.Provider value={aiValue ?? null}>
          <MemoryRouter>
            <LangToggleWrapper />
          </MemoryRouter>
        </GlobalAiBridgeContext.Provider>
      </I18nProvider>
    </HelmetProvider>,
  );
}

describe('Travline Academy', () => {
  it('renders localized guides and switches cleanly between BS and EN', () => {
    renderAcademy();
    fireEvent.click(screen.getByRole('button', { name: 'set-bs' }));
    expect(screen.getByRole('heading', { name: /Travline Akademija/i })).toBeInTheDocument();
    expect(screen.getByText(/1\. Postavljanje agencije/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'set-en' }));
    expect(screen.getByRole('heading', { name: /Travline Academy/i })).toBeInTheDocument();
    expect(screen.getByText(/1\. Agency Setup, Branding & PDF Templates/i)).toBeInTheDocument();
  });

  it('filters guides by role, search query, and resets empty state', () => {
    renderAcademy();
    fireEvent.click(screen.getByRole('button', { name: 'set-en' }));

    const searchInput = screen.getByPlaceholderText(/Search guides/i);
    fireEvent.change(searchInput, { target: { value: 'PU-YYYY-XXXX' } });
    expect(screen.getByText(/5\. Payments, Payment Receipts/i)).toBeInTheDocument();
    expect(screen.queryByText(/1\. Agency Setup/i)).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'nonexistent-xyz-query' } });
    expect(screen.getByText(/No guides found/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reset filters/i }));
    expect(screen.getByText(/1\. Agency Setup/i)).toBeInTheDocument();
  });

  it('opens article detail view, returns to overview, and asks Travline AI about the guide', () => {
    const openPanel = vi.fn();
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const aiMock = {
      canUseAi: true,
      openPanel,
      sendMessage,
    } as unknown as GlobalAiContextValue;

    renderAcademy(aiMock);
    fireEvent.click(screen.getByRole('button', { name: 'set-en' }));

    fireEvent.click(screen.getByTestId('academy-open-guide-agency-setup'));
    expect(screen.getByRole('heading', { level: 1, name: /1\. Agency Setup/i })).toBeInTheDocument();
    expect(screen.getByText(/Open Settings and enter/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('academy-ask-ai-btn'));
    expect(openPanel).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.stringContaining('1. Agency Setup'));

    fireEvent.click(screen.getByRole('button', { name: /Back to all guides/i }));
    expect(screen.getByRole('heading', { name: /Travline Academy/i })).toBeInTheDocument();
  });
});
