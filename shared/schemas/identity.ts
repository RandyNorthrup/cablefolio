// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  DISPLAY_NAME_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  OIDC_PROVIDERS,
  ORGANIZATION_NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  SIGNUP_PLANS,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { timestampSchema } from './common.ts';
import { passwordSchema } from './user.ts';

// Who a person is, beyond the username: the email address they sign in with, a
// self sign-up and the link that proves its mailbox, and the Google and
// Microsoft sign-ins linked to an account.

/** An address as a person types it: trimmed and case-folded, the one form two spellings share. */
export const emailAddressSchema = z.pipe(
  z.string().check(z.trim(), z.toLowerCase(), z.maxLength(EMAIL_MAX_LENGTH)),
  z.email('Not an email address'),
);

/** Whether what was typed in the sign-in field is an address rather than a username. */
export function looksLikeEmail(value: string): boolean {
  return value.includes('@');
}

/** POST /api/auth/signup: a person and the organization they start. */
export const signupSchema = z.strictObject({
  email: emailAddressSchema,
  password: passwordSchema,
  organizationName: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, 'Name your organization'),
      z.maxLength(ORGANIZATION_NAME_MAX_LENGTH),
    ),
  displayName: z._default(z.string().check(z.trim(), z.maxLength(DISPLAY_NAME_MAX_LENGTH)), ''),
  /** What the organization starts on: the paid tier's trial, or the Free plan. */
  plan: z._default(z.enum(SIGNUP_PLANS), 'trial'),
});
export type SignupInput = z.infer<typeof signupSchema>;

/** A link's token as the page read it from the address bar. */
export const emailTokenSchema = z.string().check(z.minLength(1), z.maxLength(PASSWORD_MAX_LENGTH));

/** POST /api/auth/verify: the token from a verification link. */
export const verifyEmailSchema = z.strictObject({ token: emailTokenSchema });
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/** What a verification link did: made the account and its organization, or proved an address. */
export const verifyResultSchema = z.object({
  verified: z.enum(['signup', 'address']),
  email: z.string(),
});
export type VerifyResult = z.infer<typeof verifyResultSchema>;

export type OidcProvider = (typeof OIDC_PROVIDERS)[number];
export const oidcProviderSchema = z.enum(OIDC_PROVIDERS);
export const OIDC_PROVIDER_LABELS: Readonly<Record<OidcProvider, string>> = commonRecord({
  google: 'label.oidc_provider.google',
  microsoft: 'label.oidc_provider.microsoft',
});

/** What a provider sign-in is for: signing in (or up), or linking it to the signed-in account. */
export const OIDC_INTENTS = ['signin', 'link'] as const;
export type OidcIntent = (typeof OIDC_INTENTS)[number];

/** POST /api/auth/oidc/{provider}/start. */
export const oidcStartSchema = z.strictObject({
  intent: z.enum(OIDC_INTENTS),
  /** What an organization a provider sign-up makes starts on; the trial unless the page chose Free. */
  plan: z._default(z.enum(SIGNUP_PLANS), 'trial'),
});
/** Where the browser goes next: the provider's sign-in page. */
export const oidcStartResultSchema = z.object({ url: z.string() });

/**
 * How a provider sign-in ended, as the callback's page passes it on to the
 * app (`/login?oidc=…`, `/security?oidc=…`): a word, never a detail an
 * observer could use. The app says each in the words below.
 */
export const OIDC_OUTCOMES = [
  'linked',
  'already_linked',
  'too_many',
  'expired',
  'rejected',
  'cancelled',
  'unavailable',
  'no_account',
  'link_first',
  'linked_elsewhere',
  'no_organization',
] as const;
export type OidcOutcome = (typeof OIDC_OUTCOMES)[number];
export const oidcOutcomeSchema = z.enum(OIDC_OUTCOMES);

/** What the app says about an outcome, with the provider's name filled in. */
export function oidcOutcomeText(outcome: OidcOutcome, provider: OidcProvider): string {
  const name = OIDC_PROVIDER_LABELS[provider];
  switch (outcome) {
    case 'linked': {
      return `${name} sign-in is linked to your account.`;
    }
    case 'already_linked': {
      return `Your account already has a ${name} sign-in. Unlink it first to link another.`;
    }
    case 'too_many': {
      return 'Too many sign-ins failed from here. Try again later.';
    }
    case 'expired': {
      return `That ${name} sign-in was not finished in time, or was started in another browser. Try again.`;
    }
    case 'rejected': {
      return `${name} did not confirm who you are. Try again.`;
    }
    case 'cancelled': {
      return `Signing in with ${name} was canceled.`;
    }
    case 'unavailable': {
      return `Signing in with ${name} is not available right now. Try again later, or use your password.`;
    }
    case 'no_account': {
      return `No account uses this ${name} sign-in. Ask your organization to invite you.`;
    }
    case 'link_first': {
      return `An account already uses this address. Sign in with your password, then link ${name} on the Security page.`;
    }
    case 'linked_elsewhere': {
      return `This ${name} sign-in is linked to another account.`;
    }
    case 'no_organization': {
      return 'This account belongs to no organization.';
    }
  }
}

/** One Google or Microsoft sign-in linked to the signed-in account. */
export const identitySchema = z.object({
  provider: oidcProviderSchema,
  /** The address the provider gave when the link was made. */
  email: z.string(),
  createdAt: timestampSchema,
});
export type Identity = z.infer<typeof identitySchema>;
/** GET /api/users/me/identities: the linked sign-ins, and whether a password is another way in. */
export const identityListSchema = z.object({
  identities: z.array(identitySchema),
  password: z.boolean(),
});
export type IdentityList = z.infer<typeof identityListSchema>;
