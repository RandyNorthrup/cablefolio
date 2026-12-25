// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { API_ERROR, HTTP_STATUS, SERVICE_NOTICE_BATCH } from '../../shared/constants.ts';
import { plural } from '../../shared/plural.ts';
import {
  serviceNoticeDraftSchema,
  type ServiceNoticeInput,
  serviceNoticeInputSchema,
  type ServiceNoticeDetail,
} from '../../shared/schemas/service-notice.ts';
import { getOrganization } from '../db/organizations.ts';
import {
  claimNoticeDelivery,
  countNoticeAudience,
  createServiceNotice,
  failAbandonedNoticeDeliveries,
  getServiceNotice,
  listDueNoticeDeliveries,
  listServiceNotices,
  readAddressedNotice,
  settleNoticeDelivery,
} from '../db/service-notices.ts';
import { nowSeconds } from '../db/time.ts';
import { getEmailClaim } from '../db/user-emails.ts';
import { trySendMail } from '../email/send.ts';
import { message, serviceNoticeMail } from '../email/templates.ts';
import { AppError, conflict, invalid, notFound } from '../http/errors.ts';
import { ACCOUNT_MAIL_QUOTA, perAccountQuota } from '../http/quota.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { assertOperator } from './platform.ts';
import type { AppEnv } from '../app-env.ts';
import type { MailConfig } from '../email/send.ts';
import type { AppConfig } from '../env.ts';
import type { Context } from 'hono';

// Service notices: the operator's mail to every organization on the
// installation, about prices, terms, subprocessors, maintenance, or security.
//   GET  /api/platform/notices           the notices sent, with how far each has got
//   GET  /api/platform/notices/audience  whom one would reach if it were sent now
//   GET  /api/platform/notices/:id       one notice with its words
//   POST /api/platform/notices/test      mail a draft to the operator alone
//   POST /api/platform/notices           write the notice and queue it for everybody
// and `sendDueNotices`, which the scheduled handler calls every five minutes.
//
// The routes are the operator's, by the rule of worker/routes/platform.ts. A
// notice goes to the owners and unscoped admins of every organization but the
// installation's own, at a confirmed address, one mail a person
// (worker/db/service-notices.ts). Nothing here names one of them: the operator
// reads counts. Queueing a notice is an entry in the operator's audit log.

export const serviceNoticeRoutes = new Hono<AppEnv>();

serviceNoticeRoutes.use(async (c, next) => {
  assertOperator(c);
  await next();
});

/** 503 without mail, as every flow that is a mail answers. */
function mailOf(c: Context<AppEnv>): MailConfig {
  const { mail } = c.get('config');
  if (mail === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.MAIL_UNAVAILABLE,
      'Notices are sent by email, which is not set up here',
    );
  }
  return mail;
}

serviceNoticeRoutes.get('/', async (c) => c.json({ notices: await listServiceNotices(c.env.DB) }));

serviceNoticeRoutes.get('/audience', async (c) => c.json(await countNoticeAudience(c.env.DB)));

serviceNoticeRoutes.get('/:id', async (c) => {
  const notice = await getServiceNotice(c.env.DB, c.req.param('id'));
  if (notice === null) {
    throw notFound('Service notice');
  }
  return c.json({ notice });
});

serviceNoticeRoutes.post('/test', perAccountQuota(ACCOUNT_MAIL_QUOTA), async (c) => {
  const draft = await parseJsonBody(c, serviceNoticeDraftSchema);
  const mail = mailOf(c);
  const claim = await getEmailClaim(c.env.DB, c.get('user').id);
  if (claim === null || claim.verifiedAt === null) {
    throw invalid('Add and confirm your email address on Profile first: the test goes there');
  }
  const organization = await getOrganization(c.env.DB, c.get('organizationId'));
  const sent = await trySendMail(
    mail,
    serviceNoticeMail('en', {
      ...draft,
      subject: message('en', 'service_notice.test_subject', { subject: draft.subject }),
      to: claim.email,
      app: c.get('config').appName,
      organizations: organization === null ? [] : [organization.name],
    }),
    c.get('requestId'),
  );
  if (!sent) {
    throw new AppError(
      HTTP_STATUS.BAD_GATEWAY,
      API_ERROR.MAIL_UNAVAILABLE,
      'The test could not be sent; try again in a moment',
    );
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/** Whether a request sent again asks for the notice that is already there. */
function isSame(notice: ServiceNoticeDetail, input: ServiceNoticeInput): boolean {
  return (
    notice.kind === input.kind && notice.subject === input.subject && notice.body === input.body
  );
}

serviceNoticeRoutes.post('/', perAccountQuota(ACCOUNT_MAIL_QUOTA), async (c) => {
  const input = await parseJsonBody(c, serviceNoticeInputSchema);
  mailOf(c);
  const db = c.env.DB;
  const { people } = await countNoticeAudience(db);
  if (people === 0) {
    throw conflict(
      'No other organization has an owner or admin with a confirmed email address, so there is nobody to send this to',
    );
  }
  const created = await createServiceNotice(db, input, c.get('user'), nowSeconds());
  const notice = await getServiceNotice(db, input.id);
  if (notice === null) {
    throw new Error('the service notice vanished after its insert');
  }
  if (!created) {
    if (!isSame(notice, input)) {
      throw conflict('This notice was already sent as it stood before; reload to see it');
    }
    return c.json({ notice });
  }
  await audit(c, 'service_notice_sent', {
    detail: `${notice.kind}: “${notice.subject}” to ${plural(notice.recipients, 'person', 'people')} in ${plural(notice.organizations, 'organization', 'organizations')}`,
    subjectId: notice.id,
  });
  return c.json({ notice }, HTTP_STATUS.CREATED);
});

/**
 * Send the notices' due deliveries, SERVICE_NOTICE_BATCH at most; the scheduled
 * handler's work, once a run. Each is claimed first, so runs that overlap share
 * the work and never send one twice. Without mail they wait. Answers how many
 * mails went.
 */
export async function sendDueNotices(
  db: D1Database,
  config: AppConfig,
  now: number,
): Promise<number> {
  await failAbandonedNoticeDeliveries(db, now);
  if (config.mail === null) {
    return 0;
  }
  let mailed = 0;
  for (const delivery of await listDueNoticeDeliveries(db, now, SERVICE_NOTICE_BATCH)) {
    if (!(await claimNoticeDelivery(db, delivery, now))) {
      continue;
    }
    const notice = await readAddressedNotice(db, delivery);
    if (notice === null) {
      await settleNoticeDelivery(db, delivery, 'skipped', now);
      continue;
    }
    const sent = await trySendMail(
      config.mail,
      serviceNoticeMail('en', { ...notice, to: notice.email, app: config.appName }),
    );
    await settleNoticeDelivery(db, delivery, sent ? 'sent' : 'refused', now);
    mailed += sent ? 1 : 0;
  }
  return mailed;
}
