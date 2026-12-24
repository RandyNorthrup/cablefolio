// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { nodeHref, nodeSegment } from '../../shared/navigation.ts';
import { idSchema, NODE_TYPES, type NodeType } from '../../shared/schemas/common.ts';
import { listOrganizationIds } from '../db/organizations.ts';
import { getReportSettings } from '../db/report-settings.ts';
import { nowSeconds } from '../db/time.ts';
import { resolveSession } from '../http/middleware.ts';
import { escapeHtml } from '../report/escape.ts';
import { messagePage, REPORT_CSP, REPORT_PALETTE } from '../report/page.ts';
import type { AppEnv } from '../app-env.ts';

// Public QR / NFC tag landing page:
//   GET /share/tag/:segment/:id
// Lives under `/share/*` so Cloudflare routes it through the Worker without
// needing a second `run_worker_first` rule.
//
// Security contract:
//   - When the visitor holds a valid session cookie, redirect (302) directly
//     to the canonical in-app page (`/:segment/:id`).
//   - When signed out, render a clean, branded, script-free landing page
//     (`noindex, nofollow`, `Cache-Control: no-store`, strict `REPORT_CSP`)
//     WITHOUT querying whether `:id` exists in D1. This prevents UUID
//     enumeration and guarantees zero client names, node names, IP addresses,
//     serial numbers, notes, access facts, or credentials ever leak to an
//     unauthenticated scanner.
//   - The company named on the page never depends on the id: it is the one
//     organization's on an installation that has only one, and nobody's on an
//     installation with several, where naming the tag's own would tell a
//     signed-out visitor that the id exists and whose it is.
//   - Unknown segments or non-UUID ids return a script-free 404.

export const tagPublicRoutes = new Hono<AppEnv>();

const SHORT_REF_LENGTH = 8;

const TYPE_OF_SEGMENT = new Map<string, NodeType>(
  NODE_TYPES.map((type) => [nodeSegment(type), type]),
);

const TAG_LABELS: Readonly<Record<NodeType, { readonly title: string; readonly noun: string }>> = {
  client: { title: 'Client tag', noun: 'client record' },
  property: { title: 'Property tag', noun: 'property record' },
  room: { title: 'Room tag', noun: 'room record' },
  rack: { title: 'Rack tag', noun: 'rack record' },
  item: { title: 'Equipment tag', noun: 'device record' },
  drop: { title: 'Cable run tag', noun: 'cable run record' },
};

const TAG_PAGE_STYLE = `${REPORT_PALETTE}
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--page); color: var(--text); font: 16px/1.55 system-ui, -apple-system, sans-serif; }
  main { min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px; }
  .card { width: 100%; max-width: 32rem; background: var(--bg); border: 1px solid var(--line); border-radius: 12px; padding: 28px 24px; }
  .eyebrow { margin: 0 0 8px; color: var(--muted); font-size: 13px; font-weight: 600; letter-spacing: 0.02em; text-transform: uppercase; }
  h1 { margin: 0 0 10px; font-size: 26px; line-height: 1.2; }
  .ref { display: inline-block; margin: 0 0 16px; padding: 3px 10px; border-radius: 6px; border: 1px solid var(--line); background: var(--soft); color: var(--text); font: 600 13px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.04em; }
  p { margin: 0 0 16px; color: var(--muted); }
  .cta { display: inline-flex; align-items: center; justify-content: center; width: 100%; min-height: 44px; padding: 10px 18px; border-radius: 8px; background: var(--link); color: #fff; font-weight: 600; text-decoration: none; }
  .cta:focus-visible { outline: 2px solid var(--link); outline-offset: 3px; }
  @media screen and (prefers-color-scheme: dark) {
    .cta { background: var(--link); color: #0b1016; }
  }
  .meta { margin: 20px 0 0; padding-top: 16px; border-top: 1px solid var(--line); font-size: 13px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; }
  .meta a { color: var(--link); text-underline-offset: 2px; }
`;

function renderLandingPage(options: {
  readonly appName: string;
  readonly company: string;
  readonly type: NodeType;
  readonly id: string;
  readonly targetPath: string;
}): string {
  const label = TAG_LABELS[options.type];
  const shortRef = `TAG-${options.id.slice(0, SHORT_REF_LENGTH).toUpperCase()}`;
  const eyebrow =
    options.company.trim() === ''
      ? options.appName
      : `${options.company.trim()} · ${options.appName}`;
  const loginHref = `/login?next=${encodeURIComponent(options.targetPath)}`;
  const ownerPhrase =
    options.company.trim() === ''
      ? `a managed network installation documented with ${options.appName}`
      : `a managed network installation documented by ${options.company.trim()} in ${options.appName}`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>${escapeHtml(label.title)} · ${escapeHtml(options.appName)}</title>
  <style>${TAG_PAGE_STYLE}</style>
</head>
<body>
  <main>
    <article class="card" aria-labelledby="tag-heading">
      <p class="eyebrow">${escapeHtml(eyebrow)}</p>
      <h1 id="tag-heading">${escapeHtml(label.title)}</h1>
      <p class="ref" aria-label="Tag reference">${escapeHtml(shortRef)}</p>
      <p>This sticker identifies a physical asset in ${escapeHtml(ownerPhrase)}. Technical details, wiring traces, photos, and credentials are protected and are never shown without signing in.</p>
      <a class="cta" href="${escapeHtml(loginHref)}">Sign in to open ${escapeHtml(label.noun)}</a>
      <footer class="meta">
        <span>Need help? Share reference <strong>${escapeHtml(shortRef)}</strong> with your IT contact.</span>
        <span><a href="/privacy">Privacy notice</a> · <a href="/accessibility">Accessibility</a></span>
      </footer>
    </article>
  </main>
</body>
</html>`;
}

function setPublicTagHeaders(headers: (name: string, value: string) => void): void {
  headers('Content-Security-Policy', REPORT_CSP);
  headers('X-Robots-Tag', 'noindex, nofollow');
  headers('Cache-Control', 'no-store');
  headers('Referrer-Policy', 'no-referrer');
}

/** The company of an installation with one organization; '' when there are several. */
async function installationCompany(db: D1Database): Promise<string> {
  const [only, ...others] = await listOrganizationIds(db);
  if (only === undefined || others.length > 0) {
    return '';
  }
  const { company } = await getReportSettings(db, only);
  return company;
}

tagPublicRoutes.get('/:segment/:id', async (c) => {
  const segment = c.req.param('segment');
  const id = c.req.param('id');
  const type = TYPE_OF_SEGMENT.get(segment);

  setPublicTagHeaders((name, value) => {
    c.header(name, value);
  });

  if (type === undefined || !z.safeParse(idSchema, id).success) {
    return c.html(
      messagePage(
        'Tag not recognized',
        '<p>This QR or NFC tag address is not valid. Check the sticker or sign in to search manually.</p><p><a href="/login">Go to sign in</a></p>',
      ),
      HTTP_STATUS.NOT_FOUND,
    );
  }

  const targetPath = nodeHref(type, id);
  const config = c.get('config');
  const session = await resolveSession(
    c.env.DB,
    config.sessionSecret,
    c.req.header('Cookie') ?? null,
    nowSeconds(),
  );
  if (session !== null) {
    return c.redirect(targetPath, HTTP_STATUS.FOUND);
  }

  return c.html(
    renderLandingPage({
      appName: config.appName,
      company: await installationCompany(c.env.DB),
      type,
      id,
      targetPath,
    }),
  );
});
