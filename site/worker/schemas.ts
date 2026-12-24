// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  COMPANY_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  FEEDBACK_PATH_MAX_LENGTH,
  MESSAGE_MAX_LENGTH,
  MESSAGE_MIN_LENGTH,
  NAME_MAX_LENGTH,
  ROLE_MAX_LENGTH,
} from '../constants.ts';

// The three bodies the site's forms post (site/worker/index.ts). Each field
// is trimmed before it is checked, so " a@b.test " is an address and a
// message of spaces is empty. The form in the page carries the same limits
// as `maxLength` attributes (site/src/pages/forms.tsx), so a person meets
// them while typing; these are the ones that count.

/** The topics the contact form offers, in its order. */
export const CONTACT_TOPICS = ['support', 'sales', 'security', 'privacy', 'other'] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

/** A Turnstile token is opaque and at most 2,048 characters (Cloudflare's documented ceiling). */
const TURNSTILE_TOKEN_MAX_LENGTH = 2048;

const trimmed = (max: number) => z.string().check(z.trim(), z.maxLength(max));
const required = (max: number, what: string) =>
  z.string().check(z.trim(), z.minLength(1, `Enter ${what}`), z.maxLength(max));

/** An address: trimmed, lower-cased, at most 254 characters, and shaped like an address. */
const emailSchema = z.pipe(
  z.string().check(z.trim(), z.toLowerCase()),
  z.email('Enter an email address like name@company.com').check(z.maxLength(EMAIL_MAX_LENGTH)),
);

const turnstileToken = z
  .string()
  .check(z.minLength(1, 'Complete the spam check'), z.maxLength(TURNSTILE_TOKEN_MAX_LENGTH));

export const waitlistSchema = z.object({
  email: emailSchema,
  company: z._default(trimmed(COMPANY_MAX_LENGTH), ''),
  role: z._default(trimmed(ROLE_MAX_LENGTH), ''),
  turnstileToken,
});
export type WaitlistInput = z.infer<typeof waitlistSchema>;

export const contactSchema = z.object({
  name: required(NAME_MAX_LENGTH, 'your name'),
  email: emailSchema,
  topic: z.enum(CONTACT_TOPICS, 'Choose a topic'),
  message: z
    .string()
    .check(
      z.trim(),
      z.minLength(MESSAGE_MIN_LENGTH, `Write at least ${String(MESSAGE_MIN_LENGTH)} characters`),
      z.maxLength(MESSAGE_MAX_LENGTH),
    ),
  turnstileToken,
});
export type ContactInput = z.infer<typeof contactSchema>;

/** A help center article's own path: `/help/<slug>/`. */
const ARTICLE_PATH = /^\/help\/[a-z0-9-]+\/$/u;

export const feedbackSchema = z.object({
  path: z.string().check(z.maxLength(FEEDBACK_PATH_MAX_LENGTH), z.regex(ARTICLE_PATH)),
  helpful: z.boolean(),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;

/** One validation problem, by field, as the form shows it beside the field. */
export interface FieldIssue {
  readonly field: string;
  readonly message: string;
}

/** Zod's issues as `{ field, message }`, the shape the page's form reads. */
export function fieldIssues(error: z.core.$ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}
