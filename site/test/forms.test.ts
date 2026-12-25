// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createScheduledController } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import {
  CONTACT_PER_WINDOW,
  FEEDBACK_PER_WINDOW,
  RATE_ROW_RETENTION_SECONDS,
  WAITLIST_PER_WINDOW,
} from '../constants.ts';
import { freshIp, post, rows } from './helpers.ts';

// The site's three form routes in real workerd with the site's own D1
// (site/worker/index.ts): what a valid submission stores, and every way one
// is refused before anything is stored.

const WAITLIST = {
  email: ' Ana@Example.COM ',
  company: 'Ruiz IT',
  role: 'Owner',
  turnstileToken: 'pass:waitlist',
};
const CONTACT = {
  name: 'Ana Ruiz',
  email: 'ana@example.com',
  topic: 'support',
  message: 'The labels page will not print on my phone.',
  turnstileToken: 'pass:contact',
};

async function errorOf(
  response: Response,
): Promise<{ error: string; message: string; requestId: string; issues?: { field: string }[] }> {
  return await response.json();
}

async function codeOf(response: Response): Promise<string> {
  const reply = await errorOf(response);
  return reply.error;
}

async function statusOf(pending: Promise<Response>): Promise<number> {
  const response = await pending;
  return response.status;
}

describe('POST /api/waitlist', () => {
  it('stores a new address once, lower-cased and trimmed, and answers 201', async () => {
    const ip = freshIp();
    const first = await post('/api/waitlist', WAITLIST, { ip });
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ ok: true });
    const again = await post('/api/waitlist', { ...WAITLIST, company: '', role: 'CTO' }, { ip });
    expect(again.status).toBe(201);
    const stored = await rows<{
      email: string;
      company: string;
      role: string;
      notified_at: string | null;
    }>('SELECT email, company, role, notified_at FROM waitlist WHERE email = ?', 'ana@example.com');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ email: 'ana@example.com', company: 'Ruiz IT', role: 'CTO' });
    // The owner was mailed about the new address (Email Service took it).
    expect(stored[0]?.notified_at).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
  });

  it('refuses a bad address with the field named, and stores nothing', async () => {
    const response = await post(
      '/api/waitlist',
      { ...WAITLIST, email: 'not-an-address' },
      { ip: freshIp() },
    );
    expect(response.status).toBe(400);
    const body = await errorOf(response);
    expect(body.error).toBe('validation');
    expect(body.issues?.map((issue) => issue.field)).toEqual(['email']);
    expect(await rows('SELECT id FROM waitlist WHERE email = ?', 'not-an-address')).toEqual([]);
  });

  it('refuses a token Turnstile does not pass, and one minted for the other form or another host', async () => {
    for (const token of ['forged', 'pass:contact', 'pass:waitlist@evil.test']) {
      const response = await post(
        '/api/waitlist',
        { ...WAITLIST, email: `t-${token.length.toString()}@example.com`, turnstileToken: token },
        { ip: freshIp() },
      );
      expect(response.status).toBe(403);
      expect(await codeOf(response)).toBe('turnstile_failed');
    }
    expect(await rows("SELECT id FROM waitlist WHERE email LIKE 't-%'")).toEqual([]);
  });

  it('answers a filled honeypot as a success and keeps nothing', async () => {
    const response = await post(
      '/api/waitlist',
      { ...WAITLIST, email: 'bot@example.com', website: 'https://spam.example' },
      { ip: freshIp() },
    );
    expect(response.status).toBe(201);
    expect(await rows('SELECT id FROM waitlist WHERE email = ?', 'bot@example.com')).toEqual([]);
  });

  it('limits one address to the hourly allowance and says when to come back', async () => {
    const ip = freshIp();
    for (let attempt = 0; attempt < WAITLIST_PER_WINDOW; attempt += 1) {
      const response = await post(
        '/api/waitlist',
        { ...WAITLIST, email: `r${String(attempt)}@example.com` },
        { ip },
      );
      expect(response.status).toBe(201);
    }
    const refused = await post('/api/waitlist', { ...WAITLIST, email: 'over@example.com' }, { ip });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await codeOf(refused)).toBe('rate_limited');
    expect(await rows('SELECT id FROM waitlist WHERE email = ?', 'over@example.com')).toEqual([]);
    // Another address is not held back by the first one's limit.
    expect(
      await statusOf(
        post('/api/waitlist', { ...WAITLIST, email: 'other@example.com' }, { ip: freshIp() }),
      ),
    ).toBe(201);
  });

  it('keeps a hash of the address, never the address itself', async () => {
    const ip = freshIp();
    await post('/api/waitlist', { ...WAITLIST, email: 'hash@example.com' }, { ip });
    const sources = await rows<{ source: string }>('SELECT source FROM rate_events');
    expect(sources.some((row) => row.source.includes(ip))).toBe(false);
    expect(sources.every((row) => /^[0-9a-f]{64}$/u.test(row.source))).toBe(true);
  });
});

describe('POST /api/contact', () => {
  it('stores the message with its topic and answers 201', async () => {
    const response = await post('/api/contact', CONTACT, { ip: freshIp() });
    expect(response.status).toBe(201);
    const stored = await rows<{ name: string; topic: string; message: string }>(
      'SELECT name, topic, message FROM contact_messages WHERE email = ?',
      'ana@example.com',
    );
    expect(stored).toEqual([{ name: 'Ana Ruiz', topic: 'support', message: CONTACT.message }]);
  });

  it('names every field that is wrong', async () => {
    const response = await post(
      '/api/contact',
      { name: ' ', email: 'x', topic: 'billing', message: 'short', turnstileToken: '' },
      { ip: freshIp() },
    );
    expect(response.status).toBe(400);
    const reply = await errorOf(response);
    const fields = reply.issues?.map((issue) => issue.field).toSorted();
    expect(fields).toEqual(['email', 'message', 'name', 'topic', 'turnstileToken']);
  });

  it('has its own hourly allowance', async () => {
    const ip = freshIp();
    for (let attempt = 0; attempt < CONTACT_PER_WINDOW; attempt += 1) {
      expect(await statusOf(post('/api/contact', CONTACT, { ip }))).toBe(201);
    }
    expect(await statusOf(post('/api/contact', CONTACT, { ip }))).toBe(429);
  });
});

describe('POST /api/feedback', () => {
  it('stores the page and the answer and nothing about who gave it', async () => {
    const response = await post(
      '/api/feedback',
      { path: '/help/offline/', helpful: false },
      { ip: freshIp() },
    );
    expect(response.status).toBe(201);
    const stored = await rows<Record<string, unknown>>(
      'SELECT * FROM article_feedback WHERE path = ?',
      '/help/offline/',
    );
    expect(stored).toHaveLength(1);
    expect(Object.keys(stored[0] ?? {}).toSorted()).toEqual([
      'created_at',
      'helpful',
      'id',
      'path',
    ]);
    expect(stored[0]?.['helpful']).toBe(0);
  });

  it('takes only a help article path', async () => {
    for (const path of ['/pricing/', 'https://evil.test/help/x/', '/help/../admin/']) {
      expect(
        await statusOf(post('/api/feedback', { path, helpful: true }, { ip: freshIp() })),
      ).toBe(400);
    }
  });

  it('is limited per address too', async () => {
    const ip = freshIp();
    for (let attempt = 0; attempt < FEEDBACK_PER_WINDOW; attempt += 1) {
      expect(
        await statusOf(post('/api/feedback', { path: '/help/faq/', helpful: true }, { ip })),
      ).toBe(201);
    }
    expect(
      await statusOf(post('/api/feedback', { path: '/help/faq/', helpful: true }, { ip })),
    ).toBe(429);
  });
});

describe('the form routes refuse what is not their own page', () => {
  it('refuses another origin, a cross-site fetch, and a post with no origin', async () => {
    for (const options of [
      { origin: 'https://evil.test' },
      { origin: null },
      { fetchSite: 'cross-site' },
    ]) {
      const response = await post('/api/waitlist', WAITLIST, { ...options, ip: freshIp() });
      expect(response.status).toBe(403);
      expect(await codeOf(response)).toBe('forbidden_origin');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
  });

  it('refuses a form encoding, bad JSON, and an oversized body', async () => {
    const form = await post('/api/waitlist', null, {
      contentType: 'application/x-www-form-urlencoded',
      raw: 'email=a',
      ip: freshIp(),
    });
    expect(form.status).toBe(415);
    const broken = await post('/api/waitlist', null, { raw: '{"email":', ip: freshIp() });
    expect(broken.status).toBe(400);
    expect(await codeOf(broken)).toBe('invalid_json');
    const huge = await post(
      '/api/contact',
      { ...CONTACT, message: 'x'.repeat(20_000) },
      { ip: freshIp() },
    );
    expect(huge.status).toBe(413);
  });

  it('answers other methods with 405 and unknown routes with 404, both as JSON', async () => {
    const { exports } = await import('cloudflare:workers');
    const wrongMethod = await exports.default.fetch(
      new Request('https://cablefolio.com/api/waitlist'),
    );
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('Allow')).toBe('POST');
    expect(await codeOf(wrongMethod)).toBe('method_not_allowed');
    const unknown = await post('/api/nothing', {});
    expect(unknown.status).toBe(404);
    const body = await errorOf(unknown);
    expect(body.error).toBe('not_found');
    expect(body.requestId).toBe(unknown.headers.get('X-Request-Id'));
    expect(unknown.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(unknown.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('the forms say so when they are not set up', () => {
  it('answers 503 forms_unavailable without a Turnstile secret, and stores nothing', async () => {
    const { env } = await import('cloudflare:workers');
    const { default: worker } = await import('../worker/index.ts');
    const response = await worker.fetch(
      new Request('https://cablefolio.com/api/waitlist', {
        method: 'POST',
        headers: {
          Origin: 'https://cablefolio.com',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': freshIp(),
        },
        body: JSON.stringify({ ...WAITLIST, email: 'nosecret@example.com' }),
      }),
      { ...env, TURNSTILE_SECRET: '' },
    );
    expect(response.status).toBe(503);
    expect(await codeOf(response)).toBe('forms_unavailable');
    expect(await rows('SELECT id FROM waitlist WHERE email = ?', 'nosecret@example.com')).toEqual(
      [],
    );
  });

  it('stores a submission without mailing it when mail is not configured', async () => {
    const { env } = await import('cloudflare:workers');
    const { default: worker } = await import('../worker/index.ts');
    const response = await worker.fetch(
      new Request('https://cablefolio.com/api/contact', {
        method: 'POST',
        headers: {
          Origin: 'https://cablefolio.com',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': freshIp(),
        },
        body: JSON.stringify({ ...CONTACT, email: 'nomail@example.com' }),
      }),
      { ...env, MAIL_FROM: '' },
    );
    expect(response.status).toBe(201);
    expect(
      await rows('SELECT notified_at FROM contact_messages WHERE email = ?', 'nomail@example.com'),
    ).toEqual([{ notified_at: null }]);
  });
});

describe('the daily run', () => {
  it('deletes what the privacy policy says is no longer kept, and nothing newer', async () => {
    const { env } = await import('cloudflare:workers');
    const { default: worker } = await import('../worker/index.ts');
    const now = Date.parse('2029-03-31T09:17:00.000Z');
    const add = async (name: string, at: string) => {
      const email = `${name}@retention.example`;
      await env.SITE_DB.batch([
        env.SITE_DB.prepare(
          "INSERT INTO waitlist (id, email, created_at, updated_at) VALUES (?1, ?2, '2020-01-01T00:00:00.000Z', ?3)",
        ).bind(crypto.randomUUID(), email, at),
        env.SITE_DB.prepare(
          "INSERT INTO contact_messages (id, name, email, topic, message, created_at) VALUES (?1, 'A', ?2, 'other', 'Hello there', ?3)",
        ).bind(crypto.randomUUID(), email, at),
      ]);
    };
    await add('old', '2027-03-31T09:16:59.000Z');
    await add('kept', '2027-03-31T09:17:01.000Z');
    await env.SITE_DB.prepare(
      "INSERT INTO rate_events (form, source, at) VALUES ('contact', 'old-source', ?1), ('contact', 'new-source', ?2)",
    )
      .bind(now / 1000 - RATE_ROW_RETENTION_SECONDS - 1, now / 1000 - 60)
      .run();
    await worker.scheduled(createScheduledController({ scheduledTime: new Date(now) }), env);
    const like = '%@retention.example';
    const kept = [{ email: 'kept@retention.example' }];
    expect(await rows('SELECT email FROM waitlist WHERE email LIKE ?', like)).toEqual(kept);
    expect(await rows('SELECT email FROM contact_messages WHERE email LIKE ?', like)).toEqual(kept);
    expect(
      await rows('SELECT source FROM rate_events WHERE source LIKE ? ORDER BY source', '%-source'),
    ).toEqual([{ source: 'new-source' }]);
  });
});
