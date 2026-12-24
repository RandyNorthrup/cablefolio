// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { describeError, logEvent } from '../log.ts';

// Browser Rendering's `pdf` quick action prints HTML the Worker hands it.
// Nothing is fetched from the app: scripts are disabled, network resource
// types that the report never uses are rejected, and photos arrive inside
// the document as data URIs. Failures map to explicit, user-readable
// outcomes. A 429 is Browser Rendering's own rate limit (new browsers per
// second, concurrent browsers) or, on the Free plan, its daily allowance;
// the app's own PDF quota (PDF_RENDERS_PER_HOUR) usually speaks first.

export type PdfOutcome =
  | { readonly ok: true; readonly pdf: ArrayBuffer }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code:
        | typeof API_ERROR.QUOTA_EXCEEDED
        | typeof API_ERROR.PDF_UNAVAILABLE
        | typeof API_ERROR.INTERNAL;
      readonly message: string;
    };

/** The slice of the Browser Rendering binding the report uses. */
export interface PdfBrowser {
  quickAction(action: 'pdf', options: BrowserRunPDFOptions): Promise<Response>;
}

const PDF_MARGIN = '15mm';
const QUOTA_MESSAGE =
  'The PDF renderer is busy. Wait a minute and try again, or open the report page and print it from your browser.';
const UNAVAILABLE_MESSAGE =
  'PDF rendering is not available here. Open the report page and print it from your browser.';

function errorMessage(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && 'errors' in parsed) {
      const { errors } = parsed as { errors?: unknown };
      if (Array.isArray(errors)) {
        const messages = errors
          .map((entry: unknown) =>
            typeof entry === 'object' && entry !== null && 'message' in entry
              ? String(entry.message)
              : '',
          )
          .filter((message) => message !== '');
        if (messages.length > 0) {
          return messages.join('; ');
        }
      }
    }
  } catch {
    // Not JSON: fall through to the raw text.
  }
  return text;
}

/** Render a self-contained HTML document to PDF bytes. */
export async function renderPdf(
  browser: PdfBrowser | undefined,
  html: string,
): Promise<PdfOutcome> {
  if (browser === undefined) {
    return {
      ok: false,
      status: HTTP_STATUS.SERVICE_UNAVAILABLE,
      code: API_ERROR.PDF_UNAVAILABLE,
      message: UNAVAILABLE_MESSAGE,
    };
  }
  let response: Response;
  try {
    response = await browser.quickAction('pdf', {
      html,
      emulateMediaType: 'print',
      setJavaScriptEnabled: false,
      rejectResourceTypes: [
        'script',
        'xhr',
        'fetch',
        'websocket',
        'eventsource',
        'media',
        'manifest',
      ],
      pdfOptions: {
        format: 'letter',
        printBackground: true,
        preferCSSPageSize: true,
        margin: { top: PDF_MARGIN, right: PDF_MARGIN, bottom: PDF_MARGIN, left: PDF_MARGIN },
      },
    });
  } catch (error: unknown) {
    logEvent({ level: 'error', event: 'pdf', ...describeError(error) });
    return {
      ok: false,
      status: HTTP_STATUS.SERVICE_UNAVAILABLE,
      code: API_ERROR.PDF_UNAVAILABLE,
      message: UNAVAILABLE_MESSAGE,
    };
  }
  if (response.ok) {
    return { ok: true, pdf: await response.arrayBuffer() };
  }
  const detail = errorMessage(await response.text());
  if (response.status === HTTP_STATUS.TOO_MANY_REQUESTS) {
    logEvent({ level: 'warn', event: 'pdf', message: 'quota exceeded', detail });
    return {
      ok: false,
      status: HTTP_STATUS.TOO_MANY_REQUESTS,
      code: API_ERROR.QUOTA_EXCEEDED,
      message: QUOTA_MESSAGE,
    };
  }
  logEvent({
    level: 'error',
    event: 'pdf',
    name: 'RendererError',
    message: `renderer answered ${String(response.status)}`,
    stack: detail,
  });
  return {
    ok: false,
    status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
    code: API_ERROR.INTERNAL,
    message: 'The PDF could not be rendered. The report page is still available.',
  };
}
