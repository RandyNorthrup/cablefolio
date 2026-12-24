// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { createRoom, expectAccessible, followCrumb, openPart } from './ui.ts';

// Journey 4 of the brief: from a client page, open the HTML report and
// download its PDF. Miniflare 5.20261203 runs the Browser Rendering binding
// locally by launching Chrome, so the dev server renders the PDF as
// production does. The "not available" answer for a Worker without the
// binding is covered by the Worker tests (vitest.config.ts moves the binding
// away there).

const HTTP_OK = 200;
const PDF_MAGIC = '%PDF-';

test.describe('reports', () => {
  test('a client page offers the HTML report and the PDF download', async ({ page }, testInfo) => {
    const clientName = `E2E report ${testInfo.project.name}-${String(Date.now())}`;
    await signIn(page);
    await createRoom(page, clientName);
    await followCrumb(page, clientName);
    await expect(page.getByRole('heading', { level: 1, name: clientName })).toBeVisible();
    const main = page.getByRole('main');
    await openPart(page, 'Reports');
    await expectAccessible(page);

    const view = main.getByRole('link', { name: 'View report' });
    const href = await view.getAttribute('href');
    expect(href).toMatch(/^\/api\/clients\/[0-9a-f-]+\/report$/u);
    const report = await page.request.get(href ?? '');
    expect(report.status()).toBe(HTTP_OK);
    expect(report.headers()['content-type']).toContain('text/html');
    const html = await report.text();
    expect(html).toContain(clientName);
    expect(html).toContain('Clinic');
    expect(html).toContain('Server closet');
    expect(html).not.toContain('<script');

    const pdfHref = await main.getByRole('link', { name: 'Download PDF' }).getAttribute('href');
    expect(pdfHref).toBe(`${href ?? ''}.pdf`);
    const pdf = await page.request.get(pdfHref ?? '');
    expect(pdf.status()).toBe(HTTP_OK);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    const bytes = await pdf.body();
    expect(bytes.subarray(0, PDF_MAGIC.length).toString('latin1')).toBe(PDF_MAGIC);
  });
});
