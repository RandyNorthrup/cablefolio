// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Email-domain classification for open sign-up abuse controls. Refuses
// throwaway inbox domains (including any subdomain of one) and gives major
// consumer/business mail providers a higher per-domain sign-up ceiling than
// arbitrary custom domains so unrelated customers sharing Gmail or Outlook do
// not crowd each other out.

/** Well-known disposable / temporary mailbox domains refused at open sign-up. */
const DISPOSABLE_DOMAINS: ReadonlySet<string> = new Set([
  '10minutemail.com',
  '10minutemail.net',
  '20minutemail.com',
  '33mail.com',
  'burnermail.io',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'fakemail.net',
  'getairmail.com',
  'getnada.com',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxbear.com',
  'inboxkitten.com',
  'jetable.org',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailinator.net',
  'mailinator.org',
  'mailnesia.com',
  'mailsac.com',
  'mintemail.com',
  'mohmal.com',
  'moakt.com',
  'mytemp.email',
  'nada.email',
  'sharklasers.com',
  'spam4.me',
  'spambox.us',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempinbox.com',
  'tempmail.com',
  'tempmail.net',
  'tempmailo.com',
  'tempr.email',
  'throwaway.email',
  'throwawaymail.com',
  'tmpmail.net',
  'tmpmail.org',
  'trashmail.com',
  'trashmail.de',
  'trashmail.me',
  'trashmail.net',
  'wegwerfmail.de',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

/** Major shared mail providers that carry unrelated legitimate organizations. */
const COMMON_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'aol.com',
  'fastmail.com',
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'mac.com',
  'me.com',
  'msn.com',
  'outlook.com',
  'pm.me',
  'proton.me',
  'protonmail.com',
  'yahoo.com',
]);

/** Extract the lower-cased host portion of an email address (or raw domain), stripped of trailing dots. */
export function emailDomain(emailOrDomain: string): string {
  const trimmed = emailOrDomain.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  const host = at === -1 ? trimmed : trimmed.slice(at + 1);
  return host.replace(/\.+$/u, '');
}

/** True when `emailOrDomain` matches a known disposable mailbox domain or a subdomain of one. */
export function isDisposableEmailDomain(emailOrDomain: string): boolean {
  const domain = emailDomain(emailOrDomain);
  if (domain === '') {
    return false;
  }
  const labels = domain.split('.');
  for (let start = 0; start <= labels.length - 2; start += 1) {
    if (DISPOSABLE_DOMAINS.has(labels.slice(start).join('.'))) {
      return true;
    }
  }
  return false;
}

/** True when `domain` is a major shared mailbox provider. */
export function isCommonEmailDomain(domain: string): boolean {
  return COMMON_MAIL_DOMAINS.has(emailDomain(domain));
}
