// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { isPortalAccount } from '../../shared/roles.ts';
import { type DigestSettings, digestInputSchema } from '../../shared/schemas/digest.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { recordAuditEvent } from '../db/audit.ts';
import {
  claimPeriod,
  deleteSubscription,
  getSubscription,
  listSubscribers,
  recordSent,
  setSubscription,
} from '../db/digests.ts';
import { getOrganization } from '../db/organizations.ts';
import { attention } from '../db/overview.ts';
import { getUser } from '../db/users.ts';
import {
  composeDigest,
  digestTotal,
  duePeriod,
  unsubscribeSubscriber,
  unsubscribeToken,
  unsubscribeUrl,
} from '../digest/compose.ts';
import { sendMail } from '../email/send.ts';
import { AppError, forbidden, invalid } from '../http/errors.ts';
import { isSameOriginRequest } from '../http/middleware.ts';
import { requestOrigin } from '../http/origin.ts';
import { parseJsonBody } from '../http/validate.ts';
import { logEvent } from '../log.ts';
import { escapeHtml } from '../report/escape.ts';
import { onceAnswer } from '../secret-links/page.ts';
import { audit } from './audit.ts';
import { overviewDates } from './overview.ts';
import type { AppEnv } from '../app-env.ts';
import type { AppConfig } from '../env.ts';
import type { Context } from 'hono';

// The expiry digest:
//   GET  /api/users/me/digest          how often it comes, whether mail is set up, the address
//   PUT  /api/users/me/digest          { frequency: 'off' | 'weekly' | 'monthly' }
//   GET  /share/unsubscribe/:token     the page the mail's link opens: one button
//   POST /share/unsubscribe/:token     the press, or a mail client's one-click (RFC 8058)
// and `sendDueDigests`, which the scheduled handler calls every five minutes.
//
// Any staff account may opt in for itself; a portal account cannot (its
// client's portal is where it reads). A subscription is the person's in one
// organization (0126): the settings read and change the session's
// organization's, and a person in two organizations opts in to each apart. The
// digest is built per membership from the attention lists
// (worker/db/overview.ts) of that organization alone, under the client scope
// the person has there, so a limited account's mail names its own client alone,
// nothing of another organization is ever in it, and an archived client or
// property, or a draft article, is never in it either. It reads dates already
// recorded and polls nothing. The scheduled handler calls `sendDueDigests` once
// per organization.
//
// The unsubscribe branch sits beside the share report, outside the API: no
// cookie, no session, no CSRF token — the signed token in the URL is its whole
// authority, and all it can do is turn one person's digest in the one
// organization it names off. GET only asks (a mail scanner that follows the
// link changes nothing); the button's POST, or the mail client's RFC 8058 POST
// with `List-Unsubscribe=One-Click`, does it.

export const digestRoutes = new Hono<AppEnv>();
export const digestPublicRoutes = new Hono<AppEnv>();

const ONE_CLICK_BODY = 'List-Unsubscribe=One-Click';
const REFUSED_TITLE = 'This link does not work';
const REFUSED_BODY =
  '<p>This unsubscribe link is not one this app made, or was cut short. Turn the digest off from your profile instead.</p>';

async function settingsOf(c: Context<AppEnv>): Promise<DigestSettings> {
  const user = c.get('user');
  const subscription = await getSubscription(c.env.DB, c.get('organizationId'), user.id);
  return {
    frequency: subscription?.frequency ?? 'off',
    mail: c.get('config').mail !== null,
    email: user.email,
    lastSentAt: subscription?.lastSentAt ?? null,
    lastCount: subscription?.lastCount ?? 0,
  };
}

function assertStaff(c: Context<AppEnv>): void {
  if (isPortalAccount(c.get('user').role)) {
    throw forbidden('The expiry digest is for staff accounts');
  }
}

digestRoutes.get('/', async (c) => {
  assertStaff(c);
  return c.json(await settingsOf(c));
});

digestRoutes.put('/', async (c) => {
  assertStaff(c);
  const { frequency } = await parseJsonBody(c, digestInputSchema);
  const user = c.get('user');
  const organizationId = c.get('organizationId');
  if (frequency === 'off') {
    await deleteSubscription(c.env.DB, organizationId, user.id);
  } else {
    if (c.get('config').mail === null) {
      throw new AppError(
        HTTP_STATUS.SERVICE_UNAVAILABLE,
        API_ERROR.MAIL_UNAVAILABLE,
        'Mail is not set up on this deployment, so the digest cannot be sent',
      );
    }
    if (user.email === '') {
      throw invalid('Add an email address to your profile first: the digest goes there');
    }
    await setSubscription(c.env.DB, organizationId, user.id, frequency, new URL(c.req.url).origin);
  }
  await audit(c, 'digest_changed', { detail: frequency });
  return c.json(await settingsOf(c));
});

digestPublicRoutes.get('/:token', async (c) => {
  const subscriber = await unsubscribeSubscriber(
    c.get('config').sessionSecret,
    c.req.param('token'),
  );
  if (subscriber === null) {
    return await onceAnswer(c, REFUSED_TITLE, REFUSED_BODY, HTTP_STATUS.NOT_FOUND);
  }
  return await onceAnswer(
    c,
    'Stop the expiry digest?',
    [
      `<p>This stops the emailed digest of what is due in ${escapeHtml(c.env.APP_NAME)}. Nothing else about your account changes, and you can turn it back on from your profile.</p>`,
      '<form method="post"><button type="submit">Unsubscribe</button></form>',
    ].join(''),
    HTTP_STATUS.OK,
  );
});

digestPublicRoutes.post('/:token', async (c) => {
  const subscriber = await unsubscribeSubscriber(
    c.get('config').sessionSecret,
    c.req.param('token'),
  );
  if (subscriber === null) {
    return await onceAnswer(c, REFUSED_TITLE, REFUSED_BODY, HTTP_STATUS.NOT_FOUND);
  }
  // The page's own button sends its origin; a mail client's one-click sends this body instead.
  const body = new TextDecoder().decode(await c.req.arrayBuffer());
  const oneClick = body.trim() === ONE_CLICK_BODY;
  if (!oneClick && !isSameOriginRequest(c)) {
    return await onceAnswer(
      c,
      'Open the link itself',
      '<p>Unsubscribing works from the page the link in the email opens. Open that link and press the button there.</p>',
      HTTP_STATUS.FORBIDDEN,
    );
  }
  // Only the organization the token names: the person's digest from any other
  // goes on.
  const { userId, organizationId } = subscriber;
  const user = await getUser(c.env.DB, organizationId, userId);
  if (user !== null && (await deleteSubscription(c.env.DB, organizationId, userId))) {
    const origin = requestOrigin(c);
    await recordAuditEvent(c.env.DB, {
      organizationId,
      action: 'digest_unsubscribed',
      actorId: user.id,
      actorUsername: user.username,
      ip: origin.ip,
      userAgent: origin.userAgent,
      detail: oneClick ? 'one-click from the mail client' : 'from the link in the digest',
    });
  }
  return await onceAnswer(
    c,
    'Unsubscribed',
    '<p>You will not get the expiry digest again. You can turn it back on from your profile at any time.</p>',
    HTTP_STATUS.OK,
  );
});

/**
 * Send every one of the organization's digests due at `now`, when mail is set
 * up: each subscription whose period has come is claimed for that period, built
 * from the organization's attention lists under its member's scope there, and
 * sent if anything is due. How many went.
 */
export async function sendDueDigests(
  db: D1Database,
  config: AppConfig,
  organizationId: string,
  now: Date,
): Promise<number> {
  const mail = config.mail;
  const organization = await getOrganization(db, organizationId);
  if (mail === null || organization === null) {
    return 0;
  }
  let sent = 0;
  for (const subscriber of await listSubscribers(db, organizationId)) {
    const period = duePeriod(subscriber.frequency, now);
    if (period === null || !(await claimPeriod(db, organizationId, subscriber.userId, period))) {
      continue;
    }
    const lists = await attention(db, overviewDates(now.getTime()), {
      organizationId,
      clientId: subscriber.clientScope,
    });
    const token = await unsubscribeToken(config.sessionSecret, {
      userId: subscriber.userId,
      organizationId,
    });
    const message = composeDigest(
      config.appName,
      {
        email: subscriber.email,
        name: shownName(subscriber),
        organization: organization.name,
        frequency: subscriber.frequency,
        origin: subscriber.origin,
        unsubscribeUrl: unsubscribeUrl(subscriber.origin, token),
      },
      lists,
    );
    if (message === null) {
      continue;
    }
    try {
      await sendMail(mail, message);
      await recordSent(db, organizationId, subscriber.userId, digestTotal(lists));
      sent += 1;
    } catch (error) {
      logEvent({
        level: 'warn',
        event: 'mail',
        message: 'digest not sent',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return sent;
}
