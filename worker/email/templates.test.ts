// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { MAIL_LOCALES } from './document.ts';
import {
  addressChangedMail,
  addressMail,
  CATALOGUE,
  existingAccountMail,
  invitationMail,
  message,
  passwordChangedMail,
  resetMail,
  signupMail,
} from './templates.ts';
import type { Mail } from './send.ts';

// Not a real deployment's name, so a template that hard-codes one shows up.
const APP = 'Northwind Docs';
const LINK = 'https://app.example/verify?token=abc&next=%2F';

/** Text as the templates escape it for HTML. */
function escaped(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Every mail a template can make, with the same link. */
function everyMail(): readonly Mail[] {
  return [
    resetMail('en', { to: 'a@example.com', app: APP, link: LINK, minutes: 60 }),
    signupMail('en', {
      to: 'a@example.com',
      app: APP,
      organization: 'Harbor <IT>',
      link: LINK,
      minutes: 60,
    }),
    addressMail('en', { to: 'a@example.com', app: APP, link: LINK, minutes: 60 }),
    invitationMail('en', {
      to: 'a@example.com',
      app: APP,
      organization: 'Harbor <IT>',
      inviter: 'Ana "the admin"',
      role: 'client',
      link: LINK,
      days: 7,
    }),
    existingAccountMail('en', { to: 'a@example.com', app: APP, signInLink: LINK }),
    passwordChangedMail('en', { to: 'a@example.com', app: APP, link: LINK, apiTokens: 1 }),
  ];
}

describe('the mail templates', () => {
  it('writes each mail in plain text and HTML with the link in both', () => {
    for (const mail of everyMail()) {
      expect(mail.to).toBe('a@example.com');
      expect(mail.text).toContain(LINK);
      expect(mail.html).toContain(`href="${LINK.replaceAll('&', '&amp;')}"`);
    }
  });

  it('gives every HTML mail a language, a title, one real heading, a link that says where it goes, and no image', () => {
    for (const mail of everyMail()) {
      expect(mail.html).toMatch(/^<!doctype html><html lang="en">/u);
      expect(mail.html).toContain(`<title>${escaped(mail.subject)}</title>`);
      expect(mail.html.match(/<h1[ >]/gu)).toHaveLength(1);
      expect(mail.html).not.toMatch(/<img/iu);
      const linkText = /<a [^>]*>(?<text>[^<]+)<\/a>/u.exec(mail.html)?.groups?.['text'] ?? '';
      expect(linkText.length).toBeGreaterThan('Sign in'.length);
      expect(linkText.toLowerCase()).not.toMatch(/click|here/u);
    }
  });

  it('escapes what a person typed, so a name cannot add markup', () => {
    const invitation = everyMail()[3];
    expect(invitation?.html).toContain('Harbor &lt;IT&gt;');
    expect(invitation?.html).toContain('Ana &quot;the admin&quot;');
    expect(invitation?.html).not.toContain('<IT>');
    // The plain text is plain: nothing is escaped there.
    expect(invitation?.text).toContain('Ana "the admin" invited you to join Harbor <IT>');
    expect(invitation?.text).toContain('as a client');
  });

  it('says how long a link works', () => {
    const [reset, signup, address, invitation] = everyMail();
    expect(reset?.text).toContain('60 minutes');
    expect(signup?.text).toContain('60 minutes');
    expect(address?.text).toContain('60 minutes');
    expect(invitation?.text).toContain('7 days');
  });

  it('says what a reset took, and tells a left address without a link to follow', () => {
    const tokens = (apiTokens: number) =>
      passwordChangedMail('en', { to: 'a@example.com', app: APP, link: LINK, apiTokens }).text;
    expect(tokens(0)).toContain('no API tokens to revoke');
    expect(tokens(1)).toContain('1 API token was revoked');
    expect(tokens(3)).toContain('3 API tokens were revoked');
    const left = addressChangedMail('en', { to: 'old@example.com', app: APP, account: 'a<b' });
    expect(left.to).toBe('old@example.com');
    expect(left.text).toContain('a<b');
    expect(left.html).toContain('a&lt;b');
    expect(left.html).not.toContain('<a ');
  });

  it('keeps every string in the catalog, and refuses one whose placeholder is not filled', () => {
    expect(MAIL_LOCALES).toEqual(['en']);
    expect(Object.keys(CATALOGUE)).toEqual(['en']);
    expect(message('en', 'reset.subject', { app: APP })).toBe('Reset your Northwind Docs password');
    expect(() => message('en', 'reset.subject')).toThrow('needs {app}');
  });
});
