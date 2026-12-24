// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { pageCsp, withHeaders } from './headers.ts';
import { apexRedirect, permanentSlashRedirect } from './hosts.ts';
import { contactMail, notifyOwner, waitlistMail } from './notify.ts';

const BOOT = "'sha256-abc='";

describe('pageCsp', () => {
  it('allows scripts from this origin and the inline theme script by hash, and nothing inline otherwise', () => {
    const csp = pageCsp({ path: '/', bootHash: BOOT, turnstile: false, analytics: false });
    expect(csp).toContain(`script-src 'self' ${BOOT};`);
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe');
  });

  it('adds Turnstile only on a form page with a key, and analytics only with a token', () => {
    expect(
      pageCsp({ path: '/support/', bootHash: BOOT, turnstile: true, analytics: false }),
    ).toContain('frame-src https://challenges.cloudflare.com');
    expect(
      pageCsp({ path: '/pricing/', bootHash: BOOT, turnstile: true, analytics: false }),
    ).not.toContain('challenges.cloudflare.com');
    const withAnalytics = pageCsp({ path: '/', bootHash: BOOT, turnstile: false, analytics: true });
    expect(withAnalytics).toContain('https://static.cloudflareinsights.com');
    expect(withAnalytics).toContain("connect-src 'self' https://cloudflareinsights.com");
  });
});

/** The asset layer serving a page as asked. */
const page = async (): Promise<Response> => await Promise.resolve(new Response('page'));
/** The asset layer sending a page on to its address with the slash. */
const slashed = async (request: Request): Promise<Response> =>
  await Promise.resolve(
    new Response(null, {
      status: 307,
      headers: { Location: `${new URL(request.url).pathname}/` },
    }),
  );

describe('the redirects', () => {
  it('sends www to the apex permanently, path and query kept, and leaves the apex alone', async () => {
    const redirect = await apexRedirect(new URL('https://www.cablefolio.com/help/?q=x'), page);
    expect(redirect?.status).toBe(301);
    expect(redirect?.headers.get('Location')).toBe('https://cablefolio.com/help/?q=x');
    expect(await apexRedirect(new URL('https://cablefolio.com/'), page)).toBeNull();
  });

  it('sends a www page asked for without its slash to the apex address with it, in one hop', async () => {
    const asked: Request[] = [];
    const redirect = await apexRedirect(
      new URL('https://www.cablefolio.com/pricing?plan=pro'),
      async (request) => {
        asked.push(request);
        return await slashed(request);
      },
    );
    expect(redirect?.status).toBe(301);
    expect(redirect?.headers.get('Location')).toBe('https://cablefolio.com/pricing/?plan=pro');
    expect(asked.map((request) => [request.method, new URL(request.url).pathname])).toEqual([
      ['HEAD', '/pricing'],
    ]);
  });

  it('turns the asset layer’s temporary slash redirect into a permanent one, and nothing else', () => {
    const url = new URL('https://cablefolio.com/pricing?plan=pro');
    const moved = permanentSlashRedirect(
      url,
      new Response(null, { status: 307, headers: { Location: '/pricing/' } }),
    );
    expect(moved?.status).toBe(301);
    expect(moved?.headers.get('Location')).toBe('/pricing/?plan=pro');
    expect(permanentSlashRedirect(url, new Response('ok'))).toBeNull();
    expect(
      permanentSlashRedirect(
        url,
        new Response(null, { status: 307, headers: { Location: '/elsewhere/' } }),
      ),
    ).toBeNull();
  });
});

describe('the owner’s notifications', () => {
  it('go to the owner, never to the address a visitor typed, and quote the stored row', () => {
    const waitlist = waitlistMail(
      'owner@cablefolio.test',
      { email: 'ana@example.com', company: '', role: 'CTO', turnstileToken: 't' },
      'row-1',
    );
    expect(waitlist.to).toBe('owner@cablefolio.test');
    expect(waitlist.text).toContain('Company: (not given)');
    expect(waitlist.text).toContain('Row: waitlist row-1');
    expect(waitlist.text).not.toContain('turnstile');
    const contact = contactMail(
      'owner@cablefolio.test',
      {
        name: 'Ana',
        email: 'ana@example.com',
        topic: 'security',
        message: 'Found something.',
        turnstileToken: 't',
      },
      'row-2',
    );
    expect(contact.to).toBe('owner@cablefolio.test');
    expect(contact.subject).toBe('Cablefolio security: Ana');
    expect(contact.text).toContain('From: Ana <ana@example.com>');
    // The same words as an HTML document, as every mail the app sends has
    // (worker/email/document.ts): its title the subject, each line a
    // paragraph, and what the visitor typed escaped.
    expect(contact.html).toContain('<title>Cablefolio security: Ana</title>');
    expect(contact.html).toContain(
      '<p style="margin:0 0 16px">From: Ana &lt;ana@example.com&gt;</p>',
    );
    expect(contact.html).not.toContain('<ana@example.com>');
    expect(waitlist.html).toContain('Row: waitlist row-1</p>');
  });
});

describe('withHeaders', () => {
  it('sets its headers over the response’s own and keeps the body and status', async () => {
    const original = new Response('body', {
      status: 404,
      headers: { 'X-Content-Type-Options': 'old', Vary: 'Accept' },
    });
    const copy = withHeaders(original, { 'X-Content-Type-Options': 'nosniff' });
    expect(copy.status).toBe(404);
    expect(copy.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(copy.headers.get('Vary')).toBe('Accept');
    expect(await copy.text()).toBe('body');
  });
});

describe('notifyOwner', () => {
  it('hands the mail to Email Service from the configured sender, and lets a refusal through to the caller', async () => {
    const sent: unknown[] = [];
    const sender = {
      send: (message: unknown) => {
        sent.push(message);
        return Promise.resolve({ messageId: 'm-1' });
      },
    } as unknown as SendEmail;
    const mail = waitlistMail(
      'owner@cablefolio.test',
      { email: 'ana@example.com', company: 'Ruiz IT', role: '', turnstileToken: 't' },
      'row-1',
    );
    await notifyOwner(
      { sender, from: 'Cablefolio <no-reply@cablefolio.test>', to: 'owner@cablefolio.test' },
      mail,
    );
    expect(sent).toEqual([
      {
        from: { name: 'Cablefolio', email: 'no-reply@cablefolio.test' },
        to: 'owner@cablefolio.test',
        subject: 'Cablefolio early access: ana@example.com',
        text: mail.text,
        html: mail.html,
      },
    ]);
    const refusing = {
      send: () => Promise.reject(new Error('sender not verified')),
    } as unknown as SendEmail;
    await expect(
      notifyOwner(
        { sender: refusing, from: 'x@cablefolio.test', to: 'owner@cablefolio.test' },
        mail,
      ),
    ).rejects.toThrow('sender not verified');
  });
});
