// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  SERVICE_NOTICE_KINDS,
  type ServiceNoticeKind,
} from '../../shared/schemas/service-notice.ts';
import { MAIL_LOCALES } from './document.ts';
import {
  addressChangedMail,
  addressMail,
  CATALOGUE,
  existingAccountMail,
  invitationMail,
  message,
  passwordChangedMail,
  renewalReminderMail,
  resetMail,
  serviceNoticeMail,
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
    renewalReminderMail('en', {
      to: 'a@example.com',
      app: APP,
      organization: 'Harbor <IT>',
      plan: 'Pro',
      interval: 'year',
      day: '2027-06-15',
      amount: '$250.00',
      staffSeats: 1,
      fieldSeats: 0,
      support: 'help@example.com',
      link: LINK,
    }),
  ];
}

/** A service notice to someone who manages `organizations`. */
function notice(organizations: readonly string[], kind: ServiceNoticeKind): Mail {
  return serviceNoticeMail('en', {
    to: 'a@example.com',
    app: APP,
    organizations,
    kind,
    subject: 'Hello',
    body: 'Words.',
  });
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

  it('writes the operator’s notice as they typed it: escaped, its line breaks kept, its links text', () => {
    const typed =
      'Pro costs <b>6</b> dollars.\nFrom March 1.\n\n\nMore: https://app.example/prices';
    const mail = serviceNoticeMail('en', {
      to: 'a@example.com',
      app: APP,
      organizations: ['Harbor <IT>'],
      kind: 'prices',
      subject: 'Prices & plans',
      body: typed,
    });
    expect(mail.subject).toBe('Prices & plans');
    expect(mail.text).toContain(typed);
    expect(mail.html).toContain('>Prices &amp; plans</h1>');
    expect(mail.html).toContain('>Pro costs &lt;b&gt;6&lt;/b&gt; dollars.<br>From March 1.</p>');
    expect(mail.html).toContain('>More: https://app.example/prices</p>');
    expect(mail.html).not.toMatch(/<b>|<a |<IT>/u);
  });

  it('says in a notice who it is from, why the person gets it, and that it is not marketing', () => {
    const one = notice(['Harbor'], 'subprocessors');
    for (const written of [one.text, one.html]) {
      expect(written).toContain(
        'This is a notice from the people who run Northwind Docs, about the companies that process data for it.',
      );
      expect(written).toContain(
        'You get it because you are an owner or admin of Harbor on Northwind Docs.',
      );
      expect(written).toContain(
        'It is about the service and is not marketing, so there is nothing to unsubscribe from.',
      );
    }
    expect(notice(['Harbor', 'Pier', 'Quay'], 'other').text).toContain(
      'an owner or admin of Harbor, Pier, and Quay on',
    );
    const intros = SERVICE_NOTICE_KINDS.map(
      (kind) => notice(['Harbor'], kind).text.split('\n\n', 2)[1],
    );
    expect(new Set(intros).size).toBe(SERVICE_NOTICE_KINDS.length);
  });

  it('says of a renewal what, when, how much, that it happens by itself, how to stop it, and whom to ask', () => {
    const renewal = {
      to: 'a@example.com',
      app: APP,
      organization: 'Harbor <IT>',
      plan: 'Pro',
      interval: 'year',
      day: '2027-06-15',
      amount: '$810.00',
      staffSeats: 3,
      fieldSeats: 1,
      support: 'help@example.com',
      link: LINK,
    } as const;
    const yearly = renewalReminderMail('en', renewal);
    expect(yearly.subject).toBe(
      'The Pro plan of Harbor <IT> on Northwind Docs renews on June 15, 2027',
    );
    expect(yearly.text).toContain('billed yearly. It renews by itself on June 15, 2027');
    expect(yearly.text).toContain(
      'The renewal costs $810.00 before tax, for the 3 staff seats and 1 field seat you pay for now.',
    );
    expect(yearly.text).toContain(
      'go to Settings, then Billing, and press Cancel subscription. The plan then runs to the end of the period you have paid for.',
    );
    expect(yearly.text).toContain('Write to help@example.com.');
    expect(yearly.html).toContain('Harbor &lt;IT&gt;');
    // Billed monthly, with one seat: what a month costs, and when another year of it starts.
    const monthly = renewalReminderMail('en', {
      ...renewal,
      interval: 'month',
      amount: '$25.00',
      staffSeats: 1,
      fieldSeats: 0,
    }).text;
    expect(monthly).toContain('billed monthly. It renews by itself every month until');
    expect(monthly).toContain('on June 15, 2027 it starts another year');
    expect(monthly).toContain(
      'Each month costs $25.00 before tax, for the 1 staff seat you pay for now.',
    );
    // What is not known is left out, never written as a blank or a zero.
    const bare = renewalReminderMail('en', { ...renewal, amount: null, support: null, link: '' });
    expect(bare.text).not.toMatch(/before tax|Write to|null|https?:/u);
    expect(bare.html).not.toContain('<a ');
    expect(bare.text).toContain('press Cancel subscription');
  });

  it('keeps every string in the catalog, and refuses one whose placeholder is not filled', () => {
    expect(MAIL_LOCALES).toEqual(['en']);
    expect(Object.keys(CATALOGUE)).toEqual(['en']);
    expect(message('en', 'reset.subject', { app: APP })).toBe('Reset your Northwind Docs password');
    expect(() => message('en', 'reset.subject')).toThrow('needs {app}');
  });
});
