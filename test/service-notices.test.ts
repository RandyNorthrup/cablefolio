// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createExecutionContext, createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_MAILS_PER_HOUR,
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  SECONDS_PER_MINUTE,
  SERVICE_NOTICE_BATCH,
  SERVICE_NOTICE_CLAIM_SECONDS,
  SERVICE_NOTICE_RETRY_MINUTES,
  SERVICE_NOTICE_SUBJECT_MAX_LENGTH,
  SESSION_COOKIE_NAME,
} from '../shared/constants.ts';
import { addMembershipStatement } from '../worker/db/memberships.ts';
import { purgeOrganization } from '../worker/db/organization-deletion.ts';
import { createOrganization } from '../worker/db/organizations.ts';
import {
  claimNoticeDelivery,
  listDueNoticeDeliveries,
  readAddressedNotice,
} from '../worker/db/service-notices.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { setEmailStatements } from '../worker/db/user-emails.ts';
import { createUser, removeUser } from '../worker/db/users.ts';
import { type AppConfig, loadConfig } from '../worker/env.ts';
import worker from '../worker/index.ts';
import { sendDueNotices } from '../worker/routes/service-notices.ts';
import { addAccount, apiClient, errorCode, login, signInAs } from './helpers.ts';
import { identityWorker, jsonOf, type SentMail, statusOf } from './identity.ts';
import { createSite } from './site.ts';
import { createTenant } from './tenancy.ts';
import type { ServiceNoticeDetail, ServiceNoticeInput } from '../shared/schemas/service-notice.ts';
import type { Role } from '../shared/schemas/user.ts';

// The operator's notices to every organization: whom they reach, that nobody
// gets one twice, and that only the operator reads or sends one. Every test
// starts with no customer organization and no notice; the one the test owner
// signs in to is the installation's own.

const PASSWORD = 'service-notice-phrase-1';
const NOTICES = '/api/platform/notices';
const OPERATOR_EMAIL = 'operator@example.test';
const MAIL_FROM = 'App <app@example.test>';
const LAST_ATTEMPT_AFTER = SERVICE_NOTICE_RETRY_MINUTES.reduce((sum, wait) => sum + wait, 0);

const mailWorker = identityWorker();
let operatorCookie = '';

beforeAll(async () => {
  operatorCookie = await login();
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM service_notices'),
    env.DB.prepare('DELETE FROM login_attempts'),
  ]);
  const { results } = await env.DB.prepare('SELECT id FROM organizations WHERE id <> ?1')
    .bind(DEFAULT_ORGANIZATION_ID)
    .all<{ id: string }>();
  for (const { id } of results) {
    await purgeOrganization(env.DB, env.PHOTOS, env.APP_NAME, id, 'test');
  }
  mailWorker.mails.length = 0;
});

interface Person {
  readonly id: string;
  readonly email: string;
}

/** Someone in an organization, with an address confirmed unless `emailVerified` says not. */
async function person(
  organizationId: string,
  name: string,
  role: Role,
  options: { readonly emailVerified?: boolean; readonly clientScope?: string } = {},
): Promise<Person> {
  const email = `${name}@customer.test`;
  const { id } = await createUser(env.DB, organizationId, {
    username: name,
    email,
    emailVerified: options.emailVerified ?? true,
    role,
    passwordHash: 'never-signs-in',
    mustChangePassword: false,
    clientScope: options.clientScope ?? null,
    invitedBy: null,
  });
  return { id, email };
}

async function organization(name: string): Promise<string> {
  const { id } = await createOrganization(env.DB, {
    name,
    slug: name.toLowerCase().replaceAll(' ', '-'),
  });
  return id;
}

/** An organization with an owner whose address is confirmed. */
async function customer(name: string): Promise<{ readonly id: string; readonly owner: Person }> {
  const id = await organization(name);
  return {
    id,
    owner: await person(id, `${name.toLowerCase().replaceAll(' ', '-')}-owner`, 'owner'),
  };
}

function notice(input: Partial<ServiceNoticeInput> = {}): ServiceNoticeInput {
  return {
    id: crypto.randomUUID(),
    kind: 'prices',
    subject: 'Prices change on March 1',
    body: 'Pro goes from 5 to 6 dollars.\nNothing else changes.',
    ...input,
  };
}

/** A request as the operator, where mail is set up. */
async function asOperator(path: string, method = 'GET', json?: unknown): Promise<Response> {
  return await mailWorker.call(path, {
    method,
    cookies: { [SESSION_COOKIE_NAME]: operatorCookie },
    ...(json === undefined ? {} : { json }),
  });
}

/** Send a notice as the operator; what was stored. */
async function sendNotice(input = notice()): Promise<ServiceNoticeDetail> {
  const response = await asOperator(NOTICES, 'POST', input);
  expect(response.status).toBe(HTTP_STATUS.CREATED);
  const { notice: stored } = await response.json<{ notice: ServiceNoticeDetail }>();
  return stored;
}

async function readNotice(id: string): Promise<ServiceNoticeDetail> {
  const { notice: stored } = await jsonOf<{ notice: ServiceNoticeDetail }>(
    asOperator(`${NOTICES}/${id}`),
  );
  return stored;
}

/** The app's configuration with mail, and what went out by it; `send` can refuse a mail. */
function mailing(send?: (mail: SentMail) => Promise<void>): {
  readonly config: AppConfig;
  readonly sender: SendEmail;
  readonly mails: SentMail[];
} {
  const mails: SentMail[] = [];
  const sender: SendEmail = {
    send: async (message: EmailMessage | EmailMessageBuilder) => {
      const mail = message as unknown as SentMail;
      await send?.(mail);
      mails.push(mail);
      return { messageId: String(mails.length) };
    },
  };
  return { mails, sender, config: { ...loadConfig(env), mail: { from: MAIL_FROM, sender } } };
}

const refuse = async () => await Promise.reject(new Error('mail is down'));

function addresses(mails: readonly SentMail[]): string[] {
  return mails.map((mail) => mail.to).toSorted();
}

/** Every delivery of a notice, as it stands. */
async function deliveries(
  noticeId: string,
): Promise<{ user_id: string; status: string; attempts: number }[]> {
  const { results } = await env.DB.prepare(
    'SELECT user_id, status, attempts FROM service_notice_deliveries WHERE notice_id = ?1',
  )
    .bind(noticeId)
    .all<{ user_id: string; status: string; attempts: number }>();
  return results;
}

/** Give the operator an address, confirmed or not. */
async function setOperatorEmail(verified: boolean, email = OPERATOR_EMAIL): Promise<void> {
  const { user } = await apiClient(operatorCookie)<{ user: { id: string } }>('/api/users/me');
  await env.DB.batch(setEmailStatements(env.DB, user.id, email, verified));
}

describe('whom a service notice reaches', () => {
  it('mails owners and organization-wide admins with a confirmed address, and nobody else', async () => {
    await setOperatorEmail(true);
    const harbor = await customer('Harbor');
    const admin = await person(harbor.id, 'harbor-admin', 'admin');
    await person(harbor.id, 'harbor-user', 'user');
    await person(harbor.id, 'harbor-unconfirmed', 'admin', { emailVerified: false });
    const quiet = await organization('Quiet');
    await person(quiet, 'quiet-owner', 'owner', { emailVerified: false });

    expect(await jsonOf(asOperator(`${NOTICES}/audience`))).toEqual({
      organizations: 1,
      people: 2,
      unreached: 1,
    });
    const stored = await sendNotice();
    expect(stored).toMatchObject({ organizations: 1, recipients: 2, waiting: 2, sent: 0 });
    const { config, mails } = mailing();
    expect(await sendDueNotices(env.DB, config, nowSeconds())).toBe(2);
    expect(addresses(mails)).toEqual([admin.email, harbor.owner.email]);
  });

  it('leaves out an admin limited to one client', async () => {
    const tenant = await createTenant('notice-scoped', PASSWORD);
    const { client } = await createSite(tenant.api, { client: 'One client', property: 'HQ' });
    const scoped = await person(tenant.organizationId, 'scoped-admin', 'admin', {
      clientScope: client,
    });
    const stored = await sendNotice();
    const reached = await deliveries(stored.id);
    expect(reached.map((row) => row.user_id)).toEqual([tenant.ownerId]);
    expect(reached.map((row) => row.user_id)).not.toContain(scoped.id);
  });

  it('mails a person who manages several organizations once, naming each', async () => {
    const pier = await customer('Pier');
    const dock = await organization('Dock');
    await addMembershipStatement(env.DB, {
      organizationId: dock,
      userId: pier.owner.id,
      role: 'admin',
      clientScope: null,
      invitedBy: null,
    }).run();
    expect(await jsonOf(asOperator(`${NOTICES}/audience`))).toEqual({
      organizations: 2,
      people: 1,
      unreached: 0,
    });
    const stored = await sendNotice();
    expect(stored).toMatchObject({ organizations: 2, recipients: 1 });
    const { config, mails } = mailing();
    await sendDueNotices(env.DB, config, nowSeconds());
    expect(addresses(mails)).toEqual([pier.owner.email]);
    expect(mails[0]?.text).toContain('an owner or admin of Dock and Pier on');
  });

  it('never mails somebody removed before their turn, nor counts them as sent or failed', async () => {
    const harbor = await customer('Harbor');
    const leaving = await person(harbor.id, 'leaving-admin', 'admin');
    const demoted = await person(harbor.id, 'demoted-admin', 'admin');
    const stored = await sendNotice();
    expect(stored.recipients).toBe(3);
    expect(await removeUser(env.DB, harbor.id, leaving.id)).toBe('account');
    await env.DB.prepare("UPDATE memberships SET role = 'user' WHERE user_id = ?1")
      .bind(demoted.id)
      .run();
    const { config, mails } = mailing();
    expect(await sendDueNotices(env.DB, config, nowSeconds())).toBe(1);
    expect(addresses(mails)).toEqual([harbor.owner.email]);
    expect(await readNotice(stored.id)).toMatchObject({
      recipients: 3,
      sent: 1,
      waiting: 0,
      failed: 0,
      skipped: 2,
    });
  });

  it('refuses to send to nobody', async () => {
    await setOperatorEmail(true);
    const response = await asOperator(NOTICES, 'POST', notice());
    expect(response.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await jsonOf(asOperator(NOTICES))).toEqual({ notices: [] });
  });
});

describe('sending a service notice', () => {
  it('tests a draft on the operator alone, and stores nothing', async () => {
    const harbor = await customer('Harbor');
    await setOperatorEmail(true);
    const { id: _id, ...draft } = notice();
    expect(await statusOf(asOperator(`${NOTICES}/test`, 'POST', draft))).toBe(
      HTTP_STATUS.NO_CONTENT,
    );
    expect(addresses(mailWorker.mails)).toEqual([OPERATOR_EMAIL]);
    expect(addresses(mailWorker.mails)).not.toContain(harbor.owner.email);
    expect(mailWorker.mails[0]?.subject).toBe('Test: Prices change on March 1');
    expect(mailWorker.mails[0]?.text).toContain(draft.body);
    expect(await jsonOf(asOperator(NOTICES))).toEqual({ notices: [] });
  });

  it('sends no test to an address the operator has not confirmed', async () => {
    await setOperatorEmail(false, 'not-yet@example.test');
    const { id: _id, ...draft } = notice();
    expect(await statusOf(asOperator(`${NOTICES}/test`, 'POST', draft))).toBe(
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(mailWorker.mails).toEqual([]);
  });

  it('says so when the test does not go out', async () => {
    await setOperatorEmail(true);
    const down = identityWorker({ EMAIL: { send: refuse } });
    const { id: _id, ...draft } = notice();
    const response = await down.call(`${NOTICES}/test`, {
      method: 'POST',
      cookies: { [SESSION_COOKIE_NAME]: operatorCookie },
      json: draft,
    });
    expect(response.status).toBe(HTTP_STATUS.BAD_GATEWAY);
    expect(await errorCode(response)).toBe(API_ERROR.MAIL_UNAVAILABLE);
  });

  it('keeps what was said, lists it, and enters it in the audit log', async () => {
    await customer('Harbor');
    const input = notice({ kind: 'terms', subject: 'New terms', body: 'One.\r\n\r\nTwo.' });
    const stored = await sendNotice(input);
    expect(stored).toMatchObject({
      id: input.id,
      kind: 'terms',
      subject: 'New terms',
      body: 'One.\n\nTwo.',
      organizations: 1,
      recipients: 1,
      sent: 0,
      waiting: 1,
      failed: 0,
      skipped: 0,
    });
    const { body: _body, ...listed } = stored;
    expect(await jsonOf(asOperator(NOTICES))).toEqual({ notices: [listed] });
    expect(await readNotice(input.id)).toEqual(stored);
    const { events } = await apiClient(operatorCookie)<{ events: { detail: string }[] }>(
      '/api/audit?action=service_notice_sent',
    );
    expect(events[0]?.detail).toBe('terms: “New terms” to 1 person in 1 organization');
    expect(await statusOf(asOperator(`${NOTICES}/${crypto.randomUUID()}`))).toBe(
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('makes one notice of a request sent twice, and refuses its id for other words', async () => {
    await customer('Harbor');
    const input = notice();
    const first = await sendNotice(input);
    await customer('Later');
    const again = await asOperator(NOTICES, 'POST', input);
    expect(again.status).toBe(HTTP_STATUS.OK);
    expect(await again.json()).toEqual({ notice: first });
    expect(await deliveries(input.id)).toHaveLength(1);
    expect(await statusOf(asOperator(NOTICES, 'POST', { ...input, body: 'Something else.' }))).toBe(
      HTTP_STATUS.CONFLICT,
    );
    expect(await readNotice(input.id)).toEqual(first);
  });

  it('refuses a subject of two lines, an empty body, and words past their limits', async () => {
    await customer('Harbor');
    for (const wrong of [
      { subject: 'Prices\nBcc: everyone' },
      { subject: 'x'.repeat(SERVICE_NOTICE_SUBJECT_MAX_LENGTH + 1) },
      { body: ' \n ' },
    ]) {
      expect(await statusOf(asOperator(NOTICES, 'POST', notice(wrong)))).toBe(
        HTTP_STATUS.BAD_REQUEST,
      );
    }
    expect(await jsonOf(asOperator(NOTICES))).toEqual({ notices: [] });
  });

  it('needs mail to be set up, and counts against the account’s mails an hour', async () => {
    await customer('Harbor');
    const bare = await apiClient(operatorCookie)<{ error: string }>(
      NOTICES,
      { method: 'POST', json: notice() },
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
    expect(bare.error).toBe(API_ERROR.MAIL_UNAVAILABLE);
    const statuses: number[] = [];
    // The refusal above was one of the hour's.
    for (let sent = 1; sent <= ACCOUNT_MAILS_PER_HOUR; sent += 1) {
      statuses.push(await statusOf(asOperator(NOTICES, 'POST', notice())));
    }
    expect(statuses.at(-2)).toBe(HTTP_STATUS.CREATED);
    expect(statuses.at(-1)).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
  });
});

describe('the scheduled sending of service notices', () => {
  it('goes out with the cron run, once', async () => {
    const harbor = await customer('Harbor');
    const stored = await sendNotice();
    const { sender, mails } = mailing();
    const withMail = { ...env, MAIL_FROM, EMAIL: sender };
    const run = async (seconds: number) => {
      await worker.scheduled(
        createScheduledController({ scheduledTime: new Date(seconds * MILLISECONDS_PER_SECOND) }),
        withMail,
        createExecutionContext(),
      );
    };
    const now = nowSeconds();
    await run(now);
    await run(now + SECONDS_PER_MINUTE);
    expect(addresses(mails)).toEqual([harbor.owner.email]);
    expect(await readNotice(stored.id)).toMatchObject({ sent: 1, waiting: 0, failed: 0 });
  });

  it('sends a bounded batch a run and goes on in the next', async () => {
    const harbor = await customer('Harbor');
    const left = 3;
    for (let index = 1; index < SERVICE_NOTICE_BATCH + left; index += 1) {
      await person(harbor.id, `crew-${String(index)}`, 'admin');
    }
    const stored = await sendNotice();
    const { config, mails } = mailing();
    const now = nowSeconds();
    expect(await sendDueNotices(env.DB, config, now)).toBe(SERVICE_NOTICE_BATCH);
    expect(await readNotice(stored.id)).toMatchObject({
      sent: SERVICE_NOTICE_BATCH,
      waiting: left,
    });
    expect(await sendDueNotices(env.DB, config, now)).toBe(left);
    expect(await sendDueNotices(env.DB, config, now)).toBe(0);
    expect(new Set(addresses(mails)).size).toBe(SERVICE_NOTICE_BATCH + left);
    expect(mails).toHaveLength(SERVICE_NOTICE_BATCH + left);
  });

  it('mails each person once when two runs overlap', async () => {
    const harbor = await customer('Harbor');
    for (const name of ['anna', 'bert', 'cleo', 'dora']) {
      await person(harbor.id, name, 'admin');
    }
    const stored = await sendNotice();
    const now = nowSeconds();
    // The second run starts while the first one's first mail is still going out,
    // when both have read the same deliveries as due or could have.
    let second: Promise<number> | undefined;
    const { config, mails } = mailing(async () => {
      second ??= sendDueNotices(env.DB, config, now);
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    });
    const first = await sendDueNotices(env.DB, config, now);
    expect(first + ((await second) ?? 0)).toBe(5);
    expect(mails).toHaveLength(5);
    expect(new Set(addresses(mails)).size).toBe(5);
    expect(await readNotice(stored.id)).toMatchObject({ sent: 5, waiting: 0, failed: 0 });
  });

  it('gives a delivery to one claim only', async () => {
    await customer('Harbor');
    await sendNotice();
    const now = nowSeconds();
    const [due] = await listDueNoticeDeliveries(env.DB, now, SERVICE_NOTICE_BATCH);
    if (due === undefined) {
      throw new Error('nothing was due');
    }
    expect(await claimNoticeDelivery(env.DB, due, now)).toBe(true);
    expect(await claimNoticeDelivery(env.DB, due, now)).toBe(false);
  });

  it('fails a delivery whose run stopped after claiming it, and never sends it again', async () => {
    await customer('Harbor');
    const stored = await sendNotice();
    const now = nowSeconds();
    const [due] = await listDueNoticeDeliveries(env.DB, now, SERVICE_NOTICE_BATCH);
    if (due === undefined) {
      throw new Error('nothing was due');
    }
    await claimNoticeDelivery(env.DB, due, now);
    const { config, mails } = mailing();
    // Its run may still be going: it is let be.
    await sendDueNotices(env.DB, config, now + SERVICE_NOTICE_CLAIM_SECONDS - 1);
    expect(await readNotice(stored.id)).toMatchObject({ waiting: 1, failed: 0 });
    await sendDueNotices(env.DB, config, now + SERVICE_NOTICE_CLAIM_SECONDS);
    expect(await readNotice(stored.id)).toMatchObject({ waiting: 0, failed: 1 });
    expect(mails).toEqual([]);
  });

  it('tries a refused mail again, longer apart each time, and then gives up on it', async () => {
    await customer('Harbor');
    const stored = await sendNotice();
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // Each refusal is logged; the test reads the rows.
    });
    const tries = vi.fn(refuse);
    const { config } = mailing(tries);
    let at = nowSeconds();
    await sendDueNotices(env.DB, config, at);
    for (const [index, wait] of SERVICE_NOTICE_RETRY_MINUTES.entries()) {
      expect(await readNotice(stored.id)).toMatchObject({ waiting: 1, failed: 0 });
      at += wait * SECONDS_PER_MINUTE;
      await sendDueNotices(env.DB, config, at - 1);
      expect(tries).toHaveBeenCalledTimes(index + 1);
      await sendDueNotices(env.DB, config, at);
      expect(tries).toHaveBeenCalledTimes(index + 2);
    }
    expect(await readNotice(stored.id)).toMatchObject({ sent: 0, waiting: 0, failed: 1 });
    await sendDueNotices(env.DB, config, at + LAST_ATTEMPT_AFTER * SECONDS_PER_MINUTE);
    expect(tries).toHaveBeenCalledTimes(SERVICE_NOTICE_RETRY_MINUTES.length + 1);
    vi.restoreAllMocks();
  });

  it('counts a mail that went on its second try as sent, and one refusal costs the others nothing', async () => {
    const harbor = await customer('Harbor');
    const admin = await person(harbor.id, 'harbor-admin', 'admin');
    const stored = await sendNotice();
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // The one refusal is logged; the test reads the counts.
    });
    const now = nowSeconds();
    const flaky = mailing(async (mail) => {
      await (mail.to === admin.email ? refuse() : Promise.resolve());
    });
    expect(await sendDueNotices(env.DB, flaky.config, now)).toBe(1);
    expect(await readNotice(stored.id)).toMatchObject({ sent: 1, waiting: 1, failed: 0 });
    const { config, mails } = mailing();
    await sendDueNotices(
      env.DB,
      config,
      now + SERVICE_NOTICE_RETRY_MINUTES[0] * SECONDS_PER_MINUTE,
    );
    expect(addresses(mails)).toEqual([admin.email]);
    expect(await readNotice(stored.id)).toMatchObject({ sent: 2, waiting: 0, failed: 0 });
    vi.restoreAllMocks();
  });

  it('waits while mail is not set up', async () => {
    await customer('Harbor');
    const stored = await sendNotice();
    expect(await sendDueNotices(env.DB, { ...loadConfig(env), mail: null }, nowSeconds())).toBe(0);
    expect(await deliveries(stored.id)).toMatchObject([{ status: 'waiting', attempts: 0 }]);
  });
});

describe('what a service notice keeps', () => {
  it('holds no address, and loses a purged organization’s deliveries but not its counts', async () => {
    const harbor = await customer('Harbor');
    const pier = await customer('Pier');
    const stored = await sendNotice();
    const { config } = mailing();
    await sendDueNotices(env.DB, config, nowSeconds());
    const columns = await env.DB.prepare(
      "SELECT name FROM pragma_table_info('service_notice_deliveries')",
    ).all<{ name: string }>();
    expect(columns.results.map((column) => column.name)).not.toContain('email');
    await purgeOrganization(env.DB, env.PHOTOS, env.APP_NAME, harbor.id, 'test');
    expect(await deliveries(stored.id)).toEqual([
      { user_id: pier.owner.id, status: 'sent', attempts: 1 },
    ]);
    expect(await readNotice(stored.id)).toMatchObject({
      organizations: 2,
      recipients: 2,
      sent: 2,
      skipped: 0,
    });
  });

  it('reads the address when the mail goes, not when the notice was written', async () => {
    const harbor = await customer('Harbor');
    await sendNotice();
    await env.DB.batch(setEmailStatements(env.DB, harbor.owner.id, 'moved@customer.test', true));
    const [due] = await listDueNoticeDeliveries(env.DB, nowSeconds(), SERVICE_NOTICE_BATCH);
    if (due === undefined) {
      throw new Error('nothing was due');
    }
    expect(await readAddressedNotice(env.DB, due)).toMatchObject({
      email: 'moved@customer.test',
      organizations: ['Harbor'],
    });
  });
});

describe('who may read and send service notices', () => {
  const { id: _id, ...draft } = notice();
  const routes: readonly (readonly [path: string, method: string, json?: unknown])[] = [
    [NOTICES, 'GET'],
    [`${NOTICES}/audience`, 'GET'],
    [`${NOTICES}/${crypto.randomUUID()}`, 'GET'],
    [`${NOTICES}/test`, 'POST', draft],
    [NOTICES, 'POST', notice()],
  ];

  it('refuses a customer’s owner and the installation’s own plain member', async () => {
    const tenant = await createTenant('notice-outsider', PASSWORD);
    const member = await addAccount(apiClient(operatorCookie), 'notice-member', PASSWORD);
    const memberCookie = await signInAs(member.username, PASSWORD);
    for (const cookie of [tenant.cookie, memberCookie]) {
      for (const [path, method, json] of routes) {
        const response = await mailWorker.call(path, {
          method,
          cookies: { [SESSION_COOKIE_NAME]: cookie },
          ...(json === undefined ? {} : { json }),
        });
        expect(response.status, `${method} ${path}`).toBe(HTTP_STATUS.FORBIDDEN);
        expect(await response.json()).toMatchObject({
          message: 'Only the platform operator can access platform administration',
        });
      }
    }
    expect(mailWorker.mails).toEqual([]);
    expect(await jsonOf(asOperator(NOTICES))).toEqual({ notices: [] });
  });
});
