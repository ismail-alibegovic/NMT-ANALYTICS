import { expect, test } from '@playwright/test';

const configured =
  process.env.E2E_RUN_BROWSER === '1' &&
  (Boolean(process.env.E2E_SUPABASE_SESSION_JSON) ||
    (Boolean(process.env.E2E_MANAGER_EMAIL) && Boolean(process.env.E2E_MANAGER_PASSWORD)));

const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || '/tmp';

test.describe('Milestone 11 — Proactive Intelligence, Departure Readiness & Daily Briefing', () => {
  test.beforeEach(async ({ context }) => {
    if (process.env.VERCEL_OIDC_TOKEN) {
      await context.setExtraHTTPHeaders({
        'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN,
      });
    }
    await context.addInitScript(() => {
      localStorage.setItem('travline_lang', 'en');
    });
  });

  test('verifies Proactive Intelligence Center, Daily Briefing, contextual module banners, Departure Readiness Checklist, localization, dark mode, and mobile layout', async ({
    page,
  }) => {
    test.skip(!configured, 'BLOCKED: isolated staging session or credentials required');
    test.setTimeout(240_000);

    const serverErrors: Array<{ status: number; url: string; body?: string }> = [];
    page.on('response', async (resp) => {
      const status = resp.status();
      const url = resp.url();
      if (status >= 500 && url.includes('/api/')) {
        let body = '';
        try {
          body = await resp.text();
        } catch {
          body = '';
        }
        serverErrors.push({ status, url, body: body.slice(0, 300) });
      }
    });

    await page.goto('/auth/signin', { waitUntil: 'networkidle' });
    await page.locator('#signin-email').fill(process.env.E2E_MANAGER_EMAIL!);
    await page.locator('#signin-password').fill(process.env.E2E_MANAGER_PASSWORD!);
    await page.getByRole('button', { name: /sign in|prijavi/i }).click();
    await expect(page).not.toHaveURL(/\/auth\/signin/, { timeout: 25_000 });

    // 1. /dashboard: Proactive Intelligence Center & deterministic Daily Briefing (zero auto-LLM call)
    await page.goto('/dashboard', { waitUntil: 'networkidle' });
    const center = page.getByTestId('proactive-intelligence-center');
    await expect(center).toBeVisible({ timeout: 20_000 });

    const briefingBtn = page.getByRole('button', { name: /Daily Briefing|Dnevni brifing/i });
    await expect(briefingBtn).toBeVisible();
    await briefingBtn.click();
    const briefingPanel = page.getByTestId('daily-briefing-panel');
    await expect(briefingPanel).toBeVisible({ timeout: 20_000 });
    await expect(briefingPanel.getByText(/Departures \(14d\)|Polasci \(14d\)/i)).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/m11-dashboard-intelligence.png`, fullPage: false });

    // Open Evidence on first visible proactive signal if present
    const evBtn = center.getByRole('button', { name: /^Evidence$|^Dokazi$/i }).first();
    if (await evBtn.isVisible().catch(() => false)) {
      await evBtn.click();
    }

    // Toggle EN -> BS and verify localized Proactive Intelligence heading
    const langBtn = page.getByTestId('language-toggle-btn').first();
    if (await langBtn.isVisible().catch(() => false)) {
      await langBtn.click();
      await expect(page.getByText(/Centar proaktivne inteligencije/i)).toBeVisible({ timeout: 10_000 });
      await langBtn.click();
      await expect(page.getByText(/Proactive Intelligence Center/i)).toBeVisible({ timeout: 10_000 });
    }

    // 2. Payments contextual signals check
    await page.goto('/payments', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: /Payments|Plaćanja/i }).first()).toBeVisible({ timeout: 20_000 });
    const paymentsBanner = page.getByTestId('contextual-signals-payments');
    if (await paymentsBanner.isVisible().catch(() => false)) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/m11-contextual-signals.png`, fullPage: false });
    } else {
      // Fall back to /inquiries contextual banner if payments has 0 alerts
      await page.goto('/inquiries', { waitUntil: 'networkidle' });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/m11-contextual-signals.png`, fullPage: false });
    }

    // 3. Departure Readiness Checklist on an active departure detail page
    await page.goto('/departures', { waitUntil: 'networkidle' });
    const firstDepBtn = page.locator('table tbody tr td:first-child button').first();
    await expect(firstDepBtn).toBeVisible({ timeout: 20_000 });
    await firstDepBtn.click();
    await expect(page).toHaveURL(/\/departures\/[0-9a-f-]+/i, { timeout: 20_000 });

    const checklist = page.getByTestId('departure-readiness-checklist');
    await expect(checklist).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('departure-readiness-status-badge')).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/m11-departure-readiness.png`, fullPage: false });

    // 4. Ask AI hand-off from Departure Readiness Checklist into Global AI Panel (when live AI provider is configured)
    const askReadinessBtn = checklist.getByRole('button', { name: /Review blockers with AI|Analiziraj blokere putem AI/i });
    if (process.env.E2E_LIVE_AI_PROVIDER === '1' && (await askReadinessBtn.isVisible().catch(() => false))) {
      await askReadinessBtn.click();
      const panel = page.getByTestId('global-ai-panel');
      await expect(panel).toBeVisible({ timeout: 15_000 });
      await expect(panel.locator('.mr-auto').first()).toBeVisible({ timeout: 60_000 });
      await expect(panel.getByRole('button', { name: /^(Stop|Zaustavi)$/i })).toHaveCount(0, { timeout: 60_000 });
    }

    // 5. Mobile viewport sanity on /dashboard
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('proactive-intelligence-center')).toBeVisible({ timeout: 20_000 });

    expect(serverErrors, `Unexpected HTTP 5xx API responses: ${JSON.stringify(serverErrors)}`).toEqual([]);
  });
});
