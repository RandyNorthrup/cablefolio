// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  MILLISECONDS_PER_SECOND,
  RESET_TOKEN_BYTES,
  RESET_TOKEN_TTL_SECONDS,
  USERNAME_MAX_LENGTH,
  USERNAME_SUFFIX_ATTEMPTS,
} from '../../shared/constants.ts';
import { type AppLocale, normalizeLocale } from '../../shared/i18n/core.ts';
import { looksLikeEmail } from '../../shared/schemas/identity.ts';
import { base64UrlEncode } from '../crypto/base64url.ts';
import { sha256Hex } from '../crypto/hex.ts';
import { newId } from './ids.ts';
import {
  addMembershipStatement,
  getMembership,
  memberElsewhere,
  readRole,
  removeMembership,
  setMembership,
} from './memberships.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import { foldEmail, setEmailStatements } from './user-emails.ts';
import type { Role, User } from '../../shared/schemas/user.ts';

// Accounts (migration 0005) and the people in an organization (0106). An
// account is a person: one username, one password, one second factor, one
// profile, whatever organizations they belong to. `AccountRecord` is that
// person with what only the auth code needs (the password hash and the session
// epoch). `UserRecord` is the person as a member of one organization: the
// account with the membership's role and client scope joined on, which is what
// the request context carries and every role check reads. `User` is what the
// API hands out. The `users.role`, `client_scope`, and `portal` columns are no
// longer read: the membership is the one source (0106 keeps them equal to the
// default organization's).

export interface AccountRecord extends Omit<User, 'role' | 'clientScope' | 'revealGranted'> {
  readonly passwordHash: string;
  /** Bumped when the password changes, which signs out every session. */
  readonly sessionEpoch: number;
  /** Where the picture's bytes live in the photos bucket, or null. */
  readonly avatarKey: string | null;
}

export interface UserRecord extends AccountRecord {
  /** The role in the organization the account is read in. */
  readonly role: Role;
  /**
   * The one client of that organization this account is limited to, or null for
   * an unscoped member — owner, admin, and the default user. Read by the scope
   * middleware (worker/http/client-scope.ts).
   */
  readonly clientScope: string | null;
  /** A field seat a manager has let reveal stored secrets (0111); false for every other role. */
  readonly revealGranted: boolean;
}

interface AccountRow {
  id: string;
  username: string;
  email: string;
  password_hash: string;
  session_epoch: number;
  must_change_password: number;
  mfa_enabled: number;
  display_name: string;
  title: string;
  phone: string;
  locale: string | null;
  avatar_key: string | null;
  avatar_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

interface MemberRow extends AccountRow {
  role: Role;
  client_scope: string | null;
  portal: number;
  field: number;
  reveal_granted: number;
}

const COLUMNS =
  'id, username, email, password_hash, session_epoch, must_change_password, display_name, title, phone, locale, avatar_key, avatar_updated_at, created_at, updated_at';
/** Whether a second factor is on (0022). */
const MFA_ENABLED =
  'EXISTS (SELECT 1 FROM user_mfa f WHERE f.user_id = users.id AND f.enabled_at IS NOT NULL) AS mfa_enabled';
/** The columns to read of an account: the stored ones and the second factor. */
const ACCOUNT_COLUMNS = `${COLUMNS}, ${MFA_ENABLED}`;
/** An account read as a member of organization ?1: the account, and the membership's role, scope, and flag. */
const MEMBER_FROM = `SELECT users.id, users.username, users.email, users.password_hash, users.session_epoch,
    users.must_change_password, users.display_name, users.title, users.phone, users.locale, users.avatar_key,
    users.avatar_updated_at, users.created_at, users.updated_at, ${MFA_ENABLED},
    m.role, m.client_scope, m.portal, m.field, m.reveal_granted
  FROM users JOIN memberships m ON m.user_id = users.id AND m.organization_id = ?1`;

function storedUserLocale(raw: string | null): AppLocale | null {
  const matched = normalizeLocale(raw, { allowPseudo: false });
  return matched === 'en-XA' ? null : matched;
}

function toAccount(row: AccountRow): AccountRecord {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    mustChangePassword: row.must_change_password === 1,
    mfaEnabled: row.mfa_enabled === 1,
    displayName: row.display_name,
    title: row.title,
    phone: row.phone,
    locale: storedUserLocale(row.locale),
    avatarUpdatedAt: row.avatar_updated_at,
    passwordHash: row.password_hash,
    sessionEpoch: row.session_epoch,
    avatarKey: row.avatar_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRecord(row: MemberRow): UserRecord {
  return {
    ...toAccount(row),
    role: readRole(row),
    clientScope: row.client_scope,
    revealGranted: row.reveal_granted === 1,
  };
}

/** The account as a member: its own facts with the membership's role, scope, and grant. */
export function asMember(
  account: AccountRecord,
  membership: {
    readonly role: Role;
    readonly clientScope: string | null;
    readonly revealGranted: boolean;
  },
): UserRecord {
  return {
    ...account,
    role: membership.role,
    clientScope: membership.clientScope,
    revealGranted: membership.revealGranted,
  };
}

/** The API's view of an account: never the hash or the epoch. */
export function toUser(record: UserRecord): User {
  return {
    id: record.id,
    username: record.username,
    email: record.email,
    role: record.role,
    mustChangePassword: record.mustChangePassword,
    mfaEnabled: record.mfaEnabled,
    displayName: record.displayName,
    title: record.title,
    phone: record.phone,
    locale: record.locale ?? null,
    avatarUpdatedAt: record.avatarUpdatedAt,
    clientScope: record.clientScope,
    revealGranted: record.revealGranted,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** The organization's members: owner, admins, then everyone else by username. */
export async function listUsers(db: D1Database, organizationId: string): Promise<UserRecord[]> {
  const rows = await selectAll<MemberRow>(
    db
      .prepare(
        `${MEMBER_FROM} ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, lower(users.username)`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => toRecord(row));
}

/** The account `id` as a member of `organizationId`; null when there is no such member. */
export async function getUser(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<UserRecord | null> {
  const row = await selectOne<MemberRow>(
    db.prepare(`${MEMBER_FROM} WHERE users.id = ?2`).bind(organizationId, id),
  );
  return row === null ? null : toRecord(row);
}

/** The person behind an id, whatever organizations they belong to: for sign-in and sessions. */
export async function getAccount(db: D1Database, id: string): Promise<AccountRecord | null> {
  const row = await selectOne<AccountRow>(
    db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toAccount(row);
}

/**
 * What an account created without a password stores in its place: a person who
 * signed up with Google or Microsoft. No password matches it, and a reset by
 * email sets the first one.
 */
export const NO_PASSWORD = '';

/** Whether the account has a password to sign in with. */
export function hasPassword(account: { readonly passwordHash: string }): boolean {
  return account.passwordHash !== NO_PASSWORD;
}

/** The person behind a username (usernames are unique across the installation). */
export async function getAccountByUsername(
  db: D1Database,
  username: string,
): Promise<AccountRecord | null> {
  const row = await selectOne<AccountRow>(
    db
      .prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE lower(username) = lower(?1)`)
      .bind(username),
  );
  return row === null ? null : toAccount(row);
}

/** The person who signs in with an address (0108's claims; one address, one account). */
export async function getAccountByEmail(
  db: D1Database,
  email: string,
): Promise<AccountRecord | null> {
  const row = await selectOne<AccountRow>(
    db
      .prepare(
        `SELECT ${ACCOUNT_COLUMNS} FROM users WHERE id = (SELECT user_id FROM user_emails WHERE email = ?1)`,
      )
      .bind(foldEmail(email)),
  );
  return row === null ? null : toAccount(row);
}

/** The person behind what was typed at sign-in: an address, or a username. */
export async function getAccountByLogin(
  db: D1Database,
  identifier: string,
): Promise<AccountRecord | null> {
  return looksLikeEmail(identifier)
    ? await getAccountByEmail(db, identifier)
    : await getAccountByUsername(db, identifier);
}

/** What a username may hold (shared/schemas/user.ts `usernameSchema`); everything else is dropped. */
const NOT_USERNAME = /[^\w.-]+/gu;
/** The name a username falls back to when an address's local part has nothing usable. */
const FALLBACK_USERNAME = 'member';
/** The random tail a username gets once every numbered one is taken. */
const RANDOM_SUFFIX_LENGTH = 8;
/** Room kept at the end of a made username for a dash and that tail. */
const SUFFIX_ROOM = RANDOM_SUFFIX_LENGTH + 1;

/**
 * A username nobody has, made from an address's local part (`ana.ruiz` from
 * `Ana.Ruiz@example.com`), with a number after it when it is taken: for an
 * account made by sign-up, invitation, or a provider, which signs in with
 * its address and keeps a username for the API and the audit log.
 */
export async function availableUsername(db: D1Database, email: string): Promise<string> {
  const local = foldEmail(email).split('@', 1)[0] ?? '';
  const cleaned = local.replaceAll(NOT_USERNAME, '').slice(0, USERNAME_MAX_LENGTH - SUFFIX_ROOM);
  const base = cleaned === '' ? FALLBACK_USERNAME : cleaned;
  for (let attempt = 1; attempt <= USERNAME_SUFFIX_ATTEMPTS; attempt += 1) {
    const candidate = attempt === 1 ? base : `${base}${String(attempt)}`;
    if ((await getAccountByUsername(db, candidate)) === null) {
      return candidate;
    }
  }
  return `${base}-${crypto.randomUUID().slice(0, RANDOM_SUFFIX_LENGTH)}`;
}
export interface NewUser {
  readonly username: string;
  readonly email: string;
  readonly role: Role;
  readonly passwordHash: string;
  /** Whether the person must replace this password at first sign-in. */
  readonly mustChangePassword: boolean;
  /** The one client to limit the account to, or null; a client account needs one. */
  readonly clientScope: string | null;
  /** The manager who added the account; null for the owner the first sign-in seeds. */
  readonly invitedBy: string | null;
  /** The address has just been proven (a sign-up's link, an invitation, a provider). */
  readonly emailVerified?: boolean;
  readonly displayName?: string;
}

/**
 * A new account, its membership of `organizationId`, and its address claim
 * (0108), in one batch. The account row's own role columns get the plain user's
 * values; the membership is what is read, and 0106's trigger mirrors it onto
 * them for the default organization. The caller has checked that no other
 * account claims the address.
 */
export async function createUser(
  db: D1Database,
  organizationId: string,
  input: NewUser,
): Promise<UserRecord> {
  const id = newId();
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (${COLUMNS}, role, client_scope, portal) VALUES (?1, ?2, '', ?3, 0, ?4, ?5, '', '', NULL, NULL, NULL, ?6, ?6, 'user', NULL, 0)`,
      )
      .bind(
        id,
        input.username,
        input.passwordHash,
        input.mustChangePassword ? 1 : 0,
        input.displayName ?? '',
        at,
      ),
    addMembershipStatement(db, {
      organizationId,
      userId: id,
      role: input.role,
      clientScope: input.clientScope,
      invitedBy: input.invitedBy,
    }),
    ...setEmailStatements(db, id, input.email, input.emailVerified ?? false),
  ]);
  const created = await getUser(db, organizationId, id);
  if (created === null) {
    throw new Error('user vanished after insert');
  }
  return created;
}

export interface UserPatchFields {
  readonly email?: string | undefined;
  readonly role?: Role | undefined;
  readonly displayName?: string | undefined;
  readonly title?: string | undefined;
  readonly phone?: string | undefined;
  /** Preferred locale tag, null to follow organization / browser default, undefined to leave it. */
  readonly locale?: AppLocale | null | undefined;
  /** A client id to limit the account to, null to lift the limit, undefined to leave it. */
  readonly clientScope?: string | null | undefined;
  /** A field seat's grant to reveal stored secrets; undefined leaves it. */
  readonly revealGranted?: boolean | undefined;
}

/**
 * Write a patch to a member: the profile to the account, the role and the
 * scope to the membership of `organizationId`. Null when there is no such
 * member.
 */
export async function updateUser(
  db: D1Database,
  organizationId: string,
  id: string,
  patch: UserPatchFields,
): Promise<UserRecord | null> {
  const existing = await getUser(db, organizationId, id);
  if (existing === null) {
    return null;
  }
  const profile = db
    .prepare(
      'UPDATE users SET display_name = ?1, title = ?2, phone = ?3, locale = ?4, updated_at = ?5 WHERE id = ?6',
    )
    .bind(
      patch.displayName ?? existing.displayName,
      patch.title ?? existing.title,
      patch.phone ?? existing.phone,
      patch.locale === undefined ? (existing.locale ?? null) : patch.locale,
      nowIso(),
      id,
    );
  // The address is the sign-in identity: claimed with the profile (an address
  // 0108 left unclaimed is claimed the first time it is saved), a new one
  // unproven until its link is opened, the same one keeping its proof. The
  // caller checked that nobody else has it.
  const email = patch.email === undefined ? [] : setEmailStatements(db, id, patch.email, false);
  await db.batch([profile, ...email]);
  if (
    patch.role !== undefined ||
    patch.clientScope !== undefined ||
    patch.revealGranted !== undefined
  ) {
    await setMembership(
      db,
      organizationId,
      id,
      patch.role ?? existing.role,
      // Null is a value here (the limit lifted), so only undefined leaves it.
      patch.clientScope === undefined ? existing.clientScope : patch.clientScope,
      patch.revealGranted ?? existing.revealGranted,
    );
  }
  return await getUser(db, organizationId, id);
}

/** Point the account at a new picture (or none), stamping when it changed. */
export async function setAvatar(
  db: D1Database,
  id: string,
  avatarKey: string | null,
): Promise<AccountRecord | null> {
  const at = nowIso();
  await db
    .prepare(
      'UPDATE users SET avatar_key = ?1, avatar_updated_at = ?2, updated_at = ?3 WHERE id = ?4',
    )
    .bind(avatarKey, avatarKey === null ? null : at, at, id)
    .run();
  return await getAccount(db, id);
}

/** What removing a member took: the whole account, or only its place in this organization. */
export type Removal = 'account' | 'membership';

/**
 * Take a member out of `organizationId`. A person who belongs to no other
 * organization goes altogether (the account and everything that cascades from
 * it, as before 0106); one who belongs to another keeps the account and every
 * other membership, so one organization's manager can never remove someone from
 * another. Null when there was no such member.
 */
export async function removeUser(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<Removal | null> {
  if ((await getMembership(db, organizationId, id)) === null) {
    return null;
  }
  if (await memberElsewhere(db, organizationId, id)) {
    await removeMembership(db, organizationId, id);
    return 'membership';
  }
  await db.prepare('DELETE FROM users WHERE id = ?1').bind(id).run();
  return 'account';
}

/**
 * A new password bumps the epoch, which invalidates every token of the
 * account. `handover` marks a password set by someone else: the person
 * must replace it before doing anything else.
 */
export async function setPassword(
  db: D1Database,
  id: string,
  passwordHash: string,
  handover: boolean,
): Promise<AccountRecord | null> {
  await db
    .prepare(
      'UPDATE users SET password_hash = ?1, session_epoch = session_epoch + 1, must_change_password = ?2, updated_at = ?3 WHERE id = ?4',
    )
    .bind(passwordHash, handover ? 1 : 0, nowIso(), id)
    .run();
  return await getAccount(db, id);
}

/**
 * A one-time reset token for the account, valid for RESET_TOKEN_TTL_SECONDS.
 * The raw token goes into the email; only its hash is stored, and only while
 * `email` is still the account's address, so a live token always proves the
 * mailbox the account has now (worker/db/user-emails.ts drops the rest).
 */
export async function createResetToken(
  db: D1Database,
  user: { readonly id: string; readonly email: string },
  nowSeconds: number,
): Promise<string> {
  const token = base64UrlEncode(crypto.getRandomValues(new Uint8Array(RESET_TOKEN_BYTES)));
  const expiresAt = new Date(
    (nowSeconds + RESET_TOKEN_TTL_SECONDS) * MILLISECONDS_PER_SECOND,
  ).toISOString();
  await db
    .prepare(
      `INSERT INTO password_resets (id, user_id, token_hash, expires_at, used_at, created_at)
       SELECT ?1, id, ?3, ?4, NULL, ?5 FROM users WHERE id = ?2 AND email = ?6`,
    )
    .bind(newId(), user.id, await sha256Hex(token), expiresAt, nowIso(), user.email)
    .run();
  return token;
}

export interface ResetTokenOwner {
  readonly userId: string;
  readonly username: string;
  /** The address the token was mailed to, which is still the account's. */
  readonly email: string;
}

/** The account a live, unused token belongs to; null otherwise. The token stays usable. */
export async function findResetToken(
  db: D1Database,
  token: string,
  nowSeconds: number,
): Promise<ResetTokenOwner | null> {
  const now = new Date(nowSeconds * MILLISECONDS_PER_SECOND).toISOString();
  const row = await selectOne<{ user_id: string; username: string; email: string }>(
    db
      .prepare(
        'SELECT r.user_id, u.username, u.email FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ?1 AND r.used_at IS NULL AND r.expires_at > ?2',
      )
      .bind(await sha256Hex(token), now),
  );
  return row === null ? null : { userId: row.user_id, username: row.username, email: row.email };
}

/**
 * Spend a token: true for exactly one caller, false once it is used or
 * expired. Drops every expired token older than its lifetime.
 */
export async function consumeResetToken(
  db: D1Database,
  token: string,
  nowSeconds: number,
): Promise<boolean> {
  const now = new Date(nowSeconds * MILLISECONDS_PER_SECOND).toISOString();
  const stale = new Date(
    (nowSeconds - RESET_TOKEN_TTL_SECONDS) * MILLISECONDS_PER_SECOND,
  ).toISOString();
  const [spent] = await db.batch([
    db
      .prepare(
        'UPDATE password_resets SET used_at = ?1 WHERE token_hash = ?2 AND used_at IS NULL AND expires_at > ?1',
      )
      .bind(now, await sha256Hex(token)),
    db.prepare('DELETE FROM password_resets WHERE expires_at < ?1').bind(stale),
  ]);
  return (spent?.meta.changes ?? 0) > 0;
}

/**
 * SQL for a membership `m` that manages its whole organization: its owner, or
 * an admin not limited to one client. They are who hears about the organization
 * itself, from the app (below) and from the operator (worker/db/service-notices.ts).
 */
export const MANAGES_ORGANIZATION = "(m.role IN ('owner', 'admin') AND m.client_scope IS NULL)";

/** Every unscoped owner or admin of an organization who has an email address recorded. */
export async function listManagerEmails(db: D1Database, organizationId: string): Promise<string[]> {
  const rows = await selectAll<{ email: string }>(
    db
      .prepare(
        `SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = ?1 AND ${MANAGES_ORGANIZATION} AND u.email <> ''
         ORDER BY m.role = 'owner' DESC, lower(u.username)`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => row.email);
}

/**
 * Of those, the address each has proven is theirs: where what an organization
 * pays is mailed, which a mistyped address must not get. The proof is the
 * manager's own (`user_emails` by account, not by address): two accounts can
 * have the same address recorded, and one of them proving it says nothing of
 * the other (migration 0108).
 */
export async function listConfirmedManagerEmails(
  db: D1Database,
  organizationId: string,
): Promise<string[]> {
  const rows = await selectAll<{ email: string }>(
    db
      .prepare(
        `SELECT e.email FROM memberships m JOIN users u ON u.id = m.user_id
         JOIN user_emails e ON e.user_id = m.user_id AND e.verified_at IS NOT NULL
         WHERE m.organization_id = ?1 AND ${MANAGES_ORGANIZATION}
         ORDER BY m.role = 'owner' DESC, lower(u.username)`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => row.email);
}
