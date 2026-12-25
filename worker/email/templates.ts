// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { formatLongDay } from '../../shared/date-format.ts';
import {
  type AppLocale,
  baseLocaleOf,
  formatIcu,
  type MessageValues,
} from '../../shared/i18n/core.ts';
import { MAIL_EN, type MailMessageId } from '../../shared/i18n/locales/en/mail.ts';
import { formatList } from '../../shared/number-format.ts';
import { formatGeneratedAt } from '../report/html.ts';
import { linkHtml, type MailLocale, mailDocument, paragraphHtml, STYLE } from './document.ts';
import type { BillingInterval } from '../../shared/schemas/organization.ts';
import type { ServiceNoticeKind } from '../../shared/schemas/service-notice.ts';
import type { Mail } from './send.ts';

// The mails the Worker sends, each in plain text and HTML: a password reset,
// the notes that a password was reset and that an address was changed, the link
// that confirms a sign-up's address, the link that confirms a new address on an
// existing account, an invitation, the note a sign-up for an address that
// already has an account gets instead of a link, the notes to an organization's
// managers that a backup failed, that the organization is to be deleted or no
// longer is, and that its plan renews for another year, and the operator's
// notice to the managers of every organization. The expiry digest
// (worker/digest/compose.ts) is drawn in the same document (`mailDocument`).
// Every template takes the recipient's locale. English is the only one so far.
// Every string, the digest's included, is in the mail catalog
// (shared/i18n/locales/en/mail.ts) under a stable id, with ICU placeholders.
//
// The HTML is built to be read by a screen reader as well as seen (WCAG 2.2 AA
// covers the emails too): the document names its language, its title is the
// subject, the message opens with a real heading, the one link is the action
// written out ("Choose a new password for your Cablefolio account"), never
// "click here", and there are no images. The plain-text part carries the bare
// address, for clients that show no HTML.

/** Every string the mails use, per production locale (backed by shared/i18n/locales). */
export const CATALOGUE = {
  en: MAIL_EN,
} as const satisfies Readonly<Record<AppLocale, Readonly<Record<MailMessageId, string>>>>;

export type MessageId = MailMessageId;

const MISSING_VAR = /context variable "(\w+)" was not provided/u;

/** A catalog string formatted with ICU MessageFormat for `locale`. */
export function message(locale: MailLocale, id: MessageId, values: MessageValues = {}): string {
  const template = CATALOGUE[baseLocaleOf(locale)][id];
  try {
    return formatIcu(template, locale, values);
  } catch (error) {
    const match = error instanceof Error ? MISSING_VAR.exec(error.message) : null;
    if (match?.[1] !== undefined) {
      throw new Error(`The mail string ${id} needs {${match[1]}}`, { cause: error });
    }
    throw error;
  }
}

/**
 * What every mail is made of: a heading, paragraphs before the link, the
 * link (null for a note that has nowhere to send its reader), and paragraphs
 * after.
 */
interface MailBody {
  readonly to: string;
  readonly subject: string;
  readonly heading: string;
  readonly before: readonly string[];
  readonly link: { readonly href: string; readonly text: string } | null;
  readonly after: readonly string[];
}

function compose(locale: MailLocale, body: MailBody): Mail {
  const { link } = body;
  const html = mailDocument(locale, body.subject, body.heading, [
    ...body.before.map((line) => paragraphHtml(line)),
    ...(link === null
      ? []
      : [`<p style="${STYLE.paragraph}">${linkHtml(link.href, link.text)}</p>`]),
    ...body.after.map((line) => paragraphHtml(line)),
    ...(link === null
      ? []
      : [
          paragraphHtml(message(locale, 'mail.raw_link'), STYLE.small),
          paragraphHtml(link.href, STYLE.small),
        ]),
  ]);
  const text = [
    body.heading,
    '',
    ...body.before,
    '',
    ...(link === null ? [] : [`${link.text}:`, link.href, '']),
    ...body.after,
  ].join('\n');
  return { to: body.to, subject: body.subject, text, html };
}

/** The mails that carry one link, each written from its own `<kind>.*` strings. */
type LinkMailKind = 'reset' | 'signup' | 'address' | 'invitation';

/**
 * A mail whose message is a link: the kind's heading, its introduction and
 * how long the link works, the link written out as the action, then `after`.
 */
function linkMail(
  locale: MailLocale,
  kind: LinkMailKind,
  address: { readonly to: string; readonly link: string },
  values: MessageValues,
  after: readonly MessageId[],
): Mail {
  return compose(locale, {
    to: address.to,
    subject: message(locale, `${kind}.subject`, values),
    heading: message(locale, `${kind}.heading`, values),
    before: [message(locale, `${kind}.intro`, values), message(locale, `${kind}.expiry`, values)],
    link: { href: address.link, text: message(locale, `${kind}.action`, values) },
    after: after.map((id) => message(locale, id, values)),
  });
}

/** Where a mail goes and the link it carries. */
interface Addressed {
  readonly to: string;
  readonly app: string;
  readonly link: string;
}

/** The reset email: the link, how long it lasts, and what to do if it was not you. */
export function resetMail(
  locale: MailLocale,
  input: Addressed & { readonly minutes: number },
): Mail {
  const values = { app: input.app, minutes: input.minutes };
  return linkMail(locale, 'reset', input, values, ['reset.effects', 'reset.not_you']);
}

/** Told after a reset: every device is signed out, and how many API tokens went with the old password. */
export function passwordChangedMail(
  locale: MailLocale,
  input: Addressed & { readonly apiTokens: number },
): Mail {
  const values = { app: input.app, count: input.apiTokens };
  return compose(locale, {
    to: input.to,
    subject: message(locale, 'password_changed.subject', values),
    heading: message(locale, 'password_changed.heading', values),
    before: [
      message(locale, 'password_changed.intro', values),
      message(locale, 'password_changed.tokens', values),
    ],
    link: { href: input.link, text: message(locale, 'password_changed.action', values) },
    after: [message(locale, 'password_changed.not_you', values)],
  });
}

/** Told to the address an account has just stopped using; it names no link, since nothing there opens the account. */
export function addressChangedMail(
  locale: MailLocale,
  input: { readonly to: string; readonly app: string; readonly account: string },
): Mail {
  const values = { app: input.app, account: input.account };
  return compose(locale, {
    to: input.to,
    subject: message(locale, 'address_changed.subject', values),
    heading: message(locale, 'address_changed.heading', values),
    before: [message(locale, 'address_changed.intro', values)],
    link: null,
    after: [message(locale, 'address_changed.not_you', values)],
  });
}

/** The link a sign-up's address gets: opening it makes the account and the organization. */
export function signupMail(
  locale: MailLocale,
  input: Addressed & { readonly organization: string; readonly minutes: number },
): Mail {
  const values = {
    app: input.app,
    organization: input.organization,
    minutes: input.minutes,
  };
  return linkMail(locale, 'signup', input, values, ['mail.ignore']);
}

/** The link that confirms a new address on an existing account. */
export function addressMail(
  locale: MailLocale,
  input: Addressed & { readonly minutes: number },
): Mail {
  const values = { app: input.app, minutes: input.minutes };
  return linkMail(locale, 'address', input, values, ['address.effects', 'mail.ignore']);
}

/** The roles an invitation can carry, as the mail names them. */
export type InvitedRole = 'admin' | 'user' | 'client' | 'field';

/** An invitation: who invited, to what, as what, and for how long. */
export function invitationMail(
  locale: MailLocale,
  input: Addressed & {
    readonly organization: string;
    readonly inviter: string;
    readonly role: InvitedRole;
    readonly days: number;
  },
): Mail {
  const values = {
    app: input.app,
    organization: input.organization,
    inviter: input.inviter,
    role: message(locale, `role.${input.role}`),
    days: input.days,
  };
  return linkMail(locale, 'invitation', input, values, ['mail.ignore']);
}
/**
 * What a sign-up for an address that already has an account sends instead of
 * a link: the sign-in page, and the way back in if the password is gone. The
 * sign-up form answers exactly as it does for a new address, so only the
 * mailbox learns the account exists.
 */
export function existingAccountMail(
  locale: MailLocale,
  input: { readonly to: string; readonly app: string; readonly signInLink: string },
): Mail {
  const values = { app: input.app };
  return compose(locale, {
    to: input.to,
    subject: message(locale, 'existing.subject', values),
    heading: message(locale, 'existing.heading', values),
    before: [message(locale, 'existing.intro', values)],
    link: { href: input.signInLink, text: message(locale, 'existing.action', values) },
    after: [message(locale, 'existing.reset', values), message(locale, 'mail.ignore', values)],
  });
}

/**
 * The note to an organization's managers that one of its scheduled backups
 * failed: which destination, when, why, and where to look. `link` is the
 * backups page, or '' when the destination was saved before the app knew its
 * own address, and the mail then names no link.
 */
export function backupFailedMail(
  locale: MailLocale,
  input: {
    readonly to: string;
    readonly app: string;
    readonly organization: string;
    readonly destination: string;
    readonly startedAt: string;
    readonly why: string;
    readonly link: string;
  },
): Mail {
  const values = {
    app: input.app,
    organization: input.organization,
    destination: input.destination,
    started: formatGeneratedAt(input.startedAt),
    why: input.why,
  };
  return compose(locale, {
    to: input.to,
    subject: message(locale, 'backup_failed.subject', values),
    heading: message(locale, 'backup_failed.heading', values),
    before: [
      message(locale, 'backup_failed.intro', values),
      message(locale, 'backup_failed.started', values),
      message(locale, 'backup_failed.why', values),
    ],
    link:
      input.link === ''
        ? null
        : { href: input.link, text: message(locale, 'backup_failed.action', values) },
    after: [message(locale, 'backup_failed.untouched', values)],
  });
}

/**
 * The reminder that a plan renews for another year: which plan and how it is
 * billed, the day, what it costs before tax (left out when `amount` is null),
 * that it happens by itself, how to stop it, and whom to ask.
 */
export function renewalReminderMail(
  locale: MailLocale,
  input: {
    readonly to: string;
    readonly app: string;
    readonly organization: string;
    readonly plan: string;
    readonly interval: BillingInterval;
    /** The day it renews, YYYY-MM-DD. */
    readonly day: string;
    /** What one billing costs before tax, written out, or null where it cannot be said. */
    readonly amount: string | null;
    readonly staffSeats: number;
    readonly fieldSeats: number;
    readonly support: string | null;
    readonly link: string;
  },
): Mail {
  const values = {
    app: input.app,
    organization: input.organization,
    plan: input.plan,
    date: formatLongDay(input.day, locale),
  };
  return compose(locale, {
    to: input.to,
    subject: message(locale, 'renewal_reminder.subject', values),
    heading: message(locale, 'renewal_reminder.heading', values),
    before: [
      message(locale, `renewal_reminder.${input.interval}`, values),
      ...(input.amount === null
        ? []
        : [
            message(locale, 'renewal_reminder.amount', {
              amount: input.amount,
              interval: input.interval,
              staff: input.staffSeats,
              field: input.fieldSeats,
            }),
          ]),
      message(locale, 'renewal_reminder.cancel', values),
    ],
    link:
      input.link === ''
        ? null
        : { href: input.link, text: message(locale, 'renewal_reminder.action', values) },
    after:
      input.support === null
        ? []
        : [message(locale, 'renewal_reminder.support', { support: input.support })],
  });
}

/** Notice sent to managers when an organization is scheduled for permanent deletion. */
export function deletionNoticeMail(
  locale: MailLocale,
  input: {
    readonly to: string;
    readonly app: string;
    readonly organization: string;
    readonly scheduledFor: string;
    readonly reason: string;
    readonly link: string;
  },
): Mail {
  const values = {
    app: input.app,
    organization: input.organization,
    scheduledFor: formatGeneratedAt(input.scheduledFor),
    reason: input.reason,
  };
  const before = [
    message(locale, 'deletion_notice.intro', values),
    ...(input.reason === '' ? [] : [message(locale, 'deletion_notice.reason', values)]),
    message(locale, 'deletion_notice.what', values),
  ];
  return compose(locale, {
    to: input.to,
    subject: message(locale, 'deletion_notice.subject', values),
    heading: message(locale, 'deletion_notice.heading', values),
    before,
    link:
      input.link === ''
        ? null
        : { href: input.link, text: message(locale, 'deletion_notice.action', values) },
    after: [message(locale, 'deletion_notice.cancel', values)],
  });
}

/** Confirmation sent to managers when a scheduled organization deletion is canceled. */
export function deletionCancelledMail(
  locale: MailLocale,
  input: {
    readonly to: string;
    readonly app: string;
    readonly organization: string;
    readonly link: string;
  },
): Mail {
  const values = { app: input.app, organization: input.organization };
  return compose(locale, {
    to: input.to,
    subject: message(locale, 'deletion_cancelled.subject', values),
    heading: message(locale, 'deletion_cancelled.heading', values),
    before: [message(locale, 'deletion_cancelled.intro', values)],
    link:
      input.link === ''
        ? null
        : { href: input.link, text: message(locale, 'deletion_cancelled.action', values) },
    after: [],
  });
}

/** What ends a paragraph in text a person typed: one blank line or more. */
const BLANK_LINES = /\n{2,}/u;

/**
 * The operator's notice to an owner or admin: who it is from and what it is
 * about, the operator's words as they were typed (plain text: addresses in them
 * stay text), and why this person gets it. It says there is nothing to
 * unsubscribe from, because a notice about the service is not marketing.
 */
export function serviceNoticeMail(
  locale: MailLocale,
  input: {
    readonly to: string;
    readonly app: string;
    /** Every organization the person manages here: they get one mail for all of them. */
    readonly organizations: readonly string[];
    readonly kind: ServiceNoticeKind;
    readonly subject: string;
    readonly body: string;
  },
): Mail {
  const intro = message(locale, 'service_notice.intro', { app: input.app, kind: input.kind });
  const why = message(locale, 'service_notice.why', {
    app: input.app,
    organizations: formatList(input.organizations, 'conjunction', locale),
  });
  return {
    to: input.to,
    subject: input.subject,
    text: [input.subject, intro, input.body, why].join('\n\n'),
    html: mailDocument(locale, input.subject, input.subject, [
      paragraphHtml(intro),
      ...input.body.split(BLANK_LINES).map((block) => paragraphHtml(block)),
      paragraphHtml(why, STYLE.small),
    ]),
  };
}
