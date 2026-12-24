// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { type PdfBrowser, renderPdf } from './pdf.ts';

const HTML = '<!doctype html><html><body><p>Report</p></body></html>';
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 fake');

function silence(): void {
  // Keeps expected renderer failures out of the test output.
}

/** The structured log entry written by the n-th call to a console spy. */
function loggedLine(spy: MockInstance<typeof console.error>, call = 0): Record<string, unknown> {
  return JSON.parse(spy.mock.calls[call]?.[0] as string) as Record<string, unknown>;
}

function pdfText(outcome: Awaited<ReturnType<typeof renderPdf>>): string {
  return outcome.ok ? new TextDecoder().decode(outcome.pdf) : `not ok: ${outcome.message}`;
}

function browserAnswering(response: Response | Error): {
  browser: PdfBrowser;
  quickAction: ReturnType<typeof vi.fn>;
} {
  const quickAction = vi.fn(async () =>
    response instanceof Error ? await Promise.reject(response) : await Promise.resolve(response),
  );
  return { browser: { quickAction }, quickAction };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('renderPdf', () => {
  it('asks for a print-media, script-free letter PDF of the given HTML and returns the bytes', async () => {
    const { browser, quickAction } = browserAnswering(
      new Response(PDF_BYTES, {
        status: HTTP_STATUS.OK,
        headers: { 'Content-Type': 'application/pdf' },
      }),
    );
    const outcome = await renderPdf(browser, HTML);
    expect(outcome.ok).toBe(true);
    expect(pdfText(outcome)).toMatch(/^%PDF/u);
    expect(quickAction).toHaveBeenCalledWith(
      'pdf',
      expect.objectContaining({
        html: HTML,
        emulateMediaType: 'print',
        setJavaScriptEnabled: false,
        pdfOptions: expect.objectContaining({ format: 'letter', printBackground: true }),
      }),
    );
  });

  it('maps the daily quota (429) to an explicit, readable outcome', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(silence);
    const { browser } = browserAnswering(
      Response.json(
        { success: false, errors: [{ message: 'Rate limit exceeded' }] },
        { status: HTTP_STATUS.TOO_MANY_REQUESTS },
      ),
    );
    const outcome = await renderPdf(browser, HTML);
    expect(outcome).toMatchObject({
      ok: false,
      status: HTTP_STATUS.TOO_MANY_REQUESTS,
      code: API_ERROR.QUOTA_EXCEEDED,
      message: expect.stringMatching(/renderer is busy/u) as string,
    });
    expect(loggedLine(warn)).toMatchObject({
      level: 'warn',
      event: 'pdf',
      message: 'quota exceeded',
      detail: 'Rate limit exceeded',
    });
  });

  it('reports other renderer failures as internal errors, quoting the renderer when it explains', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(silence);
    const { browser } = browserAnswering(
      new Response('upstream exploded', { status: HTTP_STATUS.INTERNAL_SERVER_ERROR }),
    );
    const outcome = await renderPdf(browser, HTML);
    expect(outcome).toMatchObject({
      ok: false,
      status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
      code: API_ERROR.INTERNAL,
    });
    expect(loggedLine(error)).toMatchObject({
      level: 'error',
      event: 'pdf',
      message: 'renderer answered 500',
      stack: 'upstream exploded',
    });
  });

  it('falls back to the raw body when the JSON carries no readable messages', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(silence);
    const { browser } = browserAnswering(
      Response.json(
        { success: false, errors: [{ code: 7 }] },
        { status: HTTP_STATUS.INTERNAL_SERVER_ERROR },
      ),
    );
    await renderPdf(browser, HTML);
    expect(loggedLine(error)).toMatchObject({
      stack: expect.stringContaining('"code":7') as string,
    });
    const { browser: unshaped } = browserAnswering(
      Response.json({ errors: 'nope' }, { status: HTTP_STATUS.INTERNAL_SERVER_ERROR }),
    );
    await renderPdf(unshaped, HTML);
    expect(loggedLine(error, 1)).toMatchObject({
      stack: expect.stringContaining('"errors":"nope"') as string,
    });
  });

  it('treats a missing or throwing binding as unavailable (503), never as a crash', async () => {
    vi.spyOn(console, 'error').mockImplementation(silence);
    const missing = await renderPdf(undefined, HTML);
    expect(missing).toMatchObject({
      ok: false,
      status: HTTP_STATUS.SERVICE_UNAVAILABLE,
      code: API_ERROR.PDF_UNAVAILABLE,
    });
    const { browser } = browserAnswering(
      new TypeError('The RPC receiver does not implement the method "quickAction".'),
    );
    const thrown = await renderPdf(browser, HTML);
    expect(thrown).toMatchObject({
      ok: false,
      status: HTTP_STATUS.SERVICE_UNAVAILABLE,
      message: expect.stringMatching(/print it from your browser/u) as string,
    });
  });
});
