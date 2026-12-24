// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  EMAIL_TOKEN_MAX_FAILURES_PER_IP,
  LOGIN_ATTEMPT_RETENTION_SECONDS,
  LOGIN_MAX_FAILURES_PER_ACCOUNT,
  LOGIN_MAX_FAILURES_PER_IP,
  LOGIN_RATE_LIMIT_WINDOW_SECONDS,
  MILLISECONDS_PER_SECOND,
  ORGANIZATION_QUOTA_ACCOUNTS,
  RATE_LIMIT_IPV6_PREFIX,
  RESET_MAX_FAILURES_PER_IP,
  RESET_REQUEST_WINDOW_SECONDS,
  RESET_REQUESTS_PER_ACCOUNT,
  RESET_REQUESTS_PER_IP,
  SHARE_MAX_FAILURES_PER_IP,
  SHARE_RATE_LIMIT_WINDOW_SECONDS,
  SHARE_VIEWS_PER_HOUR,
  SIGNUP_WINDOW_SECONDS,
  SIGNUPS_PER_ADDRESS,
  SIGNUPS_PER_COMMON_DOMAIN,
  SIGNUPS_PER_DOMAIN,
  SIGNUPS_PER_IP,
  TOKEN_MAX_FAILURES_PER_IP,
} from '../../shared/constants.ts';
import { emailDomain, isCommonEmailDomain } from '../../shared/disposable-domains.ts';
import { ipFamily, ipToNumber, numberToIp, parseSubnet } from '../../shared/network.ts';
import { newId } from './ids.ts';

// Rate limiting for the unauthenticated routes, backed by the
// `login_attempts` table (migrations 0001 and 0021). Every attempt is a
// row with what it was for, where it came from, and whom it was about, so
// each limit is one count:
//
//   sign-in         failures per account (5 / 15 min) and per source (10 / 15 min)
//   reset request   requests per account (3 / h) and per source (10 / h)
//   reset by token  failures per source (10 / 15 min)
//   API token       refused bearers per source (20 / 15 min); only failures are rows
//   share view      shared reports opened per source (60 / h)
//   share reject    unknown, expired, or revoked secrets per source (20 / h)
//   sign-up         requests per address (3 / h) and per source (10 / h)
//   email link      wrong verification or invitation tokens per source (10 / 15 min)
//   provider        refused Google or Microsoft callbacks per source, as sign-in
//                   failures (10 / 15 min)
//
// A source is an address, or for IPv6 the /64 it is in (`limitSource`).
//
// There is deliberately no count across every source: one used to exist,
// and twenty bad guesses from anywhere locked everyone out. Rows are
// pruned after a day.

/** What an attempt row was for: the sign-in kinds, and the per-account quotas (worker/http/quota.ts). */
export type AttemptKind =
  | 'login'
  | 'reset_request'
  | 'reset'
  | 'token'
  | 'share_view'
  | 'share_reject'
  | 'pdf'
  | 'photo_upload'
  | 'attachment_upload'
  | 'geocode'
  | 'map'
  | 'key_rotation'
  | 'import'
  | 'signup'
  | 'signup_domain'
  | 'email_token'
  | 'account_mail'
  | 'mcp_tool';

/** The two share-link limits, which are counted per source address and never per account. */
export type ShareAttemptKind = Extract<AttemptKind, 'share_view' | 'share_reject'>;

const SHARE_LIMITS: Readonly<Record<ShareAttemptKind, number>> = {
  share_view: SHARE_VIEWS_PER_HOUR,
  share_reject: SHARE_MAX_FAILURES_PER_IP,
};

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export interface Attempt {
  readonly kind: AttemptKind;
  readonly ip: string;
  /** The username the attempt was about, lower-cased; '' when there was none. */
  readonly subject: string;
  readonly success: boolean;
  /**
   * The organization a quota row is counted against (0107); absent for the
   * sign-in and share throttles, which count per address and per username.
   */
  readonly organizationId?: string;
}

function isoSecondsAgo(nowSeconds: number, seconds: number): string {
  return new Date((nowSeconds - seconds) * MILLISECONDS_PER_SECOND).toISOString();
}

/** An IPv4 address written as IPv6 (::ffff:a.b.c.d): what stands above its 32 bits, and those bits. */
const IPV4_MAPPED_PREFIX = 0xff_ffn;
const IPV4_BITS = 32n;
const IPV4_MASK = 0xff_ff_ff_ffn;

/**
 * What a limit counts as one source: the address itself, or for IPv6 the
 * /64 it is in, so one connection cannot take a fresh allowance with every
 * address it was given. Only the count is wider: session and audit rows keep
 * the address as it came. Text that is no address is counted as it stands.
 */
export function limitSource(ip: string): string {
  const value = ipFamily(ip) === 'ipv6' ? ipToNumber(ip) : null;
  if (value === null) {
    return ip;
  }
  if (value >> IPV4_BITS === IPV4_MAPPED_PREFIX) {
    return numberToIp(value & IPV4_MASK, 'ipv4');
  }
  const block = `/${String(RATE_LIMIT_IPV6_PREFIX)}`;
  const subnet = parseSubnet(`${ip}${block}`);
  return subnet === null ? ip : `${numberToIp(subnet.network, 'ipv6')}${block}`;
}

interface Total {
  readonly total: number;
}

function countStatement(
  db: D1Database,
  kind: AttemptKind,
  field: 'ip' | 'subject' | 'organization_id',
  value: string,
  since: string,
  failuresOnly: boolean,
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT count(*) AS total FROM login_attempts WHERE kind = ?1 AND ${field} = ?2 AND attempted_at >= ?3${failuresOnly ? ' AND success = 0' : ''}`,
    )
    .bind(kind, field === 'ip' ? limitSource(value) : value, since);
}

async function countAttempts(...count: Parameters<typeof countStatement>): Promise<number> {
  const row = await countStatement(...count).first<Total>();
  return row?.total ?? 0;
}

function insertStatement(
  db: D1Database,
  id: string,
  attempt: Attempt,
  nowSeconds: number,
): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO login_attempts (id, ip, attempted_at, success, kind, subject, organization_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
    )
    .bind(
      id,
      limitSource(attempt.ip),
      isoSecondsAgo(nowSeconds, 0),
      attempt.success ? 1 : 0,
      attempt.kind,
      attempt.subject.toLowerCase(),
      attempt.organizationId ?? null,
    );
}

/** Drop the rows older than the retention period. */
function pruneStatement(db: D1Database, nowSeconds: number): D1PreparedStatement {
  return db
    .prepare('DELETE FROM login_attempts WHERE attempted_at < ?1')
    .bind(isoSecondsAgo(nowSeconds, LOGIN_ATTEMPT_RETENTION_SECONDS));
}

function decide(allowed: boolean, windowSeconds: number): RateLimitDecision {
  return { allowed, retryAfterSeconds: allowed ? 0 : windowSeconds };
}

/** A sign-in attempt on record, and whether it may go ahead. */
export interface CountedAttempt {
  readonly id: string;
  readonly decision: RateLimitDecision;
}

/**
 * Count a sign-in attempt before what it presents is checked: it goes on
 * record as a failure and the failures are counted with it in one
 * transaction, so attempts sent together cannot all read the count from
 * before any of them. Refused once the account or the source has failed too
 * often; a refused attempt leaves no row, so knocking on a locked door does
 * not keep it locked. One whose check passes is settled with
 * `settleLoginAttempt`.
 */
export async function countLoginAttempt(
  db: D1Database,
  ip: string,
  username: string,
  nowSeconds: number,
): Promise<CountedAttempt> {
  const id = newId();
  const since = isoSecondsAgo(nowSeconds, LOGIN_RATE_LIMIT_WINDOW_SECONDS);
  const [bySource, byAccount] = await db.batch<Total>([
    countStatement(db, 'login', 'ip', ip, since, true),
    countStatement(db, 'login', 'subject', username.toLowerCase(), since, true),
    insertStatement(db, id, { kind: 'login', ip, subject: username, success: false }, nowSeconds),
    pruneStatement(db, nowSeconds),
  ]);
  const allowed =
    (bySource?.results[0]?.total ?? 0) < LOGIN_MAX_FAILURES_PER_IP &&
    (byAccount?.results[0]?.total ?? 0) < LOGIN_MAX_FAILURES_PER_ACCOUNT;
  if (!allowed) {
    await db.prepare('DELETE FROM login_attempts WHERE id = ?1').bind(id).run();
  }
  return { id, decision: decide(allowed, LOGIN_RATE_LIMIT_WINDOW_SECONDS) };
}

/** What a counted attempt presented was right: it is no failure any more. */
export async function settleLoginAttempt(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE login_attempts SET success = 1 WHERE id = ?1').bind(id).run();
}

/** Reset mails are capped per account and per source, whatever their outcome. */
export async function checkResetRequestAllowed(
  db: D1Database,
  ip: string,
  username: string,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  const since = isoSecondsAgo(nowSeconds, RESET_REQUEST_WINDOW_SECONDS);
  const [bySource, byAccount] = await Promise.all([
    countAttempts(db, 'reset_request', 'ip', ip, since, false),
    countAttempts(db, 'reset_request', 'subject', username.toLowerCase(), since, false),
  ]);
  return decide(
    bySource < RESET_REQUESTS_PER_IP && byAccount < RESET_REQUESTS_PER_ACCOUNT,
    RESET_REQUEST_WINDOW_SECONDS,
  );
}

/** A kind refused per source once it has failed `max` times in the login window. */
async function checkSourceAllowed(
  db: D1Database,
  kind: AttemptKind,
  ip: string,
  max: number,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  const since = isoSecondsAgo(nowSeconds, LOGIN_RATE_LIMIT_WINDOW_SECONDS);
  const failures = await countAttempts(db, kind, 'ip', ip, since, true);
  return decide(failures < max, LOGIN_RATE_LIMIT_WINDOW_SECONDS);
}

/** Guessing reset tokens is refused per source after a few failures. */
export async function checkResetAllowed(
  db: D1Database,
  ip: string,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  return await checkSourceAllowed(db, 'reset', ip, RESET_MAX_FAILURES_PER_IP, nowSeconds);
}

/**
 * Sign-ups are capped per address, per source IP, and per email domain whatever
 * their outcome. Shared consumer mail providers carry a higher per-domain cap
 * so unrelated teams do not lock each other out.
 */
export async function checkSignupAllowed(
  db: D1Database,
  ip: string,
  email: string,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  const since = isoSecondsAgo(nowSeconds, SIGNUP_WINDOW_SECONDS);
  const domain = emailDomain(email);
  const domainLimit = isCommonEmailDomain(domain) ? SIGNUPS_PER_COMMON_DOMAIN : SIGNUPS_PER_DOMAIN;
  const [bySource, byAddress, byDomain] = await Promise.all([
    countAttempts(db, 'signup', 'ip', ip, since, false),
    countAttempts(db, 'signup', 'subject', email.toLowerCase(), since, false),
    domain === ''
      ? Promise.resolve(0)
      : countAttempts(db, 'signup_domain', 'subject', domain, since, false),
  ]);
  return decide(
    bySource < SIGNUPS_PER_IP && byAddress < SIGNUPS_PER_ADDRESS && byDomain < domainLimit,
    SIGNUP_WINDOW_SECONDS,
  );
}

/** Record both the per-address/IP sign-up attempt and its per-domain counter. */
export async function recordSignupAttempt(
  db: D1Database,
  ip: string,
  email: string,
  nowSeconds: number,
): Promise<void> {
  const domain = emailDomain(email);
  const attempt = { ip, success: true } as const;
  await db.batch([
    insertStatement(db, newId(), { ...attempt, kind: 'signup', subject: email }, nowSeconds),
    ...(domain === ''
      ? []
      : [
          insertStatement(
            db,
            newId(),
            { ...attempt, kind: 'signup_domain', subject: domain },
            nowSeconds,
          ),
        ]),
    pruneStatement(db, nowSeconds),
  ]);
}

/** Guessing verification or invitation tokens is refused per source after a few failures. */
export async function checkEmailTokenAllowed(
  db: D1Database,
  ip: string,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  return await checkSourceAllowed(
    db,
    'email_token',
    ip,
    EMAIL_TOKEN_MAX_FAILURES_PER_IP,
    nowSeconds,
  );
}

/**
 * A Google or Microsoft callback is refused per source once sign-ins from it
 * have failed too often: a refused callback is recorded as a failed sign-in,
 * so a source guessing at states or codes is locked out as one guessing
 * passwords is.
 */
export async function checkProviderSignInAllowed(
  db: D1Database,
  ip: string,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  return await checkSourceAllowed(db, 'login', ip, LOGIN_MAX_FAILURES_PER_IP, nowSeconds);
}

/** Presenting bearer tokens that are refused is capped per source, so a token cannot be guessed. */
export async function checkTokenAllowed(
  db: D1Database,
  ip: string,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  return await checkSourceAllowed(db, 'token', ip, TOKEN_MAX_FAILURES_PER_IP, nowSeconds);
}

/**
 * The anonymous share-link limits, counted per source address alone: there
 * is no account behind a share view to charge it to, and no subject the
 * visitor controls, so the address is the only bucket. Every recorded
 * attempt of the kind counts, whatever its outcome — a rejection row is a
 * rejection whether or not the secret parsed.
 */
export async function checkShareAllowed(
  db: D1Database,
  kind: ShareAttemptKind,
  ip: string,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  const since = isoSecondsAgo(nowSeconds, SHARE_RATE_LIMIT_WINDOW_SECONDS);
  const used = await countAttempts(db, kind, 'ip', ip, since, false);
  return decide(used < SHARE_LIMITS[kind], SHARE_RATE_LIMIT_WINDOW_SECONDS);
}

/**
 * A quota per account and per organization: every attempt of the kind counts,
 * whatever its outcome, against the account, which may spend `max` in the
 * window, and against its organization, which may spend
 * ORGANIZATION_QUOTA_ACCOUNTS accounts' worth however many members it has.
 */
export async function checkQuota(
  db: D1Database,
  kind: AttemptKind,
  subject: string,
  organizationId: string,
  max: number,
  windowSeconds: number,
  nowSeconds: number,
): Promise<RateLimitDecision> {
  const since = isoSecondsAgo(nowSeconds, windowSeconds);
  const [byAccount, byOrganization] = await Promise.all([
    countAttempts(db, kind, 'subject', subject, since, false),
    countAttempts(db, kind, 'organization_id', organizationId, since, false),
  ]);
  return decide(
    byAccount < max && byOrganization < max * ORGANIZATION_QUOTA_ACCOUNTS,
    windowSeconds,
  );
}

/** Record an attempt and prune rows older than the retention period. */
export async function recordAttempt(
  db: D1Database,
  attempt: Attempt,
  nowSeconds: number,
): Promise<void> {
  await db.batch([
    insertStatement(db, newId(), attempt, nowSeconds),
    pruneStatement(db, nowSeconds),
  ]);
}
