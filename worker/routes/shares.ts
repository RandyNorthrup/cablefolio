// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS, SHARE_AUDIT_ACTOR } from '../../shared/constants.ts';
import { shareGalleryHref, shareHref } from '../../shared/report.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  shareExpiryFrom,
  type ShareLink,
  shareLinkInputSchema,
  shareLinkState,
} from '../../shared/schemas/share-link.ts';
import { organizationOfProperty } from '../db/clients.ts';
import { checkShareAllowed, recordAttempt, type ShareAttemptKind } from '../db/login-attempts.ts';
import { getProperty } from '../db/properties.ts';
import {
  createShareLink,
  findShareLinkBySecret,
  getShareLink,
  listShareLinks,
  recordShareView,
  revokeAllShareLinks,
  revokeShareLink,
} from '../db/share-links.ts';
import { nowIso, nowSeconds } from '../db/time.ts';
import { forbidden, notFound } from '../http/errors.ts';
import { requestOrigin } from '../http/origin.ts';
import { parseJsonBody } from '../http/validate.ts';
import { loadReport } from '../report/data.ts';
import { buildGalleryHtml, loadGallery } from '../report/gallery.ts';
import { buildReportHtml, formatGeneratedAt } from '../report/html.ts';
import { messagePage, REPORT_CSP } from '../report/page.ts';
import { audit, auditAs } from './audit.ts';
import { assertVerifiedForOutbound } from './signup.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

// Read-only share links to one property's report (gap 22, migration 0036).
//
// Two halves live here because they are one feature and must be read
// together. `shareRoutes` is the managing half under /api, behind the
// session like everything else and open to managers only. `sharePublic`
// is the redeeming half at /share/:secret: the app's second unauthenticated
// surface after sign-in, and the reason every rule below is written down.
//
// What the anonymous route deliberately does NOT do:
//   * read the Cookie header, so a signed-in visitor gets the same
//     client copy as anyone else and no route escalates through it;
//   * read an Authorization header, so no bearer token reaches the API
//     through this path;
//   * serve anything but one property's HTML report — never a client,
//     never the JSON API, never the PDF, whose renderer time is billed.
// What it does do: rate-limit per source address, count the view, audit
// every view and every refusal, and answer an unknown, expired, or revoked
// secret with the same 404 page, so the URL never says which it was.

export const shareRoutes = new Hono<AppEnv>();
export const sharePublicRoutes = new Hono<AppEnv>();

const MANAGERS_ONLY = 'Only an admin or the owner manages share links';
const REFUSED_PAGE_TITLE = 'This link is not available';
const REFUSED_PAGE_BODY =
  '<p>This share link has expired, was withdrawn, or never existed. Ask whoever sent it for a new one.</p>';
const BUSY_PAGE_TITLE = 'Too many requests';
const BUSY_PAGE_BODY =
  '<p>Too many shared reports have been opened from here. Try again later.</p>';

/** The signed-in account, refused unless it is a manager. */
function assertManager(c: Context<AppEnv>): void {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden(MANAGERS_ONLY);
  }
}

/** The secret in the URL; the route pattern guarantees the segment is there. */
function secretOf(c: Context<AppEnv>): string {
  return c.req.param('secret') ?? '';
}

/** "3f9a2b7c · For the landlord", the audit note that names a link without its secret. */
function describeLink(share: ShareLink): string {
  return share.label === '' ? share.prefix : `${share.prefix} · ${share.label}`;
}

shareRoutes.get('/properties/:id/shares', async (c) => {
  assertManager(c);
  const id = c.req.param('id');
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  return c.json({ shares: await listShareLinks(c.env.DB, id) });
});

shareRoutes.post('/properties/:id/shares', async (c) => {
  assertManager(c);
  await assertVerifiedForOutbound(c, 'creating a share link');
  const id = c.req.param('id');
  const input = await parseJsonBody(c, shareLinkInputSchema);
  const property = await getProperty(c.env.DB, id);
  if (property === null) {
    throw notFound('Property');
  }
  const user = c.get('user');
  const createdAt = nowIso();
  const { share, secret } = await createShareLink(c.env.DB, {
    propertyId: id,
    label: input.label,
    expiresAt: shareExpiryFrom(createdAt, input.expiresInDays),
    createdBy: user.id,
    createdByUsername: user.username,
    createdByDisplayName: user.displayName,
  });
  await audit(c, 'share_created', {
    detail: `${describeLink(share)} · ${property.name} · expires ${formatGeneratedAt(share.expiresAt)}`,
  });
  // The only moment the secret exists outside the browser that asked for
  // it: it is in this URL and nowhere else, not in the row, not in the log.
  return c.json(
    { share, url: `${new URL(c.req.url).origin}${shareHref(secret)}` },
    HTTP_STATUS.CREATED,
  );
});

shareRoutes.delete('/shares/:id', async (c) => {
  assertManager(c);
  const share = await getShareLink(c.env.DB, c.req.param('id'));
  if (share === null) {
    throw notFound('Share link');
  }
  await revokeShareLink(c.env.DB, share.id, nowIso());
  await audit(c, 'share_revoked', { detail: describeLink(share) });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

// The runbook's button: every link that still opens, across every
// property, closed at once. Used when a URL has gone somewhere it should
// not have, when nobody is sure which one did, and on a suspected
// compromise (wiki, Runbooks).
shareRoutes.post('/shares/revoke-all', async (c) => {
  assertManager(c);
  const revoked = await revokeAllShareLinks(c.env.DB, c.get('organizationId'), nowIso());
  await audit(c, 'share_revoked', { detail: `every live share link (${String(revoked)})` });
  return c.json({ revoked });
});

/**
 * Headers every answer from the anonymous route carries: the report's own
 * policy, nothing cached anywhere, out of every index, and no referrer
 * leaking the secret to whatever the page links to.
 */
function sharedDocumentHeaders(c: Context<AppEnv>): void {
  c.header('Content-Security-Policy', REPORT_CSP);
  c.header('Cache-Control', 'private, no-store');
  c.header('X-Robots-Tag', 'noindex');
  c.header('Referrer-Policy', 'no-referrer');
}

/** An HTML answer for a browser that navigated here and gets no report. */
function refusalPage(
  c: Context<AppEnv>,
  title: string,
  body: string,
  status: ContentfulStatusCode,
): Response {
  sharedDocumentHeaders(c);
  return c.html(messagePage(title, body), status);
}

/** Record one anonymous attempt of `kind` from this address. */
async function countShareAttempt(
  c: Context<AppEnv>,
  kind: ShareAttemptKind,
  at: number,
): Promise<void> {
  await recordAttempt(
    c.env.DB,
    { kind, ip: requestOrigin(c).ip, subject: '', success: kind === 'share_view' },
    at,
  );
}

/**
 * The checks every anonymous view passes before anything is loaded: the
 * guessing limit, the link itself, and the viewing limit. It answers either a
 * live link or the page the visitor gets instead — and the page never says
 * which of unknown, expired, or revoked it was.
 *
 * Both the report and the gallery go through this, so the two are guarded by
 * exactly the same rules rather than by two sets that could drift.
 */
async function redeem(
  c: Context<AppEnv>,
  at: number,
): Promise<{ readonly share: ShareLink } | { readonly refusal: Response }> {
  const ip = requestOrigin(c).ip;
  // Guessing is capped before anything is looked up, so a stream of bad
  // secrets costs one count rather than one digest and one query each.
  const guessing = await checkShareAllowed(c.env.DB, 'share_reject', ip, at);
  if (!guessing.allowed) {
    return {
      refusal: refusalPage(c, BUSY_PAGE_TITLE, BUSY_PAGE_BODY, HTTP_STATUS.TOO_MANY_REQUESTS),
    };
  }
  const share = await findShareLinkBySecret(c.env.DB, secretOf(c));
  if (share === null || shareLinkState(share, Date.now()) !== 'live') {
    await countShareAttempt(c, 'share_reject', at);
    // Filed under the organization of the property the link was for; a secret
    // that matches no link belongs to none.
    await auditAs(
      c,
      { id: null, username: SHARE_AUDIT_ACTOR },
      'share_rejected',
      { detail: share === null ? 'unknown link' : describeLink(share) },
      share === null ? null : await organizationOfProperty(c.env.DB, share.propertyId),
    );
    return {
      refusal: refusalPage(c, REFUSED_PAGE_TITLE, REFUSED_PAGE_BODY, HTTP_STATUS.NOT_FOUND),
    };
  }
  const viewing = await checkShareAllowed(c.env.DB, 'share_view', ip, at);
  if (!viewing.allowed) {
    return {
      refusal: refusalPage(c, BUSY_PAGE_TITLE, BUSY_PAGE_BODY, HTTP_STATUS.TOO_MANY_REQUESTS),
    };
  }
  return { share };
}

/** The "Shared read-only copy · expires …" line both shared documents carry. */
function sharedBanner(share: ShareLink): string {
  return `Shared read-only copy · expires ${formatGeneratedAt(share.expiresAt)}`;
}

/**
 * A live link whose document is not there: the property went away under it,
 * and the row goes with it on the next write. The attempt is counted as a
 * refusal and the visitor is told no more than anyone else — the same page an
 * unknown secret gets.
 */
async function refuseMissingDocument(c: Context<AppEnv>, at: number): Promise<Response> {
  await countShareAttempt(c, 'share_reject', at);
  return refusalPage(c, REFUSED_PAGE_TITLE, REFUSED_PAGE_BODY, HTTP_STATUS.NOT_FOUND);
}

/**
 * A shared document that is about to be served: the view is counted against
 * the viewing limit, stamped on the link, and audited under `action`, so a
 * gallery view is told from a report view. The response carries the shared
 * document's headers and is shown rather than downloaded. Both documents go
 * through this, so neither can be served without being counted.
 */
async function recordSharedView(
  c: Context<AppEnv>,
  share: ShareLink,
  at: number,
  action: 'share_viewed' | 'share_gallery_viewed',
): Promise<void> {
  await countShareAttempt(c, 'share_view', at);
  await recordShareView(c.env.DB, share.id, nowIso());
  await auditAs(
    c,
    { id: null, username: SHARE_AUDIT_ACTOR },
    action,
    { detail: describeLink(share) },
    await organizationOfProperty(c.env.DB, share.propertyId),
  );
  sharedDocumentHeaders(c);
  c.header('Content-Disposition', 'inline');
}

sharePublicRoutes.get('/:secret', async (c) => {
  const at = nowSeconds();
  const redeemed = await redeem(c, at);
  if ('refusal' in redeemed) {
    return redeemed.refusal;
  }
  const { share } = redeemed;
  const input = await loadReport(
    c.env.DB,
    c.env.PHOTOS,
    'property',
    share.propertyId,
    c.env.APP_NAME,
    {
      audience: 'client',
      banner: sharedBanner(share),
      galleryHref: shareGalleryHref(secretOf(c)),
    },
    c.get('config').tiers,
  );
  if (input === null) {
    return await refuseMissingDocument(c, at);
  }
  await recordSharedView(c, share, at, 'share_viewed');
  return c.html(buildReportHtml(input));
});

// The same link's photo gallery: the property's current photos, which the
// shared report already embeds, laid out as a gallery. It redeems the same
// secret through the same checks, counts the same view, and is audited under
// its own action so a gallery view is told from a report view.
sharePublicRoutes.get('/:secret/photos', async (c) => {
  const at = nowSeconds();
  const redeemed = await redeem(c, at);
  if ('refusal' in redeemed) {
    return redeemed.refusal;
  }
  const { share } = redeemed;
  const input = await loadGallery(
    c.env.DB,
    c.env.PHOTOS,
    share.propertyId,
    c.env.APP_NAME,
    sharedBanner(share),
    shareHref(secretOf(c)),
  );
  if (input === null) {
    return await refuseMissingDocument(c, at);
  }
  await recordSharedView(c, share, at, 'share_gallery_viewed');
  return c.html(buildGalleryHtml(input));
});
