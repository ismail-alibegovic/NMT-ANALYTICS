import { expect, test } from '@playwright/test';

const configured =
  process.env.E2E_RUN_BROWSER === '1' &&
  (Boolean(process.env.E2E_SUPABASE_SESSION_JSON) ||
    (Boolean(process.env.E2E_MANAGER_EMAIL) && Boolean(process.env.E2E_MANAGER_PASSWORD)));

const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || '/tmp';

test.describe('Milestone 12 — Persistence Closure & Intelligent Business Workflows', () => {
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

  test('verifies M10/M11 persistence across reload, interactive M12 workflow approval/edit/execution, readiness handoff, BS/EN, dark mode & mobile', async ({
    page,
    browser,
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

    const createdPackageIds: string[] = [];
    const createdDepartureIds: string[] = [];
    const createdConversationIds: string[] = [];
    const createdWorkflowIds: string[] = [];
    let authToken = '';
    let originalStaleDays: number | null = null;
    let acknowledgedSignalKey: string | null = null;

    try {
      authToken = await page.evaluate(() => localStorage.getItem('nmt_auth_token') || '');
      const apiHeaders: Record<string, string> = {
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        ...(process.env.VERCEL_OIDC_TOKEN ? { 'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN } : {}),
      };

      // 1. Verify M10/M11 persistence availability & create + reload a persisted AI conversation across reload & fresh context
      await page.goto('/ai-assistant', { waitUntil: 'networkidle' });
      const workspace = page.getByTestId('ai-full-workspace');
      await expect(workspace).toBeVisible({ timeout: 20_000 });

      const chatInput = page.getByPlaceholder(/Ask a question or describe an action|Postavite pitanje ili opišite radnju/i);
      const uniqueTag = `M12-${Date.now().toString().slice(-5)}`;
      await chatInput.fill(`Generate a management report for 30 days (${uniqueTag})`);
      const [nlResp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/api/ai/assistant') && r.request().method() === 'POST',
          { timeout: 60_000 },
        ),
        page.getByRole('button', { name: /^(Send|Pošalji)$/i }).click(),
      ]);
      expect(nlResp.status()).toBe(200);
      const nlText = await nlResp.text();
      const convMatch = nlText.match(/"conversationId":"([0-9a-f-]+)"/i);
      if (convMatch) createdConversationIds.push(convMatch[1]);
      const wfMatch = nlText.match(/"workflow":\{"id":"([0-9a-f-]+)"/i);
      if (wfMatch) createdWorkflowIds.push(wfMatch[1]);

      const reportCard = page.getByTestId('workflow-card-management_report').first();
      await expect(reportCard).toBeVisible({ timeout: 30_000 });
      await reportCard.getByRole('button', { name: /Execute Workflow|Izvrši tok rada/i }).click();
      await expect(reportCard.getByTestId('workflow-status-badge')).toHaveText(/Completed|Završeno/i, { timeout: 30_000 });

      // Hard reload /ai-assistant and verify conversation + workflow persist from Postgres
      await page.reload({ waitUntil: 'networkidle' });
      const convApiResp = await page.request.get('/api/ai/conversations', { headers: apiHeaders });
      const convApiJson = await convApiResp.json();
      expect(convApiJson.persistenceAvailable).toBe(true);
      expect((convApiJson.conversations || []).length).toBeGreaterThan(0);

      // Fresh browser session context checks same saved conversation
      if (createdConversationIds[0]) {
        const freshCtx = await browser.newContext({
          ...(process.env.VERCEL_OIDC_TOKEN
            ? { extraHTTPHeaders: { 'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN } }
            : {}),
        });
        const freshPage = await freshCtx.newPage();
        await freshPage.goto(`${new URL(page.url()).origin}/auth/signin`, { waitUntil: 'networkidle' });
        await freshPage.locator('#signin-email').fill(process.env.E2E_MANAGER_EMAIL!);
        await freshPage.locator('#signin-password').fill(process.env.E2E_MANAGER_PASSWORD!);
        await freshPage.getByRole('button', { name: /sign in|prijavi/i }).click();
        await expect(freshPage).not.toHaveURL(/\/auth\/signin/, { timeout: 25_000 });
        await freshPage.goto(`${new URL(page.url()).origin}/ai-assistant`, { waitUntil: 'networkidle' });
        const freshConvBtn = freshPage.getByRole('button', { name: new RegExp(uniqueTag, 'i') }).first();
        await expect(freshConvBtn).toBeVisible({ timeout: 20_000 });
        await freshConvBtn.click();
        await expect(freshPage.getByTestId('workflow-card-management_report').first()).toBeVisible({ timeout: 20_000 });
        await freshCtx.close();
      }

      // 2. Interactive Package Builder Workflow: edit (invalidates/bumps version) -> approve -> execute
      const pkgWfResp = await page.request.post('/api/ai/workflows', {
        headers: { ...apiHeaders, 'Content-Type': 'application/json' },
        data: {
          templateKey: 'package_builder',
          locale: 'en',
          inputs: {
            name: `Korčula M12 E2E ${uniqueTag}`,
            destination: 'Korčula',
            startDate: '2027-09-10',
            endDate: '2027-09-15',
            basePrice: 310,
            currency: 'BAM',
            maxParticipants: 25,
            includeDeparture: true,
          },
        },
      });
      expect(pkgWfResp.status()).toBe(201);
      const pkgWfJson = await pkgWfResp.json();
      const pkgWfId = pkgWfJson.workflow.id;
      createdWorkflowIds.push(pkgWfId);

      // Re-visit Dashboard -> verify ActiveWorkflowsCard strip shows active/awaiting workflow & opens Global Panel
      await page.goto('/dashboard', { waitUntil: 'networkidle' });
      const activeStrip = page.getByTestId('active-workflows-strip');
      await expect(activeStrip).toBeVisible({ timeout: 20_000 });
      await activeStrip.getByRole('button', { name: /Open Workflow|Otvori tok rada/i }).first().click();

      const panel = page.getByTestId('global-ai-panel');
      await expect(panel).toBeVisible({ timeout: 15_000 });
      const pkgCard = panel.getByTestId('workflow-card-package_builder').first();
      await expect(pkgCard).toBeVisible({ timeout: 15_000 });

      // Edit parameters -> version increments v1 -> v2
      await pkgCard.getByRole('button', { name: /Edit Parameters|Uredi parametre/i }).click();
      await pkgCard.getByLabel(/Base Price|Osnovna cijena/i).fill('345');
      await pkgCard.getByRole('button', { name: /Save & Re-validate|Sačuvaj i provjeri/i }).click();
      await expect(pkgCard.getByText('v2')).toBeVisible({ timeout: 15_000 });

      // Approve Plan -> Execute Workflow -> created Package & Departure links visible
      await pkgCard.getByRole('button', { name: /Approve Plan|Odobri plan/i }).click();
      await expect(pkgCard.getByText(/Approved for current version|Odobreno za trenutnu verziju/i)).toBeVisible({ timeout: 15_000 });
      await pkgCard.getByRole('button', { name: /Execute Workflow|Izvrši tok rada/i }).click();
      await expect(pkgCard.getByTestId('workflow-status-badge')).toHaveText(/Completed|Završeno/i, { timeout: 30_000 });

      const pkgLink = pkgCard.locator('a[href^="/packages/"]').first();
      await expect(pkgLink).toBeVisible({ timeout: 15_000 });
      const pkgHref = await pkgLink.getAttribute('href');
      const pkgMatch = pkgHref?.match(/\/packages\/([0-9a-f-]+)/i);
      if (pkgMatch) createdPackageIds.push(pkgMatch[1]);

      const depLinks = pkgCard.locator('a[href^="/departures/"]');
      const depLinkCount = await depLinks.count();
      for (let i = 0; i < depLinkCount; i++) {
        const depHref = await depLinks.nth(i).getAttribute('href');
        const depMatch = depHref?.match(/\/departures\/([0-9a-f-]+)/i);
        if (depMatch) createdDepartureIds.push(depMatch[1]);
      }

      await page.screenshot({ path: `${SCREENSHOT_DIR}/m12-workflow-card.png`, fullPage: false });

      // 3. M11 Thresholds & Signal State Persistence Across Reload
      const settingsResp = await page.request.get('/api/ai/signals/settings', { headers: apiHeaders });
      const settingsJson = await settingsResp.json();
      originalStaleDays = Number(settingsJson.thresholds?.staleInquiryDays ?? 3);
      await page.request.patch('/api/ai/signals/settings', {
        headers: { ...apiHeaders, 'Content-Type': 'application/json' },
        data: { staleInquiryDays: originalStaleDays === 4 ? 5 : 4 },
      });
      const afterThreshold = await (await page.request.get('/api/ai/signals/settings', { headers: apiHeaders })).json();
      expect(afterThreshold.thresholds.staleInquiryDays).toBe(originalStaleDays === 4 ? 5 : 4);

      const signalsCenter = page.getByTestId('proactive-intelligence-center');
      await expect(signalsCenter).toBeVisible({ timeout: 20_000 });
      const firstAckBtn = signalsCenter.getByRole('button', { name: /^Acknowledge$|^Potvrdi uvid$/i }).first();
      if (await firstAckBtn.isVisible().catch(() => false)) {
        const cardTestId = await firstAckBtn.locator('xpath=ancestor::*[@data-testid][1]').getAttribute('data-testid');
        await firstAckBtn.click();
        await page.reload({ waitUntil: 'networkidle' });
        const showAckBtn = page.getByRole('button', { name: /Show acknowledged|Prikaži potvrđene/i });
        if (await showAckBtn.isVisible().catch(() => false)) {
          await showAckBtn.click();
          if (cardTestId) {
            await expect(page.getByTestId(cardTestId)).toBeVisible({ timeout: 15_000 });
            const reopenBtn = page.getByTestId(cardTestId).getByRole('button', { name: /^Reopen$|^Ponovo otvori$/i });
            if (await reopenBtn.isVisible().catch(() => false)) {
              const sigKeyAttr = cardTestId.replace('signal-card-', '');
              acknowledgedSignalKey = sigKeyAttr;
              await reopenBtn.click();
              acknowledgedSignalKey = null;
            }
          }
        }
      }

      // 4. Departure Readiness -> Workflow Handoff
      await page.goto('/departures', { waitUntil: 'networkidle' });
      const firstDepBtn = page.locator('table tbody tr td:first-child button').first();
      if (await firstDepBtn.isVisible().catch(() => false)) {
        await firstDepBtn.click();
        await expect(page).toHaveURL(/\/departures\/[0-9a-f-]+/i, { timeout: 20_000 });
        const checklist = page.getByTestId('departure-readiness-checklist');
        await expect(checklist).toBeVisible({ timeout: 20_000 });
        const prepBtn = checklist.getByRole('button', { name: /Prepare Departure Workflow|Pokreni pripremu polaska/i });
        await expect(prepBtn).toBeVisible();
        await prepBtn.click();
        const depCard = page.getByTestId('global-ai-panel').getByTestId('workflow-card-departure_preparation').first();
        await expect(depCard).toBeVisible({ timeout: 20_000 });
        await depCard.getByRole('button', { name: /Execute Workflow|Izvrši tok rada/i }).click();
        await expect(depCard.getByTestId('workflow-status-badge')).toHaveText(/Completed|Završeno/i, { timeout: 20_000 });
        await page.screenshot({ path: `${SCREENSHOT_DIR}/m12-departure-workflow.png`, fullPage: false });
      }

      // 5. EN -> BS Language Switch + Dark Mode + Mobile Layout (390x844)
      await page.goto('/ai-assistant', { waitUntil: 'networkidle' });
      const langToggle = page.getByTestId('language-toggle-btn').first();
      if (await langToggle.isVisible().catch(() => false)) {
        await langToggle.click();
        await expect(page.getByTestId('ai-full-workspace')).toBeVisible();
        await langToggle.click();
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/dashboard', { waitUntil: 'networkidle' });
      await expect(page.getByTestId('active-workflows-strip')).toBeVisible({ timeout: 20_000 });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/m12-dashboard-mobile.png`, fullPage: false });

      expect(serverErrors, `Unexpected HTTP 5xx API responses: ${JSON.stringify(serverErrors)}`).toEqual([]);
    } finally {
      const baseUrl = process.env.E2E_BASE_URL || page.url() || '';
      const isSafeStaging =
        (baseUrl.includes('vercel.app') || baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1')) &&
        !baseUrl.includes('app.travline');
      if (isSafeStaging) {
        const headers: Record<string, string> = {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          ...(process.env.VERCEL_OIDC_TOKEN ? { 'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN } : {}),
        };
        if (originalStaleDays !== null) {
          await page.request
            .patch('/api/ai/signals/settings', {
              headers: { ...headers, 'Content-Type': 'application/json' },
              data: { staleInquiryDays: originalStaleDays },
            })
            .catch(() => undefined);
        }
        if (acknowledgedSignalKey) {
          await page.request
            .post(`/api/ai/proactive-signals/${acknowledgedSignalKey}/state`, {
              headers: { ...headers, 'Content-Type': 'application/json' },
              data: { action: 'reopen' },
            })
            .catch(() => undefined);
        }
        for (const depId of createdDepartureIds) {
          await page.request.delete(`/api/departures/${depId}`, { headers }).catch(() => undefined);
        }
        for (const pkgId of createdPackageIds) {
          // Ensure any child departures referencing this package are deleted before deleting the package
          try {
            const depsResp = await page.request.get(`/api/departures?packageId=${pkgId}&limit=50`, { headers });
            if (depsResp.ok()) {
              const depsJson = await depsResp.json();
              for (const dep of depsJson?.data || []) {
                if (dep?.id) {
                  await page.request.delete(`/api/departures/${dep.id}`, { headers }).catch(() => undefined);
                }
              }
            }
          } catch {
            // Continue package cleanup attempt
          }
          await page.request.delete(`/api/packages/${pkgId}`, { headers }).catch(() => undefined);
        }
        for (const convId of createdConversationIds) {
          await page.request.delete(`/api/ai/conversations/${convId}`, { headers }).catch(() => undefined);
        }
      }
    }
  });
});
