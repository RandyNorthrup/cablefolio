// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { mailDocument, paragraphHtml } from '../../worker/email/document.ts';
import { type Mail, type MailConfig, sendMail } from '../../worker/email/send.ts';
import { SITE_NAME } from '../constants.ts';
import type { ContactInput, WaitlistInput } from './schemas.ts';

// The owner's notification of each new submission, sent through the app's own
// Email Service sender (worker/email/send.ts) rather than a second one. The
// mail goes only to NOTIFY_TO, the owner's inbox; nothing is ever mailed to the
// address a visitor typed, so the forms cannot be used to send mail to someone
// else. A reply goes to the visitor because the message names them; the owner
// answers from support@ by hand. Each is written in plain text and, as every
// mail the app sends is, in the same words as an HTML document
// (worker/email/document.ts).

export interface NotifySettings {
  readonly sender: SendEmail;
  readonly from: string;
  readonly to: string;
}

/** A notification's lines as its two parts: the text, and a paragraph per line in the mails' document. */
function notification(
  to: string,
  subject: string,
  heading: string,
  lines: readonly string[],
): Mail {
  return {
    to,
    subject,
    text: lines.join('\n'),
    html: mailDocument(
      'en',
      subject,
      heading,
      lines.filter((line) => line !== '').map((line) => paragraphHtml(line)),
    ),
  };
}

/** The waitlist notification: who asked, and what they told us. */
export function waitlistMail(to: string, input: WaitlistInput, id: string): Mail {
  return notification(to, `${SITE_NAME} early access: ${input.email}`, 'Early access', [
    `A new address joined the ${SITE_NAME} early-access list.`,
    '',
    `Email: ${input.email}`,
    `Company: ${input.company === '' ? '(not given)' : input.company}`,
    `Role: ${input.role === '' ? '(not given)' : input.role}`,
    '',
    `Row: waitlist ${id}`,
  ]);
}

/** The contact notification: the message as it was written, and how to answer it. */
export function contactMail(to: string, input: ContactInput, id: string): Mail {
  return notification(to, `${SITE_NAME} ${input.topic}: ${input.name}`, 'A message', [
    `A message came in through the ${SITE_NAME} contact form.`,
    '',
    `From: ${input.name} <${input.email}>`,
    `Topic: ${input.topic}`,
    '',
    input.message,
    '',
    `Row: contact_messages ${id}`,
  ]);
}

/** Hand one notification to Email Service; a refusal throws for the caller to log. */
export async function notifyOwner(settings: NotifySettings, mail: Mail): Promise<void> {
  const config: MailConfig = { sender: settings.sender, from: settings.from };
  await sendMail(config, mail);
}
