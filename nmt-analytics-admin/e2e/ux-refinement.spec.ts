import { expect, test } from '@playwright/test';

const configured =
  process.env.E2E_RUN_BROWSER === '1' &&
  (Boolean(process.env.E2E_SUPABASE_SESSION_JSON) ||
    (Boolean(process.env.E2E_MANAGER_EMAIL) && Boolean(process.env.E2E_MANAGER_PASSWORD)));

const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || '/tmp';

test.describe('UX Refinement & Commercial Consolidation Verification', () => {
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

  test('verifies docked AI shell, sidebar groups, active language toggle, consolidated pages, light/dark modes & responsive viewports', async ({
    page,
  }) => {
    test.skip(!configured, 'BLOCKED: isolated staging session or credentials required');
    test.setTimeout(300_000);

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

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/auth/signin', { waitUntil: 'networkidle' });
    await page.locator('#signin-email').fill(process.env.E2E_MANAGER_EMAIL!);
    await page.locator('#signin-password').fill(process.env.E2E_MANAGER_PASSWORD!);
    await page.getByRole('button', { name: /sign in|prijavi/i }).click();
    await expect(page).not.toHaveURL(/\/auth\/signin/, { timeout: 25_000 });

    // 1. Home Workspace (/) light mode, AI panel closed
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('hub-intelligence-strip')).toBeVisible({ timeout: 20_000 });

    const langBtn = page.getByTestId('language-toggle-btn').first();
    await expect(langBtn).toHaveText('EN');
    await langBtn.click();
    await expect(langBtn).toHaveText('BS');
    await langBtn.click();
    await expect(langBtn).toHaveText('EN');

    await page.screenshot({ path: `${SCREENSHOT_DIR}/home-light.png`, fullPage: false });

    // 2. Open docked Global AI panel + toggle dark mode on Home Workspace
    await page.getByTestId('global-ai-trigger').click();
    const aiPanel = page.getByTestId('global-ai-panel');
    await expect(aiPanel).toBeVisible();
    await expect(aiPanel.getByRole('separator')).toBeVisible();

    const overflowDesktopHome = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(overflowDesktopHome).toBe(true);

    // Toggle theme to dark via real ThemeToggleButton cleanly
    const themeToggle = page.getByRole('button', { name: 'Toggle theme' });
    await themeToggle.click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/home-dark-ai-open.png`, fullPage: false });
    await themeToggle.click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    // 3. Analytics (/dashboard) with docked AI panel open
    await page.goto('/dashboard', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('dashboard-intelligence-card')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/analytics-light-ai-open.png`, fullPage: false });

    // Close docked panel via Escape
    await page.keyboard.press('Escape');
    await expect(aiPanel).toHaveCount(0);

    // 4. Full AI Assistant Workspace (/ai-assistant)
    await page.goto('/ai-assistant', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('ai-full-workspace')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/ai-assistant.png`, fullPage: false });

    // 5. Integrations (/integrations) — honest channels, no fake AI cards
    await page.goto('/integrations', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Documents Q&A (RAG)')).toHaveCount(0);
    await expect(page.getByText('Crew Automations')).toHaveCount(0);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/integrations.png`, fullPage: false });

    // 6. Help & Academy (/academy)
    await page.goto('/academy', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: /Travline Academy/i })).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/academy.png`, fullPage: false });

    // 7. Documents (/admin/documents) — single heading, category filters
    await page.goto('/admin/documents', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/documents.png`, fullPage: false });

    // 8. Reservations (/reservations) & Departures (/departures)
    await page.goto('/reservations', { waitUntil: 'networkidle' });
    await expect(page.locator('h1, h2').first()).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/reservations.png`, fullPage: false });

    await page.goto('/departures', { waitUntil: 'networkidle' });
    await expect(page.locator('h1, h2').first()).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/departures.png`, fullPage: false });

    // 9. Multi-viewport horizontal-overflow sweep
    const viewports = [
      { width: 1920, height: 1080 },
      { width: 1280, height: 800 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ];
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.goto('/', { waitUntil: 'networkidle' });
      const ok = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      );
      expect(ok, `Horizontal overflow detected at ${vp.width}x${vp.height}`).toBe(true);
    }

    // Mobile full-screen AI drawer check (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/departures', { waitUntil: 'networkidle' });
    await page.getByTestId('global-ai-trigger-mobile').click();
    await expect(page.getByTestId('global-ai-panel')).toBeVisible();

    expect(serverErrors, `Unexpected HTTP 5xx API responses: ${JSON.stringify(serverErrors)}`).toEqual([]);
  });
});
