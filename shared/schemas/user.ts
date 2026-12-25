// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  DISPLAY_NAME_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  OIDC_PROVIDERS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PHONE_MAX_LENGTH,
  PROFILE_TITLE_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord, tCommon } from '../i18n/index.ts';
import {
  addSeatSchema,
  currencySchema,
  idSchema,
  localeSchema,
  timestampSchema,
} from './common.ts';
import { termsLinksSchema } from './terms.ts';

// Accounts. The owner is the one account that cannot be deleted; admins manage
// admins and users; users create and edit but never delete a client or a
// property; a client account is a customer's own sign-in to the portal, limited
// to one client, reading it and raising service requests; a field account is a
// technician's capture-only seat: photos, runs and their test results, device
// facts, checklists and their sign-off, offline (shared/roles.ts holds the
// rules, shared/field-seat.ts the routes).

export const ROLES = ['owner', 'admin', 'user', 'client', 'field'] as const;
export type Role = (typeof ROLES)[number];
export const roleSchema = z.enum(ROLES);
export const ROLE_LABELS: Readonly<Record<Role, string>> = commonRecord({
  owner: 'label.role.owner',
  admin: 'label.role.admin',
  user: 'label.role.user',
  client: 'label.role.client',
  field: 'label.role.field',
});
/** The roles an admin or the owner may hand out. */
export const ASSIGNABLE_ROLES = ['admin', 'user', 'client', 'field'] as const;
export const assignableRoleSchema = z.enum(ASSIGNABLE_ROLES);

export const usernameSchema = z
  .string()
  .check(
    z.minLength(1),
    z.maxLength(USERNAME_MAX_LENGTH),
    z.regex(/^[\w.-]+$/u, { error: () => tCommon('validation.username_chars') }),
  );
export const passwordSchema = z.string().check(
  z.minLength(PASSWORD_MIN_LENGTH, {
    error: () => tCommon('validation.password_min', { min: PASSWORD_MIN_LENGTH }),
  }),
  z.maxLength(PASSWORD_MAX_LENGTH),
);
const currentPasswordSchema = z.string().check(z.minLength(1), z.maxLength(PASSWORD_MAX_LENGTH));
export const emailSchema = z.union([
  z.literal(''),
  z.email({ error: () => tCommon('validation.email_invalid') }),
]);
/** The name shown beside the username: free text, blank means "use the username". */
export const displayNameSchema = z.string().check(z.trim(), z.maxLength(DISPLAY_NAME_MAX_LENGTH));
export const profileTitleSchema = z.string().check(z.trim(), z.maxLength(PROFILE_TITLE_MAX_LENGTH));
export const phoneSchema = z.string().check(z.trim(), z.maxLength(PHONE_MAX_LENGTH));

export const userSchema = z.object({
  id: idSchema,
  username: z.string(),
  email: z.string(),
  role: roleSchema,
  /** Someone else set the password; the account must pick its own first. */
  mustChangePassword: z._default(z.boolean(), false),
  /** An authenticator app is enrolled and required at sign-in. */
  mfaEnabled: z._default(z.boolean(), false),
  displayName: z._default(z.string(), ''),
  title: z._default(z.string(), ''),
  phone: z._default(z.string(), ''),
  /** Preferred interface/email locale, or null to follow organization / browser default. */
  locale: z.optional(z.nullable(localeSchema)),
  /** When the picture last changed, or null without one; the app keys its cache on it. */
  avatarUpdatedAt: z._default(z.nullable(z.string()), null),
  /**
   * The one client this account is limited to, or null for an unscoped account.
   * Set by a manager on the accounts page; read by the Worker's scope
   * middleware on every request.
   */
  clientScope: z._default(z.nullable(idSchema), null),
  /**
   * A field account a manager has let reveal stored secrets; every reveal is in
   * the audit log. Always false for any other role: a manager reveals by role,
   * and a user never does.
   */
  revealGranted: z._default(z.boolean(), false),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type User = z.infer<typeof userSchema>;

export const userInputSchema = z.strictObject({
  username: usernameSchema,
  email: emailSchema,
  role: assignableRoleSchema,
  password: passwordSchema,
  /** The first password is a handover; by default the person replaces it at first sign-in. */
  mustChangePassword: z._default(z.boolean(), true),
  /** The one client to limit the account to; a client account must have one. */
  clientScope: z._default(z.nullable(idSchema), null),
  addSeat: z.optional(addSeatSchema),
});
export type UserInput = z.infer<typeof userInputSchema>;

/** What anyone may change about their own account: the profile. */
export const profilePatchSchema = z.strictObject({
  email: z.optional(emailSchema),
  /** Needed with a new `email`, which is where a password reset goes; ignored without one. */
  currentPassword: z.optional(currentPasswordSchema),
  displayName: z.optional(displayNameSchema),
  title: z.optional(profileTitleSchema),
  phone: z.optional(phoneSchema),
  locale: z.optional(z.nullable(localeSchema)),
});
export type ProfilePatch = z.infer<typeof profilePatchSchema>;

/** The name to show for an account: the display name, or the username. */
export function shownName(user: {
  readonly username: string;
  readonly displayName: string;
}): string {
  return user.displayName === '' ? user.username : user.displayName;
}

/**
 * Who made a record that keeps its maker's username and reads the maker's
 * display name as it is now (a share link, a one-time link, a webhook): the
 * maker as every page names people.
 */
export function shownCreator(record: {
  readonly createdByUsername: string;
  readonly createdByDisplayName: string;
}): string {
  return shownName({
    username: record.createdByUsername,
    displayName: record.createdByDisplayName,
  });
}

/**
 * The shown name with the username after it when they differ ("Hana Tech
 * (hana)"): for where an account must be told apart beyond doubt — the
 * security audit log and the offboarding report — since a display name is the
 * person's own to choose and two people may choose the same one.
 */
export function shownNameWithUsername(user: {
  readonly username: string;
  readonly displayName: string;
}): string {
  return user.displayName === '' || user.displayName === user.username
    ? user.username
    : `${user.displayName} (${user.username})`;
}

/** Where an account's picture is served from, keyed so a new picture shows at once. */
export function avatarHref(user: {
  readonly id: string;
  readonly avatarUpdatedAt: string | null;
}): string | null {
  return user.avatarUpdatedAt === null
    ? null
    : `/api/users/${user.id}/avatar?v=${encodeURIComponent(user.avatarUpdatedAt)}`;
}

export const userPatchSchema = z.strictObject({
  email: z.optional(emailSchema),
  role: z.optional(assignableRoleSchema),
  /** A client id limits the account to that client; null lifts the limit. */
  clientScope: z.optional(z.nullable(idSchema)),
  /** Let a field account reveal stored secrets, or take that back; refused for any other role. */
  revealGranted: z.optional(z.boolean()),
  /** For a role that takes another kind of seat, when every paid one of that kind is taken. */
  addSeat: z.optional(addSeatSchema),
});
export type UserPatch = z.infer<typeof userPatchSchema>;

/** Setting a password: one's own needs the current one; an admin's for a user does not. */
export const passwordChangeSchema = z.strictObject({
  currentPassword: currentPasswordSchema,
  newPassword: passwordSchema,
});
export type PasswordChange = z.infer<typeof passwordChangeSchema>;
export const passwordSetSchema = z.strictObject({ password: passwordSchema });
export type PasswordSet = z.infer<typeof passwordSetSchema>;

/**
 * What the sign-in and reset forms take: a username, or the address the
 * account signs in with (an address is the longer of the two).
 */
export const loginIdentifierSchema = z
  .string()
  .check(z.minLength(1), z.maxLength(EMAIL_MAX_LENGTH));

export const resetRequestSchema = z.strictObject({ username: loginIdentifierSchema });
export type ResetRequest = z.infer<typeof resetRequestSchema>;
export const resetSchema = z.strictObject({
  token: z.string().check(z.minLength(1), z.maxLength(PASSWORD_MAX_LENGTH)),
  password: passwordSchema,
});
export type ResetInput = z.infer<typeof resetSchema>;

export const transferSchema = z.strictObject({ userId: idSchema });
export type Transfer = z.infer<typeof transferSchema>;

export const userListSchema = z.object({ users: z.array(userSchema) });
export const userEnvelopeSchema = z.object({ user: userSchema });

/**
 * What /api/auth/session says: who is signed in, whether reset mail works,
 * and whether device credentials can be stored (CREDENTIAL_KEY is set).
 */
export const sessionStatusSchema = z.object({
  authenticated: z.boolean(),
  userId: z.optional(idSchema),
  username: z.optional(z.string()),
  role: z.optional(roleSchema),
  /** The one client the account is limited to; null (or left out, by an older Worker) for none. */
  clientScope: z.optional(z.nullable(idSchema)),
  /** A field account a manager has let reveal stored secrets. */
  revealGranted: z._default(z.boolean(), false),
  /**
   * The organization the session acts in: the role and the scope above are the
   * account's membership of it. Absent when signed out, and from a server
   * before organizations.
   */
  organizationId: z.optional(idSchema),
  organizationName: z.optional(z.string()),
  email: z.optional(z.string()),
  mail: z.boolean(),
  credentials: z._default(z.boolean(), false),
  /** The account must set its own password before it can do anything else. */
  passwordChangeRequired: z._default(z.boolean(), false),
  /** The signed-in account has a second factor on. */
  mfaEnabled: z._default(z.boolean(), false),
  /** The signed-in account's display name and picture stamp, for the shell. */
  displayName: z._default(z.string(), ''),
  avatarUpdatedAt: z._default(z.nullable(z.string()), null),
  /** Addresses can be looked up and mapped (MAPBOX_TOKEN is set). */
  addressLookup: z._default(z.boolean(), false),
  /** Anyone may make an account and an organization here (SELF_SIGNUP is on, and mail works). */
  signup: z._default(z.boolean(), false),
  /** The Google and Microsoft sign-ins this server is set up for. */
  providers: z._default(z.array(z.enum(OIDC_PROVIDERS)), []),
  /** Whether the signed-in account's address has been proven by a link or a provider. */
  emailVerified: z._default(z.boolean(), false),
  /** Preferred locale saved on the account, or null to inherit organization / browser default. */
  locale: z.optional(z.nullable(localeSchema)),
  /** Active organization's default locale. */
  organizationLocale: z.optional(localeSchema),
  /** Active organization's ISO-4217 currency code. */
  organizationCurrency: z.optional(currencySchema),
  /**
   * The organizations the signed-in person belongs to, for the switcher in the
   * account menu; the one the session acts in is organizationId.
   */
  organizations: z._default(z.array(z.object({ id: idSchema, name: z.string() })), []),
  /**
   * Whether the organization has a plan, or could buy one: what the Billing
   * page is for. Signed out, whether a new organization starts on one.
   */
  billing: z._default(z.boolean(), false),
  /** Whether other organizations share the installation, told only to those who run it. */
  tenants: z._default(z.boolean(), false),
  /**
   * Where the service's terms, data processing agreement, and privacy policy
   * are read, for the sign-in and sign-up pages; null where none are set.
   */
  terms: z._default(z.nullable(termsLinksSchema), null),
});
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

/** One signed-in device of an account, from GET /api/users/me/sessions. */
export const sessionEntrySchema = z.object({
  id: idSchema,
  createdAt: z.string(),
  lastSeenAt: z.string(),
  expiresAt: z.string(),
  userAgent: z.string(),
  /** The browser and device the user agent describes ("Chrome on Android"). */
  device: z.string(),
  ip: z.string(),
  /** The session making the request. */
  current: z.boolean(),
});
export type SessionEntry = z.infer<typeof sessionEntrySchema>;
