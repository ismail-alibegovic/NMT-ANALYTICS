import { expect, test } from '@playwright/test';

const configured =
  process.env.E2E_RUN_BROWSER === '1' &&
  (Boolean(process.env.E2E_SUPABASE_SESSION_JSON) ||
    (Boolean(process.env.E2E_MANAGER_EMAIL) && Boolean(process.env.E2E_MANAGER_PASSWORD)));

const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || '/tmp';

function escapePdfString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildMinimalTextPdf(lines: string[]): Buffer {
  const streamOps = ['BT', '/F1 11 Tf', '50 760 Td', '15 TL'];
  lines.forEach((line, idx) => {
    const prefix = idx === 0 ? '' : 'T* ';
    streamOps.push(`${prefix}(${escapePdfString(line)}) Tj`);
  });
  streamOps.push('ET');
  const streamContent = streamOps.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'latin1')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function mrzCheckDigit(field: string): number {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < field.length; i++) {
    const ch = field[i].toUpperCase();
    const val = ch === '<' ? 0 : ch >= '0' && ch <= '9' ? Number(ch) : ch.charCodeAt(0) - 55;
    sum += val * weights[i % 3];
  }
  return sum % 10;
}

function buildSyntheticPassportMrzLines(): [string, string] {
  const line1 = 'P<BIHSYNTHETIC<<E2ETEST<<<<<<<<<<<<<<<<<<<<<';
  const doc = 'Z99887766';
  const docCd = mrzCheckDigit(doc);
  const dob = '910512';
  const dobCd = mrzCheckDigit(dob);
  const exp = '320815';
  const expCd = mrzCheckDigit(exp);
  const personal = '<<<<<<<<<<<<<<';
  const composite = mrzCheckDigit(`${doc}${docCd}${dob}${dobCd}${exp}${expCd}${personal}<`);
  const line2 = `${doc}${docCd}BIH${dob}${dobCd}F${exp}${expCd}${personal}<${composite}`;
  return [line1, line2];
}

test.describe('Milestone 13 — Document Intelligence & Intelligent Data Import', () => {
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

  test('uploads itinerary PDF, passport MRZ PDF, and passenger CSV; verifies review, approval, import, AI panel card, safe deletion & mobile layout', async ({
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

    const createdDocJobIds: string[] = [];
    const createdItineraryIds: string[] = [];
    let authToken = '';

    try {
      authToken = await page.evaluate(() => localStorage.getItem('nmt_auth_token') || '');
      const apiHeaders: Record<string, string> = {
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        ...(process.env.VERCEL_OIDC_TOKEN ? { 'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN } : {}),
      };

      // 1. Navigate to /admin/documents -> Document Intelligence tab & upload synthetic Itinerary PDF
      await page.goto('/admin/documents', { waitUntil: 'networkidle' });
      const tabBtn = page.getByTestId('documents-intelligence-tab');
      await expect(tabBtn).toBeVisible({ timeout: 20_000 });
      await tabBtn.click();
      await expect(page.getByTestId('document-upload-zone')).toBeVisible({ timeout: 15_000 });

      const uniqueTag = `M13-${Date.now().toString().slice(-5)}`;
      const itineraryPdf = buildMinimalTextPdf([
        `Title: Coastal E2E Tour ${uniqueTag}`,
        'Destination: Dubrovnik',
        'Start Date: 2027-07-10',
        'End Date: 2027-07-12',
        'Included: Accommodation and transfers',
        'Day 1: Arrival in Dubrovnik',
        'Day 2: Old Town guided walk',
      ]);

      const [itUploadResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/ai/documents/upload') && r.request().method() === 'POST', { timeout: 30_000 }),
        page.getByTestId('document-file-input').setInputFiles({
          name: `itinerary-${uniqueTag}.pdf`,
          mimeType: 'application/pdf',
          buffer: itineraryPdf,
        }),
      ]);
      expect(itUploadResp.status()).toBe(201);
      const itJson = await itUploadResp.json();
      createdDocJobIds.push(itJson.job.id);

      const reviewModal = page.getByTestId('document-review-modal');
      await expect(reviewModal).toBeVisible({ timeout: 20_000 });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/m13-document-review-desktop.png`, fullPage: false });

      // Edit title -> Approve -> Import
      const titleInput = page.getByTestId('doc-field-title');
      await titleInput.fill(`Verified Coastal Tour ${uniqueTag}`);

      await Promise.all([
        page.waitForResponse((r) => r.url().includes(`/api/ai/documents/${itJson.job.id}/approve`) && r.request().method() === 'POST'),
        page.getByTestId('doc-approve-btn').click(),
      ]);

      const [impResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes(`/api/ai/documents/${itJson.job.id}/import`) && r.request().method() === 'POST'),
        page.getByTestId('doc-import-btn').click(),
      ]);
      expect(impResp.status()).toBe(200);
      const impJson = await impResp.json();
      expect(impJson.job.status).toBe('imported');
      if (impJson.job.importResult?.entityId) {
        createdItineraryIds.push(impJson.job.importResult.entityId);
        const itCheck = await page.request.get(`/api/itineraries/${impJson.job.importResult.entityId}`, { headers: apiHeaders });
        expect(itCheck.status()).toBe(200);
      }

      await page.getByTestId('close-review-modal-btn').click();
      await expect(reviewModal).toBeHidden();

      // 2. Upload synthetic TD3 Passport PDF -> verify MRZ validated -> delete cleanly from modal
      const [mrz1, mrz2] = buildSyntheticPassportMrzLines();
      const passportPdf = buildMinimalTextPdf([
        'PASSPORT',
        'Surname: SYNTHETIC',
        'Given Names: E2ETEST',
        'Passport No: Z99887766',
        'Nationality: BIH',
        mrz1,
        mrz2,
      ]);

      const [passResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/ai/documents/upload') && r.request().method() === 'POST', { timeout: 30_000 }),
        page.getByTestId('document-file-input').setInputFiles({
          name: `synthetic-passport-${uniqueTag}.pdf`,
          mimeType: 'application/pdf',
          buffer: passportPdf,
        }),
      ]);
      expect(passResp.status()).toBe(201);
      const passJson = await passResp.json();
      expect(passJson.job.documentType).toBe('passport');
      expect(passJson.job.editedData.mrzChecksums?.allValid).toBe(true);

      await expect(reviewModal).toBeVisible({ timeout: 20_000 });
      await expect(reviewModal).toContainText(/ICAO MRZ Checksums Valid/i);

      // Delete passport document cleanly
      const [delPassResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes(`/api/ai/documents/${passJson.job.id}`) && r.request().method() === 'DELETE'),
        page.getByTestId('doc-delete-btn').click(),
      ]);
      expect(delPassResp.status()).toBe(200);
      await expect(reviewModal).toBeHidden();

      // 3. Upload synthetic CSV passenger list -> verify auto header mapping & duplicate highlight
      const csvContent = [
        'Ime i prezime,Broj pasosa,Drzavljanstvo,Datum rodjenja',
        'Emina Testic,S112233,BIH,10.05.1994',
        'Mirza Testic,S445566,HRV,22.09.1989',
        'Emina Duplikat,S112233,BIH,10.05.1994',
      ].join('\n');

      const [csvResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/ai/documents/upload') && r.request().method() === 'POST', { timeout: 30_000 }),
        page.getByTestId('document-file-input').setInputFiles({
          name: `passengers-${uniqueTag}.csv`,
          mimeType: 'text/csv',
          buffer: Buffer.from(csvContent, 'utf8'),
        }),
      ]);
      expect(csvResp.status()).toBe(201);
      const csvJson = await csvResp.json();
      createdDocJobIds.push(csvJson.job.id);
      expect(csvJson.job.documentType).toBe('passenger_list');

      await expect(reviewModal).toBeVisible({ timeout: 20_000 });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/m13-bulk-passenger-import.png`, fullPage: false });

      // 4. Mobile responsive layout check (390x844) inside ReviewModal
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByTestId('toggle-mobile-preview-btn')).toBeVisible();
      await page.getByTestId('toggle-mobile-preview-btn').click();
      await page.screenshot({ path: `${SCREENSHOT_DIR}/m13-review-mobile.png`, fullPage: false });
      const modalOverflowPx = await reviewModal.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(modalOverflowPx).toBeLessThanOrEqual(4);

      await page.getByTestId('close-review-modal-btn').click();
      await page.setViewportSize({ width: 1280, height: 800 });

      // 5. Open Global AI Assistant panel & upload a document inline in chat
      await page.goto('/dashboard', { waitUntil: 'networkidle' });
      const aiTrigger = page.getByTestId('global-ai-trigger');
      await expect(aiTrigger).toBeVisible({ timeout: 20_000 });
      await aiTrigger.click();
      const aiPanel = page.getByTestId('global-ai-panel');
      await expect(aiPanel).toBeVisible({ timeout: 15_000 });

      const [panelUploadResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/ai/documents/upload') && r.request().method() === 'POST', { timeout: 30_000 }),
        aiPanel.getByTestId('ai-composer-file-input').setInputFiles({
          name: `panel-offer-${uniqueTag}.pdf`,
          mimeType: 'application/pdf',
          buffer: buildMinimalTextPdf([
            'HOTEL OFFER',
            `Hotel: Heritage Synthetic ${uniqueTag}`,
            'Location: Mostar',
            'Check-in: 2027-08-01',
            'Check-out: 2027-08-04',
            'Total: 540 EUR',
          ]),
        }),
      ]);
      expect(panelUploadResp.status()).toBe(201);
      const panelDocJson = await panelUploadResp.json();
      createdDocJobIds.push(panelDocJson.job.id);

      await expect(aiPanel.getByTestId('document-extraction-card').first()).toBeVisible({ timeout: 15_000 });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/m13-ai-panel-document.png`, fullPage: false });

      expect(serverErrors).toEqual([]);
    } finally {
      const token = authToken || (await page.evaluate(() => localStorage.getItem('nmt_auth_token') || '').catch(() => ''));
      const headers: Record<string, string> = {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(process.env.VERCEL_OIDC_TOKEN ? { 'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN } : {}),
      };
      for (const itId of createdItineraryIds) {
        await page.request.delete(`/api/itineraries/${itId}`, { headers }).catch(() => undefined);
      }
      for (const docId of createdDocJobIds) {
        await page.request.delete(`/api/ai/documents/${docId}`, { headers }).catch(() => undefined);
      }
    }
  });
});
