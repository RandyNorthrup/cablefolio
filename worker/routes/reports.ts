// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  parseSections,
  SECTIONS_PARAM,
  UnknownSectionError,
} from '../../shared/report-settings.ts';
import { reportFileName, reportHref, type ReportScope, safeFileName } from '../../shared/report.ts';
import { isPortalAccount } from '../../shared/roles.ts';
import { invalid, notFound } from '../http/errors.ts';
import { PDF_QUOTA, perAccountQuota } from '../http/quota.ts';
import { DOCX_CONTENT_TYPE, docxDocument } from '../office/docx.ts';
import { reportBlocks } from '../report/blocks.ts';
import { INTERNAL_REPORT, loadReport, PORTAL_REPORT, type ReportView } from '../report/data.ts';
import { escapeHtml } from '../report/escape.ts';
import { buildReportHtml, type ReportInput } from '../report/html.ts';
import { messagePage, REPORT_CSP } from '../report/page.ts';
import { renderPdf } from '../report/pdf.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

// Reports of a client or a property, as a self-contained HTML page, as a PDF
// rendered from that same page by Browser Rendering, and as a Word document
// built from the same facts:
//   GET /api/{clients|properties}/:id/report
//   GET /api/{clients|properties}/:id/report.pdf
//   GET /api/{clients|properties}/:id/report.docx
// The HTML carries its own Content-Security-Policy: inline styles and data:
// images only, no scripts, no network. A client's portal account gets the
// client's copy in every form, as a share link would show it.

export const reportRoutes = new Hono<AppEnv>();

const SCOPE_OF_KIND = { clients: 'client', properties: 'property' } as const;
const kindSchema = z.enum(['clients', 'properties']);
const REPORT_PATH = '/:kind{clients|properties}/:id/report';
const REPORT_PDF_PATH = '/:kind{clients|properties}/:id/report.pdf';
const REPORT_DOCX_PATH = '/:kind{clients|properties}/:id/report.docx';

/** The scope and id of a `/:kind{clients|properties}/:id/…` route; the CSV routes share it. */
export function scopeAndId(c: Context<AppEnv>): { scope: ReportScope; id: string } {
  const params = c.req.param();
  return {
    scope: SCOPE_OF_KIND[z.parse(kindSchema, params['kind'])],
    id: z.parse(z.string(), params['id']),
  };
}

/**
 * Whose copy — the team's, or the client's own for a portal account — and which
 * sections this download chose (`?sections=a,b`), the settings' defaults when
 * it chose none; a name that is not a section is a 400.
 */
function viewFor(c: Context<AppEnv>): ReportView {
  const base = isPortalAccount(c.get('user').role) ? PORTAL_REPORT : INTERNAL_REPORT;
  // The team's copy carries QR codes to the live records; a portal account's
  // does not, since it cannot open the team's pages.
  const view: ReportView =
    base.audience === 'internal' ? { ...base, linkOrigin: new URL(c.req.url).origin } : base;
  try {
    return { ...view, sections: parseSections(c.req.query(SECTIONS_PARAM)) };
  } catch (error) {
    if (error instanceof UnknownSectionError) {
      throw invalid(error.message);
    }
    throw error;
  }
}

async function inputFor(c: Context<AppEnv>): Promise<ReportInput> {
  const { scope, id } = scopeAndId(c);
  const input = await loadReport(
    c.env.DB,
    c.env.PHOTOS,
    scope,
    id,
    c.env.APP_NAME,
    viewFor(c),
    c.get('config').tiers,
  );
  if (input === null) {
    throw notFound(scope === 'client' ? 'Client' : 'Property');
  }
  return input;
}

async function reportFor(
  c: Context<AppEnv>,
): Promise<{ html: string; title: string; href: string }> {
  const { scope, id } = scopeAndId(c);
  const input = await inputFor(c);
  return { html: buildReportHtml(input), title: input.title, href: reportHref(scope, id) };
}

function wantsHtml(c: Context<AppEnv>): boolean {
  return (c.req.header('Accept') ?? '').includes('text/html');
}

/** A small, styled page for a failed PDF, since the link is a plain navigation. */
function failurePage(message: string, reportHrefValue: string): string {
  return messagePage(
    'PDF not available',
    `<p>${escapeHtml(message)}</p><p><a href="${escapeHtml(reportHrefValue)}">Open the report page</a></p>`,
  );
}

reportRoutes.get(REPORT_PATH, async (c) => {
  const report = await reportFor(c);
  c.header('Content-Security-Policy', REPORT_CSP);
  c.header('Content-Disposition', 'inline');
  return c.html(report.html);
});

/** The Word document: the report's facts as headings, tables, and lists, built in the Worker with no renderer. */
reportRoutes.get(REPORT_DOCX_PATH, async (c) => {
  const input = await inputFor(c);
  return c.body(docxDocument(reportBlocks(input)).buffer, HTTP_STATUS.OK, {
    'Content-Type': DOCX_CONTENT_TYPE,
    'Content-Disposition': `attachment; filename="${safeFileName(input.title, 'report')}-report.docx"`,
  });
});

reportRoutes.use(REPORT_PDF_PATH, perAccountQuota(PDF_QUOTA));

reportRoutes.get(REPORT_PDF_PATH, async (c) => {
  const report = await reportFor(c);
  const outcome = await renderPdf(c.env.BROWSER, report.html);
  if (outcome.ok) {
    return c.body(outcome.pdf, HTTP_STATUS.OK, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${reportFileName(report.title)}"`,
    });
  }
  const status = outcome.status as ContentfulStatusCode;
  if (wantsHtml(c)) {
    c.header('Content-Security-Policy', REPORT_CSP);
    return c.html(failurePage(outcome.message, report.href), status);
  }
  return c.json({ error: outcome.code, message: outcome.message }, status);
});
