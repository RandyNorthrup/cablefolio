// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { logEvent } from '../log.ts';

// Outbound mail through Cloudflare Email Service: the Worker's EMAIL binding
// (wrangler.jsonc `send_email`), which needs the Workers Paid plan and a sender
// domain onboarded to Email Service (docs/self-hosting.md). What it sends — reset
// links, sign-up and address links, invitations, the note to the managers that
// a nightly backup failed, the operator's notices about the service, the reminder
// that a plan goes on for another year, and the expiry digest a person opted in
// to (worker/digest/compose.ts) — is written in worker/email/templates.ts, each
// in plain text and HTML. Mail is optional: without MAIL_FROM every flow that
// needs it says so (503 mail_unavailable) before doing anything, as the
// reset-by-email flow always has; a failed backup shows on the attention list
// alone, and the digest setting says why it is off.

export interface MailConfig {
  /** The EMAIL binding. */
  readonly sender: SendEmail;
  /** "Project Map <no-reply@example.com>": an address on an onboarded domain. */
  readonly from: string;
}

export interface Mail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /** Extra headers, such as the digest's List-Unsubscribe pair (RFC 8058). */
  readonly headers?: Readonly<Record<string, string>>;
}

/** "Project Map <no-reply@example.com>" as a name and an address; a bare address as it is. */
export function senderOf(from: string): string | EmailAddress {
  const match = /^\s*(?<name>.*?)\s*<(?<email>[^<>]+)>\s*$/u.exec(from);
  if (match?.groups?.['email'] === undefined) {
    return from.trim();
  }
  const name = match.groups['name'] ?? '';
  return name === '' ? match.groups['email'] : { name, email: match.groups['email'] };
}

/** Hands the message to Email Service; a refusal (an unverified sender, a bad address) throws. */
export async function sendMail(config: MailConfig, mail: Mail): Promise<void> {
  await config.sender.send({
    from: senderOf(config.from),
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    ...(mail.headers === undefined ? {} : { headers: { ...mail.headers } }),
  });
}

/**
 * Send each of `recipients` a mail of their own, so that one bad address costs
 * nobody else theirs: how many went. One that did not is logged as `failed`.
 */
export async function sendToEach(
  config: MailConfig,
  recipients: readonly string[],
  mailFor: (to: string) => Mail,
  failed: string,
): Promise<number> {
  let sent = 0;
  for (const to of recipients) {
    try {
      await sendMail(config, mailFor(to));
      sent += 1;
    } catch (error) {
      logEvent({
        level: 'warn',
        event: 'mail',
        message: failed,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return sent;
}

/**
 * Send a mail where its failure must not change the answer (a reset or a
 * sign-up says the same whatever happens to the mail): true when it went,
 * false when the provider refused it, which is logged with the request's id
 * (the scheduled job has none).
 */
export async function trySendMail(
  config: MailConfig,
  mail: Mail,
  requestId?: string,
): Promise<boolean> {
  try {
    await sendMail(config, mail);
    return true;
  } catch (error) {
    logEvent({
      level: 'warn',
      event: 'mail',
      ...(requestId === undefined ? {} : { requestId }),
      message: 'mail not sent',
      detail: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
