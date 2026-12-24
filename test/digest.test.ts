// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ORGANIZATION_ID, HTTP_STATUS } from '../shared/constants.ts';
import { setSubscription } from '../worker/db/digests.ts';
import { nextSendDay, unsubscribeToken } from '../worker/digest/compose.ts';
import { loadConfig } from '../worker/env.ts';
import { sendDueDigests } from '../worker/routes/digest.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  errorCode,
  login,
  signInAs,
} from './helpers.ts';
import { addItem, createSite, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { Checklist } from '../shared/schemas/checklist.ts';
import type { DigestSettings } from '../shared/schemas/digest.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { User } from '../shared/schemas/user.ts';

// The expiry digest against the real Worker and D1: the setting (refused
// without mail, which this project has off; test/mail/ has it on), the digest
// each subscriber gets — built from recorded dates under their own client
// scope, archived places and drafts left out, each period sent once — the
// signed one-click unsubscribe, and the checklist due date it reads.

const DAY_MS = 86_400_000;
const SCOPED_PASSWORD = 'scope-phrase-one-2';
const ORIGIN = 'https://docs.example.test';

let api: ApiClient;
let owner: User;
let scoped: User;
let a: Site;
let b: Site;

function day(offset: number): string {
  return new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);
}

/** The next moment a weekly digest is due: next Monday (or today) at 07:00 UTC. */
function nextMonday(): Date {
  return new Date(`${nextSendDay('weekly', new Date())}T07:00:00Z`);
}

interface SentMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly headers: Record<string, string>;
}

function mailConfig(sent: SentMail[]) {
  return {
    ...loadConfig(env),
    mail: {
      from: 'Docs <no-reply@example.com>',
      sender: {
        send: async (message: EmailMessage | EmailMessageBuilder) => {
          if ('subject' in message) {
            sent.push({
              to: typeof message.to === 'string' ? message.to : JSON.stringify(message.to),
              subject: message.subject,
              text: message.text ?? '',
              headers: message.headers ?? {},
            });
          }
          return await Promise.resolve({ messageId: 'm' });
        },
      },
    },
  };
}

async function warrantyDevice(site: Site, name: string): Promise<void> {
  const item = await addItem(api, `/api/rooms/${site.room}`, 'switch', name, {});
  await api(`/api/items/${item.id}`, { method: 'PATCH', json: { warrantyEnds: day(10) } });
}

/** The status a request through the Worker answers with. */
async function statusOf(path: string, init: Parameters<typeof call>[1]): Promise<number> {
  const response = await call(path, init);
  return response.status;
}

beforeAll(async () => {
  api = apiClient(await login());
  a = await createSite(api, { client: 'Digest Alpha', property: 'Alpha HQ' });
  b = await createSite(api, { client: 'Digest Beta', property: 'Beta HQ' });
  await warrantyDevice(a, 'Alpha core');
  await warrantyDevice(b, 'Beta core');
  await api(
    `/api/clients/${a.client}/records`,
    { method: 'POST', json: { kind: 'domain', name: 'alpha.example', expiresOn: day(20) } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/clients/${b.client}/articles`,
    { method: 'POST', json: { title: 'Beta runbook', reviewBy: day(-5) } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/clients/${a.client}/articles`,
    { method: 'POST', json: { title: 'Alpha draft notes', reviewBy: day(-5), draft: true } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/properties/${a.property}/checklists`,
    { method: 'POST', json: { name: 'Alpha handover', template: 'custom', dueOn: day(-3) } },
    HTTP_STATUS.CREATED,
  );
  const { user } = await api<{ user: User }>('/api/users/me');
  await env.DB.prepare("UPDATE users SET email = 'owner@example.com' WHERE id = ?1")
    .bind(user.id)
    .run();
  owner = user;
  scoped = await addAccount(api, 'alpha-only', SCOPED_PASSWORD, 'user');
  await api(`/api/users/${scoped.id}`, {
    method: 'PATCH',
    json: { clientScope: a.client, email: 'alpha@example.com' },
  });
  await setSubscription(env.DB, DEFAULT_ORGANIZATION_ID, owner.id, 'weekly', ORIGIN);
  await setSubscription(env.DB, DEFAULT_ORGANIZATION_ID, scoped.id, 'weekly', ORIGIN);
});

describe('the digest setting', () => {
  it('says mail is off, refuses to turn the digest on without it, and lets it go off', async () => {
    const settings = await api<DigestSettings>('/api/users/me/digest');
    expect(settings).toMatchObject({
      frequency: 'weekly',
      mail: false,
      email: 'owner@example.com',
    });
    const refused = await call('/api/users/me/digest', {
      method: 'PUT',
      cookie: await login(),
      json: { frequency: 'monthly' },
    });
    expect(refused.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await errorCode(refused)).toBe('mail_unavailable');
    const invalid = await call('/api/users/me/digest', {
      method: 'PUT',
      cookie: await login(),
      json: { frequency: 'daily' },
    });
    expect(invalid.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('is refused to an API token and to a portal account', async () => {
    const { secret } = await api<{ secret: string }>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'digest token', scope: 'write' } },
      HTTP_STATUS.CREATED,
    );
    const viaToken = await call('/api/users/me/digest', { bearer: secret });
    expect(viaToken.status).toBe(HTTP_STATUS.FORBIDDEN);
    await api(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'alpha-portal',
          email: '',
          role: 'client',
          password: SCOPED_PASSWORD,
          mustChangePassword: false,
          clientScope: a.client,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const portal = await signInAs('alpha-portal', SCOPED_PASSWORD);
    expect(await statusOf('/api/users/me/digest', { cookie: portal })).toBe(HTTP_STATUS.FORBIDDEN);
  });
});

describe('the digest', () => {
  it('sends each subscriber what is due under their own scope, with links back, once a period', async () => {
    const sent: SentMail[] = [];
    const monday = nextMonday();
    expect(
      await sendDueDigests(
        env.DB,
        mailConfig(sent),
        DEFAULT_ORGANIZATION_ID,
        new Date(monday.getTime() - 60_000),
      ),
    ).toBe(0);
    expect(await sendDueDigests(env.DB, mailConfig(sent), DEFAULT_ORGANIZATION_ID, monday)).toBe(2);
    const ownerMail = sent.find((mail) => mail.to === 'owner@example.com');
    const scopedMail = sent.find((mail) => mail.to === 'alpha@example.com');
    expect(ownerMail?.text).toContain('Alpha core');
    expect(ownerMail?.text).toContain('Beta core');
    expect(ownerMail?.text).toContain('Beta runbook');
    expect(ownerMail?.text).toContain('alpha.example');
    expect(ownerMail?.text).toContain('Alpha handover');
    expect(ownerMail?.text).toContain(`${ORIGIN}/checklists/`);
    expect(ownerMail?.text).not.toContain('Alpha draft notes');
    expect(scopedMail?.text).toContain('Alpha core');
    // The lines that name the other client, in full, so a failure shows what leaked.
    expect(scopedMail?.text.split('\n').filter((line) => line.includes('Beta'))).toEqual([]);
    expect(scopedMail?.subject).toMatch(/^Your weekly .+ digest for .+: \d+ things due$/u);
    expect(scopedMail?.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(
      await sendDueDigests(
        env.DB,
        mailConfig(sent),
        DEFAULT_ORGANIZATION_ID,
        new Date(monday.getTime() + 300_000),
      ),
    ).toBe(0);
    const settings = await api<DigestSettings>('/api/users/me/digest');
    expect(settings.lastSentAt).not.toBeNull();
    expect(settings.lastCount).toBeGreaterThanOrEqual(5);
  });

  it('leaves an archived client out, and sends nothing when nothing is due', async () => {
    await api(`/api/clients/${b.client}/archive`, { method: 'POST' });
    const sent: SentMail[] = [];
    const nextWeek = new Date(nextMonday().getTime() + 7 * DAY_MS);
    await env.DB.prepare('UPDATE digest_subscriptions SET last_period = NULL').run();
    await sendDueDigests(env.DB, mailConfig(sent), DEFAULT_ORGANIZATION_ID, nextWeek);
    expect(sent.find((mail) => mail.to === 'owner@example.com')?.text).not.toContain('Beta core');
    await api(`/api/clients/${b.client}/unarchive`, { method: 'POST' });
    const quiet = await addAccount(api, 'quiet-one', SCOPED_PASSWORD, 'user');
    const { client } = await api<{ client: { id: string } }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Nothing Due Co' } },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/users/${quiet.id}`, {
      method: 'PATCH',
      json: { clientScope: client.id, email: 'quiet@example.com' },
    });
    await setSubscription(env.DB, DEFAULT_ORGANIZATION_ID, quiet.id, 'monthly', ORIGIN);
    const firstOfMonth = new Date(`${nextSendDay('monthly', new Date())}T07:00:00Z`);
    const later: SentMail[] = [];
    await sendDueDigests(env.DB, mailConfig(later), DEFAULT_ORGANIZATION_ID, firstOfMonth);
    expect(later.some((mail) => mail.to === 'quiet@example.com')).toBe(false);
  });

  it('sends nothing at all when mail is not set up', async () => {
    await env.DB.prepare('UPDATE digest_subscriptions SET last_period = NULL').run();
    expect(
      await sendDueDigests(env.DB, loadConfig(env), DEFAULT_ORGANIZATION_ID, nextMonday()),
    ).toBe(0);
  });
});

describe('unsubscribing from the digest', () => {
  it('asks on GET, refuses a press from another site, and unsubscribes on the one-click POST', async () => {
    const token = await unsubscribeToken(loadConfig(env).sessionSecret, {
      userId: scoped.id,
      organizationId: DEFAULT_ORGANIZATION_ID,
    });
    const page = await call(`/share/unsubscribe/${token}`);
    expect(page.status).toBe(HTTP_STATUS.OK);
    expect(page.headers.get('Content-Security-Policy')).toContain("form-action 'self'");
    expect(await page.text()).toContain('<form method="post">');
    const crossSite = await call(`/share/unsubscribe/${token}`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    });
    expect(crossSite.status).toBe(HTTP_STATUS.FORBIDDEN);
    const scopedApi = apiClient(await signInAs('alpha-only', SCOPED_PASSWORD));
    const before = await scopedApi<DigestSettings>('/api/users/me/digest');
    expect(before.frequency).toBe('weekly');
    const oneClick = await call(`/share/unsubscribe/${token}`, {
      method: 'POST',
      headers: {
        Origin: 'https://mail.example',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'List-Unsubscribe=One-Click',
    });
    expect(oneClick.status).toBe(HTTP_STATUS.OK);
    const after = await scopedApi<DigestSettings>('/api/users/me/digest');
    expect(after.frequency).toBe('off');
    const { events } = await api<AuditList>('/api/audit?action=digest_unsubscribed');
    expect(events[0]).toMatchObject({ actorUsername: 'alpha-only' });
  });

  it('unsubscribes from its own page, and answers a forged link with the same refusal', async () => {
    const token = await unsubscribeToken(loadConfig(env).sessionSecret, {
      userId: owner.id,
      organizationId: DEFAULT_ORGANIZATION_ID,
    });
    const pressed = await call(`/share/unsubscribe/${token}`, { method: 'POST' });
    expect(pressed.status).toBe(HTTP_STATUS.OK);
    const mine = await api<DigestSettings>('/api/users/me/digest');
    expect(mine.frequency).toBe('off');
    const forged = await call(`/share/unsubscribe/${token.slice(0, -2)}xx`);
    expect(forged.status).toBe(HTTP_STATUS.NOT_FOUND);
    const forgedPost = await call(`/share/unsubscribe/${token.slice(0, -2)}xx`, { method: 'POST' });
    expect(forgedPost.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

describe('a checklist’s due date', () => {
  it('is set, changed, and cleared, and an overdue open list needs attention', async () => {
    const { checklist } = await api<{ checklist: Checklist }>(
      `/api/properties/${b.property}/checklists`,
      { method: 'POST', json: { name: 'Beta survey', template: 'custom', dueOn: day(-2) } },
      HTTP_STATUS.CREATED,
    );
    expect(checklist.dueOn).toBe(day(-2));
    const attention = await api<Attention>('/api/attention');
    const row = attention.checklistsOverdue.rows.find((entry) => entry.name === 'Beta survey');
    expect(row).toMatchObject({
      type: 'property',
      id: b.property,
      href: `/checklists/${checklist.id}`,
    });
    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.checklistsOverdue).toBeGreaterThanOrEqual(2);
    const { checklist: later } = await api<{ checklist: Checklist }>(
      `/api/checklists/${checklist.id}`,
      { method: 'PATCH', json: { dueOn: day(30) } },
    );
    expect(later.dueOn).toBe(day(30));
    const after = await api<Attention>('/api/attention');
    expect(after.checklistsOverdue.rows.some((entry) => entry.name === 'Beta survey')).toBe(false);
    const { checklist: cleared } = await api<{ checklist: Checklist }>(
      `/api/checklists/${checklist.id}`,
      { method: 'PATCH', json: { dueOn: null } },
    );
    expect(cleared.dueOn).toBeNull();
    const empty = await statusOf(`/api/checklists/${checklist.id}`, {
      method: 'PATCH',
      cookie: await login(),
      json: {},
    });
    expect(empty).toBe(HTTP_STATUS.BAD_REQUEST);
  });
});
