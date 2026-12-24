// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { oncePage, oncePagePolicy, REFUSED_BODY, revealedBody, revealPromptBody } from './page.ts';

// The one-time link's pages: every value escaped, the style allowed by its hash
// and nothing else, the prompt a form that only posts back here, and the reveal
// carrying the login with no field it was not given.

const STYLE = /<style>(?<css>[^<]*)<\/style>/u;

async function sha256Base64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return btoa(String.fromCodePoint(...new Uint8Array(digest)));
}

describe('oncePagePolicy', () => {
  it('allows exactly the page stylesheet by its hash, and no script or inline style', async () => {
    const policy = await oncePagePolicy();
    const css = STYLE.exec(oncePage('Northwind Docs', 'T', ''))?.groups?.['css'] ?? '';
    expect(css).not.toBe('');
    expect(policy).toContain(`style-src 'sha256-${await sha256Base64(css)}'`);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('script-src');
    // A different stylesheet would not match the policy.
    expect(policy).not.toContain(await sha256Base64(`${css} `));
  });
});

describe('oncePage', () => {
  it('escapes the title and the app name, and keeps robots and referrers out', () => {
    const page = oncePage('<App>', '<b>Hi</b>', '<p>body</p>');
    expect(page).toContain('<h1>&lt;b&gt;Hi&lt;/b&gt;</h1>');
    expect(page).toContain('<title>&lt;b&gt;Hi&lt;/b&gt; · &lt;App&gt;</title>');
    expect(page).not.toContain('<b>Hi</b>');
    expect(page).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(page).toContain('<meta name="referrer" content="no-referrer">');
    expect(page).toContain('href="/privacy"');
    expect(page).toContain('href="/accessibility"');
    expect(page).not.toContain('<script');
  });
});

describe('revealPromptBody and revealedBody', () => {
  it('asks with a same-page POST form and shows nothing secret', () => {
    const body = revealPromptBody('2026-11-11 09:00 UTC');
    expect(body).toContain('<form method="post">');
    expect(body).not.toContain('action=');
    expect(body).toContain('2026-11-11 09:00 UTC');
  });

  it('shows the escaped login, and leaves the username out when there is none', () => {
    const shown = revealedBody({ name: 'ISP <portal>', username: 'ops&co', password: 'p<w>"d' });
    expect(shown).toContain('ISP &lt;portal&gt;');
    expect(shown).toContain('ops&amp;co');
    expect(shown).toContain('p&lt;w&gt;&quot;d');
    expect(shown).not.toContain('p<w>');
    const bare = revealedBody({ name: 'NVR', username: '', password: 'x' });
    expect(bare).not.toContain('Username');
    expect(bare).toContain('Password');
  });

  it('says the same thing for every refusal', () => {
    expect(REFUSED_BODY).toContain('already been opened, has expired, was withdrawn');
  });
});
