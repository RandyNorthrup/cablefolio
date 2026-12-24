// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  DIGEST_HOUR_UTC,
  DIGEST_MONTH_DAY,
  DIGEST_ROWS_PER_SECTION,
  DIGEST_WEEKDAY,
  UNSUBSCRIBE_PATH_PREFIX,
} from '../../shared/constants.ts';
import { DEFAULT_LOCALE, type SupportedLocale } from '../../shared/i18n/core.ts';
import { LABEL_PATH_SEPARATOR } from '../../shared/labels.ts';
import { nodeHref } from '../../shared/navigation.ts';
import { DIGEST_SECTIONS } from '../../shared/schemas/digest.ts';
import { signPayload, verifyPayload } from '../auth/signed-token.ts';
import { linkHtml, MAIL_STYLE, mailDocument } from '../email/document.ts';
import { message } from '../email/templates.ts';
import { escapeHtml } from '../report/escape.ts';
import type { Attention, AttentionRow } from '../../shared/schemas/attention.ts';
import type { Mail } from '../email/send.ts';

// The expiry digest's pure half: when one is due, the signed unsubscribe link,
// and the text of the mail. worker/routes/digest.ts reads the subscriptions and
// the attention lists and sends what this writes.
//
// Timing: the scheduled handler runs every five minutes. A weekly digest is
// due from DIGEST_HOUR_UTC on Mondays (UTC), a monthly one from that hour on
// the 1st; each is claimed once per period — the week by its Monday, the
// month by 'YYYY-MM' — so overlapping ticks never send two.
//
// The unsubscribe link carries an HMAC-signed token
// (worker/auth/signed-token.ts, under SESSION_SECRET) naming the account, the
// organization whose digest it is (migration 0126), and the purpose, so it
// works from the mail without a session, cannot be made for anyone else, and
// stops that one organization's digest alone: a person's digest from another
// organization goes on, and no token names another organization's. It never
// expires: an old digest's link still stops the newest. Rotating SESSION_SECRET
// retires every link sent before, which the settings page and the next digest
// replace.
//
// The mail is written in plain text and HTML, as every mail is: the HTML in the
// templates' accessible document (worker/email/ document.ts `mailDocument`),
// each section a heading and a list, each row a link to the record. Its words
// are in the mail catalog (shared/i18n/locales/en/mail.ts).

const UNSUBSCRIBE_PURPOSE = 'digest-unsubscribe';
const ISO_DAY_LENGTH = 'YYYY-MM-DD'.length;
const ISO_MONTH_LENGTH = 'YYYY-MM'.length;
const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;

const unsubscribePayloadSchema = z.object({
  purpose: z.literal(UNSUBSCRIBE_PURPOSE),
  user: z.string().check(z.minLength(1)),
  organization: z.string().check(z.minLength(1)),
});

/** Whose digest an unsubscribe token stops: one person's, in one organization. */
export interface DigestSubscriberRef {
  readonly userId: string;
  readonly organizationId: string;
}

/** The period a digest due at `now` belongs to, or null when none is due at this moment. */
export function duePeriod(frequency: 'weekly' | 'monthly', now: Date): string | null {
  if (now.getUTCHours() < DIGEST_HOUR_UTC) {
    return null;
  }
  if (frequency === 'weekly') {
    return now.getUTCDay() === DIGEST_WEEKDAY ? now.toISOString().slice(0, ISO_DAY_LENGTH) : null;
  }
  return now.getUTCDate() === DIGEST_MONTH_DAY
    ? now.toISOString().slice(0, ISO_MONTH_LENGTH)
    : null;
}

/** The day the next digest of `frequency` goes out after `now`, as 'YYYY-MM-DD' (for the settings page). */
export function nextSendDay(frequency: 'weekly' | 'monthly', now: Date): string {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (frequency === 'weekly') {
    const ahead = (DIGEST_WEEKDAY - today.getUTCDay() + DAYS_PER_WEEK) % DAYS_PER_WEEK;
    const days = ahead === 0 && now.getUTCHours() >= DIGEST_HOUR_UTC ? DAYS_PER_WEEK : ahead;
    return new Date(today.getTime() + days * MS_PER_DAY).toISOString().slice(0, ISO_DAY_LENGTH);
  }
  const thisMonth = now.getUTCDate() === DIGEST_MONTH_DAY && now.getUTCHours() < DIGEST_HOUR_UTC;
  const first = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + (thisMonth ? 0 : 1), DIGEST_MONTH_DAY),
  );
  return first.toISOString().slice(0, ISO_DAY_LENGTH);
}

/** The signed token an unsubscribe link carries for one person's digest in one organization. */
export async function unsubscribeToken(
  secret: Uint8Array,
  subscriber: DigestSubscriberRef,
): Promise<string> {
  return await signPayload(secret, {
    purpose: UNSUBSCRIBE_PURPOSE,
    user: subscriber.userId,
    organization: subscriber.organizationId,
  });
}

/**
 * The person and the organization a token names, or null for anything forged,
 * tampered, made for another purpose, or naming no organization.
 */
export async function unsubscribeSubscriber(
  secret: Uint8Array,
  token: string,
): Promise<DigestSubscriberRef | null> {
  const payload = z.safeParse(unsubscribePayloadSchema, await verifyPayload(secret, token));
  return payload.success
    ? { userId: payload.data.user, organizationId: payload.data.organization }
    : null;
}

/** The unsubscribe link for a token, on the origin the person opted in from. */
export function unsubscribeUrl(origin: string, token: string): string {
  return `${origin}${UNSUBSCRIBE_PATH_PREFIX}/${token}`;
}

/** Who the digest is for, which organization's records it lists, and where its links point. */
export interface DigestRecipient {
  readonly email: string;
  readonly name: string;
  /** The organization the digest is of: a person in two gets one from each. */
  readonly organization: string;
  readonly frequency: 'weekly' | 'monthly';
  readonly origin: string;
  readonly unsubscribeUrl: string;
  /** Recipient's resolved locale (defaults to `'en'`). */
  readonly locale?: SupportedLocale;
}

/** Where a row opens: its own page (a node), or the page it names (an article, a checklist). */
function rowLink(origin: string, row: AttentionRow): string {
  return `${origin}${row.type === 'backup' ? '/backups' : (row.href ?? nodeHref(row.type, row.id))}`;
}

function rowWhere(row: AttentionRow): string {
  return row.path.map((entry) => entry.name).join(LABEL_PATH_SEPARATOR);
}

function rowLines(origin: string, row: AttentionRow): string[] {
  const where = rowWhere(row);
  return [
    `• ${row.name} — ${row.detail}`,
    ...(where === '' ? [] : [`  ${where}`]),
    `  ${rowLink(origin, row)}`,
  ];
}

/** A row as a list item: the record's name as the link, what is due, and where it is. */
function rowHtml(origin: string, row: AttentionRow): string {
  const where = rowWhere(row);
  return [
    `<li style="${MAIL_STYLE.item}">${linkHtml(rowLink(origin, row), row.name)}`,
    ` — ${escapeHtml(row.detail)}`,
    where === '' ? '' : `<br>${escapeHtml(where)}`,
    '</li>',
  ].join('');
}

/** How many things the digest would list across its sections. */
export function digestTotal(attention: Attention): number {
  return DIGEST_SECTIONS.reduce((sum, section) => sum + attention[section.gap].total, 0);
}

/**
 * The digest as a mail, or null when nothing is due (then nothing is sent).
 * Each section lists its first DIGEST_ROWS_PER_SECTION rows and says how many
 * more there are, with a link to the attention page that has them all.
 */
export function composeDigest(
  appName: string,
  recipient: DigestRecipient,
  attention: Attention,
): Mail | null {
  const total = digestTotal(attention);
  if (total === 0) {
    return null;
  }
  const { origin } = recipient;
  const due = DIGEST_SECTIONS.filter((section) => attention[section.gap].total > 0).map(
    (section) => {
      const list = attention[section.gap];
      const shown = list.rows.slice(0, DIGEST_ROWS_PER_SECTION);
      return { section, list, shown, more: list.total - shown.length };
    },
  );
  const locale = recipient.locale ?? DEFAULT_LOCALE;
  const frequency = message(locale, `digest.frequency.${recipient.frequency}`);
  const subject = message(locale, 'digest.subject', {
    frequency,
    app: appName,
    organization: recipient.organization,
    count: total,
  });
  const heading = message(locale, 'digest.heading', { organization: recipient.organization });
  const greeting = message(locale, 'digest.greeting', { name: recipient.name });
  const intro = message(locale, 'digest.intro', {
    organization: recipient.organization,
    app: appName,
  });
  const why = message(locale, 'digest.why', { frequency });
  const manage = message(locale, 'digest.manage');
  const html = mailDocument(locale, subject, heading, [
    `<p style="${MAIL_STYLE.paragraph}">${escapeHtml(greeting)}</p>`,
    `<p style="${MAIL_STYLE.paragraph}">${escapeHtml(intro)}</p>`,
    ...due.flatMap(({ section, list, shown, more }) => [
      `<h2 style="${MAIL_STYLE.section}">${escapeHtml(`${section.title} (${String(list.total)})`)}</h2>`,
      `<ul style="${MAIL_STYLE.list}">${shown.map((row) => rowHtml(origin, row)).join('')}</ul>`,
      more > 0
        ? `<p style="${MAIL_STYLE.paragraph}">${linkHtml(`${origin}/attention`, message(locale, 'digest.more_html', { count: more }))}</p>`
        : '',
    ]),
    `<p style="${MAIL_STYLE.small}">${escapeHtml(why)} ${linkHtml(`${origin}/profile`, manage)}.</p>`,
    `<p style="${MAIL_STYLE.small}">${linkHtml(recipient.unsubscribeUrl, message(locale, 'digest.unsubscribe_html', { organization: recipient.organization }))}</p>`,
  ]);
  return {
    to: recipient.email,
    subject,
    text: [
      greeting,
      '',
      intro,
      '',
      ...due.flatMap(({ section, list, shown, more }) => [
        `${section.title.toUpperCase()} (${String(list.total)})`,
        ...shown.flatMap((row) => rowLines(origin, row)),
        ...(more > 0
          ? [message(locale, 'digest.more_text', { count: more, url: `${origin}/attention` })]
          : []),
        '',
      ]),
      `${why} ${manage}: ${origin}/profile`,
      message(locale, 'digest.unsubscribe_text', { url: recipient.unsubscribeUrl }),
    ].join('\n'),
    html,
    headers: {
      'List-Unsubscribe': `<${recipient.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
