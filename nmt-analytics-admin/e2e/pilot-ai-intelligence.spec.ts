import { expect, test } from '@playwright/test';

const configured =
  process.env.E2E_RUN_BROWSER === '1' &&
  process.env.E2E_LIVE_AI_PROVIDER === '1' &&
  (Boolean(process.env.E2E_SUPABASE_SESSION_JSON) || (Boolean(process.env.E2E_MANAGER_EMAIL) && Boolean(process.env.E2E_MANAGER_PASSWORD)));

test.describe('Travline Intelligence — Live Preview AI & HCNSEC Verification', () => {
  test.beforeEach(async ({ context }) => {
    if (process.env.VERCEL_OIDC_TOKEN) {
      await context.setExtraHTTPHeaders({
        'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN,
      });
    }
    if (process.env.E2E_SUPABASE_SESSION_JSON && process.env.E2E_SUPABASE_STORAGE_KEY) {
      const storageKey = process.env.E2E_SUPABASE_STORAGE_KEY;
      const sessionJson = process.env.E2E_SUPABASE_SESSION_JSON;
      await context.addInitScript(
        ({ key, val }) => {
          localStorage.setItem(key, val);
          try {
            const parsed = JSON.parse(val);
            if (parsed?.access_token) {
              localStorage.setItem('nmt_auth_token', parsed.access_token);
            }
          } catch {
            // ignore
          }
          localStorage.setItem('travline_lang', 'en');
        },
        { key: storageKey, val: sessionJson },
      );
    } else {
      await context.addInitScript(() => {
        localStorage.setItem('travline_lang', 'en');
      });
    }
  });

  test('verifies HCNSEC provider test, model discovery, playground, grounded AI chat, package draft execution, and executive signals', async ({ page }) => {
    test.skip(!configured, 'BLOCKED: live external AI provider (HCNSEC) required (set E2E_LIVE_AI_PROVIDER=1)');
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

    if (!process.env.E2E_SUPABASE_SESSION_JSON) {
      await page.goto('/auth/signin', { waitUntil: 'networkidle' });
      await page.locator('#signin-email').fill(process.env.E2E_MANAGER_EMAIL!);
      await page.locator('#signin-password').fill(process.env.E2E_MANAGER_PASSWORD!);
      await page.getByRole('button', { name: /sign in|prijavi/i }).click();
      await expect(page).not.toHaveURL(/\/auth\/signin/, { timeout: 25_000 });
    }

    // 1. Open /settings/ai and verify HCNSEC provider
    await page.goto('/settings/ai', { waitUntil: 'networkidle' });
    await expect(page.getByText('HCNSEC AI Models').first()).toBeVisible({ timeout: 20_000 });

    // 2. Fetch Available Models -> Model Catalog
    const fetchBtn = page.getByRole('button', { name: /Fetch Available Models|Preuzmi modele/i }).first();
    await fetchBtn.click();
    const catalogSearch = page.getByPlaceholder('DeepSeek, Qwen, gpt-4o...');
    await expect(catalogSearch).toBeVisible({ timeout: 45_000 });

    // Search catalog & switch Default Chat + Default Tools to an active HCNSEC chat model
    await catalogSearch.fill('sensenova-6.8-flash-lite');
    const firstRow = page.locator('table tbody tr').first();
    await expect(firstRow).toBeVisible({ timeout: 15_000 });
    const setDefaultChatBtn = firstRow.getByRole('button', { name: /Default Chat|Zadani za Chat/i });
    if (await setDefaultChatBtn.isVisible().catch(() => false)) {
      await setDefaultChatBtn.click();
      await expect(firstRow.getByText(/Chat Default|Zadani Chat/i)).toBeVisible({ timeout: 15_000 });
    }
    const setDefaultToolsBtn = firstRow.getByRole('button', { name: /Default Tools|Zadani za Alate/i });
    if (await setDefaultToolsBtn.isVisible().catch(() => false)) {
      await setDefaultToolsBtn.click();
      await expect(firstRow.getByText(/Tools Default|Zadani Alati/i)).toBeVisible({ timeout: 15_000 });
    }
    await catalogSearch.fill('');

    // 3. Test Connection on Providers tab
    await page.getByRole('button', { name: /^Providers$|^Provajderi$/i }).click();
    const testBtn = page.getByRole('button', { name: /Test Connection|Testiraj vezu/i }).first();
    await testBtn.click();
    await expect(page.getByText(/OK \(\d+ms\)/i).first()).toBeVisible({ timeout: 55_000 });

    // 4. Developer Playground live prompt (streaming SSE enabled by default)
    await page.getByRole('button', { name: /Developer Playground/i }).click();
    const pgInput = page.getByPlaceholder('Send a synthetic test prompt...');
    await expect(pgInput).toBeVisible();
    await pgInput.fill('Reply with the word: TRAVLINE_PLAYGROUND_OK');
    await page.getByRole('button', { name: 'Run' }).click();
    await expect(page.getByText(/TRAVLINE_PLAYGROUND_OK/i).first()).toBeVisible({ timeout: 55_000 });

    // 5. Open Travline AI Assistant via Sidebar & verify redesigned workspace (no manual drafts dropdown)
    const sidebarAiLink = page.locator('a[href="/ai-assistant"]').first();
    await expect(sidebarAiLink).toBeVisible();
    await sidebarAiLink.click();
    await expect(page).toHaveURL(/\/ai-assistant$/);
    await expect(page.getByTestId('ai-full-workspace')).toBeVisible();
    await expect(page.getByRole('combobox', { name: /Action type|Tip akcije/i })).toHaveCount(0);

    // 6. Ask a real grounded business question and verify safe Markdown + no raw <think> or Diagnostics clutter by default
    const chatInput = page.getByPlaceholder(/Ask a question or describe an action|Postavite pitanje ili opišite radnju/i);
    await chatInput.fill('What are our upcoming departures and available seat capacities?');
    await page.getByRole('button', { name: /^(Send|Pošalji)$/i }).click();
    const chatThread = page.getByTestId('ai-conversation-thread');
    await expect(chatThread.locator('.mr-auto').first()).toBeVisible({ timeout: 60_000 });

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('<think>');
    await expect(page.locator('[data-testid="ai-diagnostics-meta"]')).toHaveCount(0);

    // 7. Request Dubrovnik Package Draft directly in unified chat -> inline editable ProposalCard
    const uniqueSuffix = Date.now().toString().slice(-4);
    await chatInput.fill(
      'Create a package draft for Dubrovnik from 2026-12-30 to 2027-01-05, price 299 BAM, flight transport, 30 max participants.',
    );
    await page.getByRole('button', { name: /^(Send|Pošalji)$/i }).click();

    const confirmBtn = chatThread.getByRole('button', { name: /Confirm & Execute|Potvrdi i izvrši/i }).first();
    await expect(confirmBtn).toBeVisible({ timeout: 60_000 });

    // Confirm durationDays calculated from 2026-12-30..2027-01-05 (6 days) & Package Name input present
    const durationField = chatThread.getByLabel(/Duration \(Days\)|Trajanje \(dana\)/i).first();
    await expect(durationField).toHaveValue('6');
    const nameField = chatThread.getByLabel(/Package Name|Naziv paketa/i).first();
    await expect(nameField).not.toHaveValue('');

    // Conversationally update price & maxParticipants without spawning a duplicate card
    await chatInput.fill('Change base price to 349 BAM and make max participants 40.');
    await page.getByRole('button', { name: /^(Send|Pošalji)$/i }).click();
    await expect(chatThread.getByRole('button', { name: /Confirm & Execute|Potvrdi i izvrši/i })).toHaveCount(1, { timeout: 60_000 });
    await expect(chatThread.getByLabel(/Base Price|Osnovna cijena/i).first()).toHaveValue('349', { timeout: 60_000 });

    // Clearing a required field disables Confirm & Execute; filling unique E2E name enables it
    await nameField.fill('');
    await expect(confirmBtn).toBeDisabled();
    await nameField.fill(`Dubrovnik NYE E2E ${uniqueSuffix}`);
    await expect(confirmBtn).toBeEnabled();

    let createdPackageId: string | null = null;
    try {
      // Confirm & Execute the draft
      const [execResp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/api/ai/proposals/') && r.url().endsWith('/confirm') && r.request().method() === 'POST',
          { timeout: 30_000 },
        ),
        confirmBtn.click(),
      ]);
      const execJson = await execResp.json().catch(() => null);
      if (execJson?.result?.entityId && typeof execJson.result.entityId === 'string') {
        createdPackageId = execJson.result.entityId;
      }

      const openLink = chatThread.getByRole('link', { name: /Open created record|Otvori kreirani zapis/i }).first();
      await expect(openLink).toBeVisible({ timeout: 30_000 });
      const href = await openLink.getAttribute('href');
      expect(href).toMatch(/^\/packages\/[0-9a-f-]+/i);
      if (!createdPackageId && href) {
        const match = href.match(/^\/packages\/([0-9a-f-]+)/i);
        if (match) createdPackageId = match[1];
      }

      await openLink.click();
      await expect(page).toHaveURL(new RegExp(href!.replace(/\//g, '\\/')));
      await expect(page.getByText(new RegExp(`Dubrovnik NYE E2E ${uniqueSuffix}`, 'i')).first()).toBeVisible({ timeout: 15_000 });

      // 8. Check /dashboard Travline Intelligence & Executive Signals
      await page.goto('/dashboard', { waitUntil: 'networkidle' });
      await expect(page.getByTestId('dashboard-intelligence-card')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/Proactive Intelligence Center|Executive & Operational Signals/i).first()).toBeVisible({ timeout: 15_000 });

      expect(serverErrors, `Unexpected HTTP 5xx API responses: ${JSON.stringify(serverErrors)}`).toEqual([]);
    } finally {
      const baseUrl = process.env.E2E_BASE_URL || page.url() || '';
      const isSafeStaging =
        baseUrl.includes('vercel.app') || baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1');
      if (isSafeStaging && !baseUrl.includes('app.travline')) {
        if (createdPackageId) {
          const token = await page.evaluate(() => localStorage.getItem('nmt_auth_token') || '').catch(() => '');
          await page.request
            .delete(`/api/packages/${createdPackageId}`, {
              headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(process.env.VERCEL_OIDC_TOKEN
                  ? { 'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN }
                  : {}),
              },
            })
            .catch(() => undefined);
        }
      }
    }
  });
});
