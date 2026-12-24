// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { verifyTurnstile } from './turnstile.ts';

const CHECK = {
  secret: 's',
  token: 't',
  ip: '203.0.113.7',
  action: 'waitlist',
  hostname: 'cablefolio.com',
};

function answering(status: number, body: unknown): { fetcher: typeof fetch; sent: FormData[] } {
  const sent: FormData[] = [];
  const fetcher: typeof fetch = (_input, init) => {
    if (init?.body instanceof FormData) {
      sent.push(init.body);
    }
    return Promise.resolve(Response.json(body, { status }));
  };
  return { fetcher, sent };
}

describe('verifyTurnstile', () => {
  it('passes a token Turnstile accepts for this action on this hostname, sending the secret and the address', async () => {
    const { fetcher, sent } = answering(200, {
      success: true,
      action: 'waitlist',
      hostname: 'cablefolio.com',
    });
    expect(await verifyTurnstile(CHECK, fetcher)).toEqual({ ok: true });
    expect(sent[0]?.get('secret')).toBe('s');
    expect(sent[0]?.get('response')).toBe('t');
    expect(sent[0]?.get('remoteip')).toBe('203.0.113.7');
  });

  it('refuses a token Turnstile refuses, one for another action or host, and an unreadable answer', async () => {
    const cases: [number, unknown, RegExp][] = [
      [200, { success: false, 'error-codes': ['timeout-or-duplicate'] }, /timeout-or-duplicate/u],
      [200, { success: true, action: 'contact', hostname: 'cablefolio.com' }, /another action/u],
      [200, { success: true, action: 'waitlist', hostname: 'evil.test' }, /another hostname/u],
      [200, { nonsense: true }, /not understood/u],
      [500, {}, /answered 500/u],
    ];
    for (const [status, body, reason] of cases) {
      const outcome = await verifyTurnstile(CHECK, answering(status, body).fetcher);
      expect(outcome.ok).toBe(false);
      expect(outcome.ok ? '' : outcome.reason).toMatch(reason);
    }
  });
});
