// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Named constants shared by the Worker, the client, tests, and scripts.
// This is the one module where bare literals are allowed (see eslint config);
// everywhere else a tunable must be imported from here or a sibling
// `constants.ts`.

// The deployment's name is not a constant: it is `vars.APP_NAME` in its
// Wrangler configuration, read by the Worker at run time (c.env.APP_NAME) and
// given to the SPA and the documents at build (scripts/vite-app-name.ts).

/**
 * Where this app's source code is. The license (AGPL-3.0, section 13) has
 * everybody who uses a changed copy over a network offered the source of that
 * copy, so a deployment that changes the code points this at its own.
 */
export const SOURCE_URL = 'https://github.com/RandyNorthrup/cablefolio';

export const HTTP_STATUS = {
  OK: 200,
  CREATED: 201,
  ACCEPTED: 202,
  NO_CONTENT: 204,
  /** The first of the 3xx statuses. */
  MULTIPLE_CHOICES: 300,
  FOUND: 302,
  NOT_MODIFIED: 304,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  /** A seat or a feature the organization's plan does not include. */
  PAYMENT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  NOT_ACCEPTABLE: 406,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
} as const;

/** Machine-readable error codes returned as `{ error: <code> }`. */
export const API_ERROR = {
  /** Signed in, but the account must pick its own password before anything else. */
  PASSWORD_CHANGE_REQUIRED: 'password_change_required',
  /** A second-factor code or recovery code that does not match. */
  INVALID_CODE: 'invalid_code',
  /** The code step of a sign-in without a live challenge (none, or expired). */
  CHALLENGE_EXPIRED: 'challenge_expired',
  NOT_FOUND: 'not_found',
  VALIDATION: 'validation_failed',
  UNAUTHENTICATED: 'unauthenticated',
  INVALID_CREDENTIALS: 'invalid_credentials',
  CSRF: 'cross_site_request_rejected',
  RATE_LIMITED: 'rate_limited',
  FORBIDDEN: 'forbidden',
  MAIL_UNAVAILABLE: 'mail_unavailable',
  CONFLICT: 'conflict',
  /** An `If-Match` naming a version the row no longer has: nothing was written. */
  STALE: 'stale',
  /** A create carrying an `id` that already names a different row. */
  ID_TAKEN: 'id_taken',
  /** A write under an archived client or property: unarchive it first. */
  ARCHIVED: 'archived',
  PAYLOAD_TOO_LARGE: 'payload_too_large',
  UNSUPPORTED_MEDIA_TYPE: 'unsupported_media_type',
  QUOTA_EXCEEDED: 'quota_exceeded',
  PDF_UNAVAILABLE: 'pdf_unavailable',
  ADDRESS_LOOKUP_UNAVAILABLE: 'address_lookup_unavailable',
  CREDENTIALS_UNAVAILABLE: 'credentials_unavailable',
  /** A bearer token that is unknown, revoked, or expired. */
  TOKEN_INVALID: 'invalid_token',
  /** A read-only token on a route that writes. */
  TOKEN_SCOPE: 'token_scope',
  /** A route that never takes a token (sign-in, sessions, secrets, tokens themselves). */
  TOKEN_NOT_ALLOWED: 'token_not_allowed',
  /** A request carrying both a session cookie and a bearer token. */
  AMBIGUOUS_CREDENTIALS: 'ambiguous_credentials',
  /** A service outside the app (a backup bucket) refused or failed what was asked of it. */
  UPSTREAM: 'upstream_failed',
  INTERNAL: 'internal_error',
  MISCONFIGURED: 'server_misconfigured',
  /** Inviting one more staff member would pass the organization's seat cap. */
  SEAT_LIMIT: 'seat_limit',
  /** A feature the organization's tier does not include. */
  TIER_REQUIRED: 'tier_required',
  /** A Google or Microsoft sign-in the providers' configuration does not have. */
  PROVIDER_UNAVAILABLE: 'provider_unavailable',
  /**
   * A staff seat beyond the subscription's paid quantity: the reply carries the
   * prorated price of one more, to confirm before it is bought.
   */
  SEAT_PURCHASE_REQUIRED: 'seat_purchase_required',
  /** A write in an organization whose subscription lapsed: it is read-only until paid. */
  READ_ONLY: 'read_only',
  /** A write in an organization that has not agreed to the terms yet (TERMS is set). */
  TERMS_REQUIRED: 'terms_required',
  /** Billing is not set up on this server, or Stripe could not be reached. */
  BILLING_UNAVAILABLE: 'billing_unavailable',
  /** An upload past the photo and file storage the plan gives the organization's seats. */
  STORAGE_LIMIT: 'storage_limit',
  /** One more property than the plan holds (the Free plan's cap). */
  PROPERTY_LIMIT: 'property_limit',
  /** One more active share link than the plan holds. */
  SHARE_LINK_LIMIT: 'share_link_limit',
  /** Open sign-up outbound action attempted before verifying an email address. */
  EMAIL_VERIFICATION_REQUIRED: 'email_verification_required',
  /** Operator tenant read attempted without an active organization support grant. */
  SUPPORT_GRANT_REQUIRED: 'support_grant_required',
} as const;

export type ApiErrorCode = (typeof API_ERROR)[keyof typeof API_ERROR];

// --- Authentication -------------------------------------------------------

// PBKDF2-SHA256 work factor for the login password hash. Cloudflare Workers
// hard-cap PBKDF2 at 100,000 iterations (DOMException above that), so this is
// the platform maximum rather than the OWASP recommendation of 600,000,
// whatever the plan's CPU budget (10 ms per request on Free, 30 s on Paid). The
// generated password's entropy (see PASSWORD_LENGTH) is the primary defense;
// this iteration count is defense in depth. M1 certification measured the real
// login CPU time in production logs.
export const AUTH_PBKDF2_ITERATIONS = 100_000;
export const AUTH_PBKDF2_SALT_BYTES = 16;
export const AUTH_PBKDF2_HASH_BITS = 256;
export const AUTH_PASSWORD_HASH_PREFIX = 'pbkdf2-sha256';

// 22 characters from a 62-symbol alphabet ≈ 131 bits of entropy.
export const PASSWORD_LENGTH = 22;
export const PASSWORD_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

// The session-signing key and the credential key are both 256-bit.
export const SECRET_KEY_BYTES = 32;

// --- Device credentials (AES-256-GCM, worker/crypto/aead.ts) ---------------

/** GCM's standard nonce length; a fresh random one per sealed value. */
export const CREDENTIAL_IV_BYTES = 12;
/** A password or passphrase as typed. */
export const SECRET_MAX_LENGTH = 1000;
/** A private key in PEM is a few kilobytes; this leaves room for a note beside it. */
export const SSH_KEY_MAX_LENGTH = 8192;
export const CREDENTIAL_NOTES_MAX_LENGTH = 2000;
export const SSH_PORT_MIN = 1;
export const SSH_PORT_MAX = 65_535;
/** Revealed credentials leave the screen on their own after this long. */
export const CREDENTIALS_HIDE_AFTER_MS = 60 * 1000;

// --- Client credential vault ---------------------------------

/** An entry's label ("Spectrum business portal"); matches the SQL CHECK. */
export const VAULT_LABEL_MAX_LENGTH = 120;
/** A base32 one-time-code seed as an authenticator app gives it, with room to spare. */
export const VAULT_TOTP_SEED_MAX_LENGTH = 256;

export const USERNAME_MAX_LENGTH = 64;
/** A chosen password (generated ones are PASSWORD_LENGTH); NIST's floor is 8, this is stricter. */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

// --- Password reset by email ----------------------------------------------

export const RESET_TOKEN_BYTES = 32;
export const RESET_TOKEN_TTL_MINUTES = 60;
export const RESET_TOKEN_TTL_SECONDS = RESET_TOKEN_TTL_MINUTES * 60;

// --- Sessions -------------------------------------------------------------

// `pm_` (Project Map) predates the per-deployment name (2026-11-13) and stays:
// a new cookie name would sign every browser out.
export const SESSION_COOKIE_NAME = 'pm_session';
/** Absolute lifetime of a session in days, as the privacy notice says it (docs/privacy.md). */
export const SESSION_MAX_AGE_DAYS = 30;
/** Absolute lifetime of a session: 30 days from sign-in, however active. */
export const SESSION_MAX_AGE_SECONDS = SESSION_MAX_AGE_DAYS * 24 * 60 * 60;
/** Days unused after which a session ends, as the privacy notice says it. */
export const SESSION_IDLE_TIMEOUT_DAYS = 7;
/** A session not used for this long ends: 7 days (a field tool, not a bank). */
export const SESSION_IDLE_TIMEOUT_SECONDS = SESSION_IDLE_TIMEOUT_DAYS * 24 * 60 * 60;
/** How often a busy session's last-seen time is written back, at most. */
export const SESSION_TOUCH_INTERVAL_SECONDS = 5 * 60;
/** The User-Agent kept on a session row, for the session list. */
export const SESSION_USER_AGENT_MAX_LENGTH = 256;
/** What a request without a Cloudflare-supplied address is recorded as (local dev, tests). */
export const UNKNOWN_ADDRESS = 'unknown';

// --- Organizations (migrations 0106–0107) ---------------

/**
 * The organization migration 0106 made for the installation's existing data.
 * Fixed so the migration's mirror triggers, the first sign-in that seeds the
 * owner (worker/routes/auth.ts), and the production rehearsal can name it.
 */
export const DEFAULT_ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001';
/** Where a new object of an organization is kept in the bucket: `orgs/{id}/…`. */
export const ORGANIZATION_OBJECT_PREFIX = 'orgs';
/** An organization's name, as migration 0106's CHECK allows it. */
export const ORGANIZATION_NAME_MAX_LENGTH = 200;
/** An organization's slug: lower-case letters, digits, and dashes (0106). */
export const ORGANIZATION_SLUG_MAX_LENGTH = 60;

// --- Identity (migrations 0108–0109) ----------------------------------------

/** An email address as RFC 5321 bounds it, and as 0108's CHECK does. */
export const EMAIL_MAX_LENGTH = 254;
/** Random bytes behind a verification or invitation link: 256 bits, as a reset's. */
export const EMAIL_TOKEN_BYTES = 32;
/** How long the link that proves a mailbox works: a sign-up's, or a new address's. */
export const VERIFY_TOKEN_TTL_MINUTES = 60;
export const VERIFY_TOKEN_TTL_SECONDS = VERIFY_TOKEN_TTL_MINUTES * 60;
/** How long an invitation's link works. */
export const INVITATION_TTL_DAYS = 7;
export const INVITATION_TTL_SECONDS = INVITATION_TTL_DAYS * 24 * 60 * 60;
/** A sign-up's trial: how long, and on which tier (the middle one). */
export const TRIAL_DAYS = 14;
export const TRIAL_SECONDS = TRIAL_DAYS * 24 * 60 * 60;
export const TRIAL_TIER = 'pro';
/** The tier with no subscription: one staff seat, capped volume, nothing to pay. */
export const FREE_TIER = 'free';
/** What a sign-up may start on: the trial tier's trial, or the Free plan. */
export const SIGNUP_PLANS = ['trial', 'free'] as const;
/** Sign-ups: the window, and how many per address, per source, and per email domain in it. */
export const SIGNUP_WINDOW_SECONDS = 60 * 60;
export const SIGNUPS_PER_ADDRESS = 3;
export const SIGNUPS_PER_IP = 10;
/** Per-domain sign-up ceiling in the sign-up window for custom domains. */
export const SIGNUPS_PER_DOMAIN = 15;
/** Higher per-domain ceiling for major shared mailbox providers such as Gmail or Outlook. */
export const SIGNUPS_PER_COMMON_DOMAIN = 60;
/** Wrong verification or invitation tokens from one address in the login window before it is locked. */
export const EMAIL_TOKEN_MAX_FAILURES_PER_IP = 10;
/**
 * Mails one signed-in account may cause an hour — invitations, new and sent
 * again, links to confirm an address, and the operator's service notices and
 * their tests, a notice counting once: a team's worth, not a mailing list.
 */
export const ACCOUNT_MAILS_PER_HOUR = 30;
/** Digits tried after a username taken by someone else ("ana", "ana2", … "ana99"). */
export const USERNAME_SUFFIX_ATTEMPTS = 99;

// --- Billing (Stripe, migration 0110) ----------------

/** Where the Stripe API is reached; the client takes another base for its tests. */
export const STRIPE_API_BASE = 'https://api.stripe.com';
/**
 * The Stripe API version every request names (`Stripe-Version`), so the shapes
 * read here never move with the account's default. The webhook endpoint is
 * created with the same version.
 */
export const STRIPE_API_VERSION = '2026-10-28.endive';
/** How long a request to Stripe may take. */
export const STRIPE_FETCH_TIMEOUT_MS = 10 * 1000;
/** A webhook's `t=` may be this far from now, either way, before it is refused as stale: five minutes. */
export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 5 * 60;
/** The Stripe-Signature header a webhook carries. */
export const STRIPE_SIGNATURE_HEADER = 'Stripe-Signature';
/** The intervals a tier is sold by, one Stripe Price each. */
export const BILLING_INTERVALS = ['month', 'year'] as const;
/** A past-due subscription keeps everything working this long before the organization is read-only. */
export const BILLING_GRACE_DAYS = 14;
export const BILLING_GRACE_SECONDS = BILLING_GRACE_DAYS * 24 * 60 * 60;
/**
 * How far ahead of a yearly renewal its reminder is mailed. US renewal laws ask
 * for one between 25 and 40 days before; the nightly run sends it on the first
 * night inside this, which leaves three more nights should the mail fail.
 */
export const RENEWAL_REMINDER_DAYS = 28;
export const RENEWAL_REMINDER_SECONDS = RENEWAL_REMINDER_DAYS * 24 * 60 * 60;
/** A canceled organization stays read-only this long before deletion after notice. */
export const BILLING_CANCELLED_KEEP_DAYS = 30;
export const BILLING_CANCELLED_KEEP_SECONDS = BILLING_CANCELLED_KEEP_DAYS * 24 * 60 * 60;
/** Waiting period between an owner requesting deletion and scheduled crypto-shredding/purge. */
export const ORGANIZATION_DELETION_WAIT_DAYS = 14;
export const ORGANIZATION_DELETION_WAIT_SECONDS = ORGANIZATION_DELETION_WAIT_DAYS * 24 * 60 * 60;
/** Advance email notice before a canceled organization's retention ends and data is purged. */
export const ORGANIZATION_CANCELLED_NOTICE_DAYS = 7;
export const ORGANIZATION_CANCELLED_NOTICE_SECONDS =
  ORGANIZATION_CANCELLED_NOTICE_DAYS * 24 * 60 * 60;
/** Longest deletion reason note recorded on request. */
export const ORGANIZATION_DELETION_REASON_MAX_LENGTH = 500;

// --- Platform administration and support grants (migration 0129) -----

export const SUPPORT_GRANT_MIN_HOURS = 1;
export const SUPPORT_GRANT_DEFAULT_HOURS = 24;
export const SUPPORT_GRANT_MAX_HOURS = 168;
export const SUPPORT_GRANT_REASON_MAX_LENGTH = 500;
export const PLATFORM_ORGANIZATIONS_LIMIT = 200;
/** Recent tenant audit events included in an operator support view. */
export const SUPPORT_VIEW_AUDIT_LIMIT = 25;

// --- Service notices (migration 0142) ---------------------------------

/** The longest subject and body of the operator's mail to every organization; the table holds the same. */
export const SERVICE_NOTICE_SUBJECT_MAX_LENGTH = 150;
export const SERVICE_NOTICE_BODY_MAX_LENGTH = 10_000;
/** Notices the Platform page lists, newest first. */
export const SERVICE_NOTICES_LISTED = 200;
/** Mails one scheduled run sends: 600 an hour, and a small share of the queries a run may make. */
export const SERVICE_NOTICE_BATCH = 50;
/**
 * How long after each failed attempt the next is made; after the last one the
 * delivery has failed. The last wait is over a day, so a daily sending limit
 * that ran out has been renewed by then.
 */
export const SERVICE_NOTICE_RETRY_MINUTES = [15, 120, 1500] as const;
/**
 * A delivery claimed this long ago without an outcome belongs to a run that
 * stopped: a scheduled run lasts fifteen minutes at most. Nobody knows whether
 * the mail went, so it counts as failed and is never sent again.
 */
export const SERVICE_NOTICE_CLAIM_SECONDS = 30 * 60;

/**
 * The least time Stripe Checkout lets `subscription_data.trial_end` lie ahead
 * (the pinned version's reference: "at least 48 hours in the future").
 */
export const STRIPE_CHECKOUT_MIN_TRIAL_SECONDS = 48 * 60 * 60;
/**
 * How long a Checkout Session that carries a trial stays open (Stripe allows
 * thirty minutes to a day): an hour, so the trial end it was made with is
 * still Stripe's 48 hours ahead whenever it is completed.
 */
export const BILLING_TRIAL_CHECKOUT_SECONDS = 60 * 60;
/** How long the Worker keeps a Stripe Price it has read before reading it again. */
export const STRIPE_PRICE_CACHE_SECONDS = 5 * 60;
/** A seat's price preview may be confirmed this long after it was shown; then it is asked again. */
export const SEAT_PREVIEW_MAX_AGE_SECONDS = 10 * 60;
/**
 * The nightly reconciliation runs in the five-minute cron's first run after
 * this hour, UTC: each live subscription is read from Stripe and any drift
 * repaired.
 */
export const BILLING_RECONCILE_HOUR_UTC = 3;
/** How often the cron runs (wrangler.jsonc `triggers.crons`), so the nightly job lands on one run. */
export const CRON_INTERVAL_SECONDS = 5 * 60;
/** The longest Stripe id or event type kept (an event id, a customer id). */
export const STRIPE_ID_MAX_LENGTH = 255;

// --- Google and Microsoft sign-in (OpenID Connect) ------

/** The signed cookie that carries a sign-in's state, nonce, and PKCE verifier to its callback. */
export const OIDC_COOKIE_NAME = 'pm_oidc';
/** How long a provider sign-in may take from the button to the callback: 10 minutes. */
export const OIDC_FLOW_TTL_SECONDS = 10 * 60;
/** Random bytes behind `state`, `nonce`, and the PKCE verifier (RFC 7636 asks for 32). */
export const OIDC_RANDOM_BYTES = 32;
/** Clock difference tolerated on an ID token's `exp`, `iat`, and `nbf`. */
export const OIDC_CLOCK_SKEW_SECONDS = 60;
/** The longest a provider's signing keys are kept, whatever their Cache-Control says. */
export const OIDC_JWKS_MAX_AGE_SECONDS = 24 * 60 * 60;
/** How long a token or keys request to a provider may take. */
export const OIDC_FETCH_TIMEOUT_MS = 10 * 1000;
/** An ID token is a few kilobytes; anything far larger is refused before it is parsed. */
export const OIDC_ID_TOKEN_MAX_LENGTH = 16 * 1024;
/** The providers a person may sign in with. */
export const OIDC_PROVIDERS = ['google', 'microsoft'] as const;

// --- Personal API tokens (migration 0033, worker/auth/api-token.ts) --------

/**
 * Every token starts with this, so one is recognizable in a script or a leak
 * scanner. `pm_` (Project Map) predates the per-deployment name (2026-11-13)
 * and stays: every token already issued carries it.
 */
export const API_TOKEN_PREFIX = 'pm_';
/** Random bytes behind a token (base64url after the prefix): 256 bits. */
export const API_TOKEN_BYTES = 32;
/** How much of a token its list shows: enough to tell two apart, useless to guess from. */
export const API_TOKEN_DISPLAY_LENGTH = 8;
export const API_TOKEN_NAME_MAX_LENGTH = 80;
/** What a token may do: read the map, or read and write it. */
export const API_TOKEN_SCOPES = ['read', 'write'] as const;
/** A token that expires does so within a year; one that never expires is allowed but is the person's choice. */
export const API_TOKEN_MAX_EXPIRY_DAYS = 365;
/** Live (unrevoked, unexpired) tokens one account may hold at once. */
export const API_TOKENS_PER_ACCOUNT = 10;
/** How often a busy token's last-used time is written back, at most. */
export const API_TOKEN_TOUCH_INTERVAL_SECONDS = 5 * 60;
/** Refused bearer tokens from one address in the login window before it is locked. */
export const TOKEN_MAX_FAILURES_PER_IP = 20;
/** The scheme the Authorization header carries a token under. */
export const BEARER_SCHEME = 'Bearer';

// --- MCP server (worker/mcp/, worker/routes/mcp.ts) ----------

/**
 * The Model Context Protocol endpoint, where a customer's own AI client
 * (Claude, Claude Code, Cursor, any Streamable HTTP client) connects with an
 * API token, and the plan feature the hosted service sells it under:
 * `enforcePlan` gates `POST path` as `planFeature`. An installation without
 * plans has the server.
 */
export const MCP_ENDPOINT = { path: '/api/mcp', planFeature: 'mcp_server' } as const;
/** Rows a list tool answers when the AI asks for no particular number. */
export const MCP_PAGE_SIZE = 25;
/** The most rows one list tool call answers, whatever the AI asks for. */
export const MCP_PAGE_SIZE_MAX = 100;
/**
 * The largest structured result one tool call answers, in bytes of JSON:
 * about ten thousand tokens, so a result fits an AI client's tool-output
 * budget (Claude Code warns past 10k tokens) with room for the question. A
 * longer list is paged; a longer record has its lists cut short and says so.
 */
export const MCP_RESULT_MAX_BYTES = 40 * 1024;

// --- Webhooks (migration 0033, worker/webhooks/) ---------------------------

/** Where a webhook may point: an https URL of at most this many characters. */
export const WEBHOOK_URL_MAX_LENGTH = 500;
/** What a webhook may subscribe to: map changes, and the security audit log. */
export const WEBHOOK_EVENTS = ['change', 'audit'] as const;
/** The signing secret: 256 random bits, base64url. */
export const WEBHOOK_SECRET_BYTES = 32;
/** How long one delivery waits for the receiver to answer. */
export const WEBHOOK_DELIVERY_TIMEOUT_MS = 10 * 1000;
/**
 * After a failed attempt n (counted from 1), the next is due this many
 * minutes later; once the list runs out the delivery is given up. Six
 * attempts over about twelve and a half hours.
 */
export const WEBHOOK_RETRY_MINUTES = [1, 5, 30, 120, 600] as const;
/** Failed attempts in a row (across deliveries) before a webhook is turned off by itself. */
export const WEBHOOK_DISABLE_AFTER_FAILURES = 20;
/** Deliveries listed per webhook, newest first. */
export const WEBHOOK_DELIVERIES_LISTED = 50;
/** Due deliveries re-attempted per scheduled run. */
export const WEBHOOK_RETRY_BATCH = 20;
/** Of those, how many wait for their receivers at the same time. */
export const WEBHOOK_RETRIES_AT_ONCE = 5;
/** How long a retry has a delivery to itself before the next scheduled run may take it up. */
export const WEBHOOK_CLAIM_SECONDS = 5 * 60;
/** A receiver's error, kept on the delivery row, is cut here. */
export const WEBHOOK_ERROR_MAX_LENGTH = 200;
/**
 * The headers every delivery carries beside `Content-Type: application/json`.
 * `X-ProjectMap-` predates the per-deployment name (2026-11-13) and stays the
 * same whatever a deployment is called: receivers check these exact names,
 * as browsers keep the cookies' names.
 */
export const WEBHOOK_HEADERS = {
  EVENT: 'X-ProjectMap-Event',
  DELIVERY: 'X-ProjectMap-Delivery',
  TIMESTAMP: 'X-ProjectMap-Timestamp',
  SIGNATURE: 'X-ProjectMap-Signature',
} as const;
/** The signature header's value is this, then the hex HMAC-SHA256 of `timestamp.body`. */
export const WEBHOOK_SIGNATURE_PREFIX = 'sha256=';
/** The event a test delivery carries. */
export const WEBHOOK_PING_EVENT = 'ping';

// --- Profiles -------------------------------------------------------------

export const DISPLAY_NAME_MAX_LENGTH = 100;
export const PROFILE_TITLE_MAX_LENGTH = 100;
export const PHONE_MAX_LENGTH = 40;
/** A profile picture after the browser has resized it: a small square. */
export const AVATAR_EDGE_PX = 256;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

// --- Second factor (TOTP; worker/auth/totp-constants.ts has the RFC values) ---

/**
 * The challenge cookie set after a correct password when a code is still owed.
 * Named like the session cookie, before the per-deployment name, and kept with it.
 */
export const MFA_COOKIE_NAME = 'pm_mfa';
/** How long the code step may take after the password: 5 minutes. */
export const MFA_CHALLENGE_TTL_SECONDS = 5 * 60;
/** A typed code: six digits, or a recovery code with its hyphen and stray spaces. */
export const MFA_CODE_MAX_LENGTH = 16;

// --- Login rate limiting (D1-backed) --------------------------------------

export const LOGIN_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
/** Failed sign-ins against one account in the window before it is locked. */
export const LOGIN_MAX_FAILURES_PER_ACCOUNT = 5;
/** Failed sign-ins from one address in the window before it is locked. */
export const LOGIN_MAX_FAILURES_PER_IP = 10;
/**
 * The part of an IPv6 address a limit counts as one source: a provider hands
 * each customer at least a /64, so anyone has more whole addresses than a
 * limit could ever count.
 */
export const RATE_LIMIT_IPV6_PREFIX = 64;
/** Hours an attempt row is kept, as the privacy notice says it (docs/privacy.md). */
export const LOGIN_ATTEMPT_RETENTION_HOURS = 24;
/** Attempts older than this are pruned on every login. */
export const LOGIN_ATTEMPT_RETENTION_SECONDS = LOGIN_ATTEMPT_RETENTION_HOURS * 60 * 60;
/** Reset mails: the window, and how many per account and per address in it. */
export const RESET_REQUEST_WINDOW_SECONDS = 60 * 60;
export const RESET_REQUESTS_PER_ACCOUNT = 3;
export const RESET_REQUESTS_PER_IP = 10;
/** Wrong reset tokens from one address in the login window before it is locked. */
export const RESET_MAX_FAILURES_PER_IP = 10;

// --- Per-account quotas on costly routes (worker/http/quota.ts) -----------

export const QUOTA_WINDOW_SECONDS = 60 * 60;
/** PDF renders an hour: each spends Browser Rendering time, which the plan bills past what it includes. */
export const PDF_RENDERS_PER_HOUR = 20;
/** Photo uploads an hour: a busy site visit, not a script. */
export const PHOTO_UPLOADS_PER_HOUR = 300;
/** File uploads an hour: a day's tester results and manuals, not a bulk import. */
export const ATTACHMENT_UPLOADS_PER_HOUR = 120;
/** Address lookups an hour: typing in the property form, debounced. */
export const GEOCODE_LOOKUPS_PER_HOUR = 120;
/** Credential-key rotations an hour: each re-seals every sealed row. */
export const KEY_ROTATIONS_PER_HOUR = 5;
/** How often one rotation goes over an organization's secrets before it gives up with both keys kept. */
export const KEY_ROTATION_MAX_PASSES = 5;
/** Device imports an hour: each can add up to IMPORT_MAX_ROWS devices, one write each. */
export const IMPORTS_PER_HOUR = 20;
/**
 * An organization's quota is this many accounts' worth: a team of fifty does
 * not get fifty times the PDF budget for free, while a few people working the
 * same hour are never held to one person's share. Tiers set their own in S3;
 * until then this is every organization's.
 */
export const ORGANIZATION_QUOTA_ACCOUNTS = 5;
/**
 * MCP tool calls an hour: an AI client answering a question makes a handful, a
 * long session a few hundred; a loop that would read the whole estate call by
 * call is stopped here. Each call also costs an audit row and a few database
 * reads.
 */
export const MCP_TOOL_CALLS_PER_HOUR = 600;
/**
 * Multipart bodies (photo, file, and memo uploads) over this are refused
 * before they are read. It is the outermost ceiling only: every upload route
 * checks its own, tighter limit first — a photo against PHOTO_MAX_BYTES, a
 * file against ATTACHMENT_MAX_BYTES, a memo against VIDEO_MAX_BYTES or
 * AUDIO_MAX_BYTES — so raising this never widens what any route accepts. It
 * sits just above the largest of them (a video memo plus its framing).
 */
export const FORM_BODY_MAX_BYTES = 28 * 1024 * 1024;

// --- Password policy (shared/password-policy.ts) --------------------------

/** A password must not contain the username once the username is this long. */
export const PASSWORD_USERNAME_MIN_LENGTH = 3;
export const PASSWORD_MIN_DISTINCT_CHARACTERS = 4;
/** Substrings that put a password on every guessing list, whatever its length. */
export const COMMON_PASSWORD_FRAGMENTS = [
  'password',
  'passw0rd',
  'qwerty',
  'letmein',
  'welcome',
  'iloveyou',
  '12345678',
] as const;

// --- Request bodies -------------------------------------------------------

/**
 * Ceiling for a JSON request body. The largest legitimate one — a switch
 * with 128 labeled ports, 8 WAN links, and full notes, or a credential
 * record with an 8 KB key — is under 64 KB; anything past this is not a
 * form and is refused before it is parsed.
 */
export const JSON_BODY_MAX_BYTES = 256 * 1024;

// --- Entity field limits --------------------------------------------------

export const NAME_MAX_LENGTH = 200;
export const SHORT_TEXT_MAX_LENGTH = 500;
export const NOTES_MAX_LENGTH = 5000;
export const EXTRAS_MAX_ENTRIES = 50;
export const EXTRA_KEY_MAX_LENGTH = 100;
export const EXTRA_VALUE_MAX_LENGTH = 1000;
export const PORTS_MAX_ENTRIES = 128;
/** Port counts switches actually come in; the form offers only these. */
export const SWITCH_PORT_COUNTS = [4, 5, 8, 10, 12, 16, 24, 28, 48, 52] as const;
/** LAN ports a gateway (modem, router, firewall) commonly has, offered as one-tap picks. */
export const GATEWAY_PORT_PRESETS = [1, 2, 4, 5, 8, 10, 16] as const;
export const GATEWAY_MAX_PORTS = 64;
/** Jacks a telecom wall outlet usually has, offered as one-tap picks. */
export const OUTLET_JACK_PRESETS = [1, 2, 4, 6] as const;
/** No wall plate holds more jacks than this. */
export const OUTLET_MAX_JACKS = 12;
/** Patch panels are counted with a stepper; nothing sensible exceeds this. */
/** The carriers a modem or ONT is usually from; "Other" reveals a name field. */
export const ISP_NAMES = [
  'AT&T',
  'Verizon Fios',
  'Spectrum',
  'Xfinity',
  'Cox',
  'Starlink',
  'T-Mobile Home Internet',
  'Frontier',
  'Quantum Fiber (CenturyLink)',
  'Optimum',
  'Google Fiber',
  'Other',
] as const;
export const OTHER_CHOICE = 'Other';
/** What a server or NAS does; a box can hold several at once. */
export const SERVER_ROLES = [
  'File share',
  'DHCP server',
  'DNS server',
  'Email server',
  'Domain controller',
  'Backup target',
  'Virtualization host',
  'Web server',
  'Database',
  'Camera recording',
  'Print server',
  'Other',
] as const;
export const PATCH_PANEL_MAX_PORTS = 999;
// A media converter or passive splitter mates two connector sides: port 1 is
// the A side (the input), every higher port is a B side leg. Two ports is the
// plain converter; a 1:32 optical splitter is the widest anyone hangs on a
// wall, so 33 ports is the ceiling.
export const CONVERTER_MIN_PORTS = 2;
export const CONVERTER_MAX_PORTS = 33;
/** Port counts offered as one-tap picks: a pair, then 1:2, 1:4, 1:8, 1:16. */
export const CONVERTER_PORT_PRESETS = [2, 3, 5, 9, 17];
/** Meters in one foot, for comparing a run's length against a cable type's recommended maximum. */
export const METERS_PER_FOOT = 0.3048;
/** The height of one rack unit in millimeters (EIA-310: 1.75 in), for a patch cord's reach. */
export const RACK_UNIT_MM = 44.45;
/**
 * What a patch cord needs beyond the straight vertical drop between two ports
 * in one rack: the bend out of each jack and the turn into the cable manager. A
 * cord shorter than the drop plus this cannot be plugged in without strain,
 * which is when the link is flagged.
 */
export const PATCH_CORD_SLACK_MM = 150;
export const MILLIMETERS_PER_METER = 1000;
/** A LAG or mirror group's label ("ag0", "Uplink bond", "Mirror to IDS"). */
export const PORT_GROUP_LABEL_MAX_LENGTH = 40;
/** The most ports one LAG or mirror group may name; a bond or a mirror wider than this is not one anyone documents. */
export const PORT_GROUP_MAX_MEMBERS = 64;
/**
 * The most switches one stack may hold (migration 0100): Cisco StackWise and
 * Juniper Virtual Chassis top out at 8 to 10 members, so 16 covers every stack
 * anyone documents with room to spare.
 */
export const STACK_MAX_MEMBERS = 16;
/** A stack is two switches at least: one alone is a switch. */
export const STACK_MIN_MEMBERS = 2;
/** A stack's name ("Core stack"). */
export const STACK_NAME_MAX_LENGTH = 80;
/** How a WAN gets its address. */
export const WAN_ADDRESS_MODES = ['DHCP', 'Static', 'PPPoE'] as const;
/** WAN links a gateway can carry; more than this is not a gateway anyone documents. */
export const WANS_MAX_ENTRIES = 8;
/** A VLAN tag is 1–4094 (802.1Q); untagged is left blank rather than written 0. */
export const VLAN_TAG_MIN = 1;
export const VLAN_TAG_MAX = 4094;
/** A VLAN's name on the property's table ("Cameras", "Guest Wi-Fi"). */
export const VLAN_NAME_MAX_LENGTH = 60;
/** What shape a computer comes in. */
export const COMPUTER_FORM_FACTORS = [
  'Desktop',
  'Laptop',
  'Workstation',
  'Mini PC',
  'Thin client',
  'Tablet',
  'Other',
] as const;
/** What kind of printer sits on the network. */
export const PRINTER_KINDS = [
  'Laser',
  'Inkjet',
  'Multifunction',
  'Label',
  'Receipt',
  'Plotter',
  'Other',
] as const;
/** How an endpoint reaches the network. */
export const ENDPOINT_CONNECTIONS = ['Wired', 'Wi-Fi', 'Wired and Wi-Fi'] as const;
// A device's service history: one line saying what happened, the notes beneath
// it, and whoever did the work.
export const SERVICE_SUMMARY_MAX_LENGTH = 200;
export const SERVICE_NOTES_MAX_LENGTH = 2000;
export const SERVICE_TECHNICIAN_MAX_LENGTH = 120;

// A stock place: the warehouse, a van, an office shelf. Its name is a node name
// (NAME_MAX_LENGTH); what is written about it — the shelf numbering, the
// registration of the van — is bounded like every other record's notes.
export const STOCK_PLACE_NOTES_MAX_LENGTH = 2000;

// Security and life-safety devices. A reader, a door's hardware,
// and a notification appliance each come in a handful of kinds an installer
// names on the drawing; the ceilings are the largest panel anyone fits.
/** What a credential is presented to at the door. */
export const ACCESS_READER_KINDS = [
  'Card',
  'Fob',
  'Keypad',
  'Card and keypad',
  'Biometric',
  'Mobile credential',
  'Multi-technology',
  'Other',
] as const;
/** The hardware that holds a door shut, and what it does when power is lost. */
export const DOOR_HARDWARE_KINDS = [
  'Electric strike',
  'Maglock',
  'Electrified lever',
  'Electrified mortise',
  'Electrified panic bar',
  'Other',
] as const;
export const DOOR_FAIL_MODES = ['Fail secure', 'Fail safe'] as const;
/** What a notification appliance does when the panel calls for it. */
export const NOTIFICATION_KINDS = [
  'Horn',
  'Strobe',
  'Horn/strobe',
  'Speaker/strobe',
  'Bell',
  'Other',
] as const;
/** Doors one access control panel drives, boards included. */
export const ACCESS_PANEL_MAX_DOORS = 128;
/** Zones one intrusion or fire panel carries; an addressable loop is the widest. */
export const PANEL_MAX_ZONES = 1024;

// AV and control devices. Each ceiling is the largest figure any
// installed unit of that kind carries, so a typo is caught without refusing a
// real device.
/** Amplifier channels; a large distributed-audio amplifier has this many zones at most. */
export const AMPLIFIER_MAX_CHANNELS = 64;
/** What one amplifier channel or one speaker is rated at, in watts. */
export const AUDIO_MAX_WATTS = 5000;
/** A projector's brightness in ANSI lumens. */
export const PROJECTOR_MAX_LUMENS = 50_000;
/** Buttons on one keypad. */
export const KEYPAD_MAX_BUTTONS = 24;
/** What a sensor senses (J7: the same device serves AV, automation, alarm). */
export const SENSOR_KINDS = [
  'Motion',
  'Occupancy',
  'Door / window contact',
  'Glass break',
  'Smoke',
  'Heat',
  'Carbon monoxide',
  'Water',
  'Temperature',
  'Humidity',
  'Daylight',
  'Other',
] as const;
/** How a screen is held up; a signage panel and a meeting-room display differ by this. */
export const SCREEN_MOUNTS = ['Wall', 'Stand', 'Ceiling', 'Cart', 'Recessed', 'Other'] as const;
/** How a 3D printer lays material down. */
export const PRINTER_3D_PROCESSES = ['FDM', 'SLA', 'MSLA', 'SLS', 'Other'] as const;
/** A screen's diagonal in inches; nothing sold as one display is larger than this. */
export const SCREEN_DIAGONAL_MAX_INCHES = 200;
/** A switch's PoE budget in watts; nothing a closet holds supplies more than this. */
export const SWITCH_POE_BUDGET_MAX_WATTS = 10_000;
/**
 * What one device may be recorded as drawing from its outlet, in watts; a blade
 * chassis is a few kilowatts, nothing in a client's rack more.
 */
export const DEVICE_DRAW_MAX_WATTS = 20_000;
/** The largest capacity a UPS, PDU, or power strip may be recorded with, in watts. */
export const POWER_CAPACITY_MAX_WATTS = 100_000;
/**
 * The power factor a UPS's VA rating is turned into watts with when it records
 * no watt rating of its own. 0.6 is the low end of the small line-interactive
 * units a client's closet holds (a 1500 VA unit rated 900 W); a higher-rated
 * unit should record its watts, which then win.
 */
export const UPS_DEFAULT_POWER_FACTOR = 0.6;
/** What one port can draw in watts (802.3bt type 4 is 90 W at the PSE). */
export const PORT_POE_MAX_WATTS = 100;
/** The bands a Wi-Fi radio works in. */
export const RADIO_BANDS = ['2.4 GHz', '5 GHz', '6 GHz'] as const;
/** Channel widths in MHz a radio can be set to; blank when not recorded. */
export const RADIO_WIDTHS = ['20', '40', '80', '160', '320'] as const;
/** Radios one device carries; a tri-band AP has three, a few have four. */
export const RADIOS_MAX_ENTRIES = 6;
/**
 * How high an access point hangs, in whole feet or meters. A survey tool
 * records the height because coverage depends on it; nothing anyone mounts by
 * hand goes above this, in either unit.
 */
export const MOUNT_HEIGHT_MAX = 200;
/** The antenna an access point uses; what a survey (Ekahau, Hamina) asks for first. */
export const ANTENNA_TYPES = [
  'Internal',
  'Omni',
  'Directional',
  'Patch',
  'Sector',
  'Yagi',
  'Other',
] as const;
/** Which way the antenna faces, as a survey records it. */
export const ANTENNA_ORIENTATIONS = [
  'Down (ceiling)',
  'Up (floor)',
  'Horizontal (wall)',
  'Angled',
] as const;

// --- Port fields: connector, media/speed, VLAN mode, PoE mode ------------
// These extend a port row (shared/item-types.ts `portSchema`), which lives
// in a device's `details` JSON, so no migration carries them: a port
// recorded before any of them simply leaves it blank/absent, and the reads
// below treat that as the default. B2 (connector), C2 (speed, duplex, and
// enabled), C3 (VLAN mode and tagged tags), and C4 (PoE mode) all live here.

/** The physical connector a port presents; blank/absent for a port recorded before B2. */
export const PORT_CONNECTORS = [
  'RJ45',
  'SFP',
  'SFP+',
  'SFP28',
  'QSFP',
  'LC',
  'SC',
  'E2000',
  'ST',
  'MPO',
  'console',
  'USB',
  'power',
] as const;
/** The link speed a port runs at (negotiated or configured); blank when not recorded. */
export const PORT_SPEEDS = ['100M', '1G', '2.5G', '5G', '10G', '25G', '40G', '100G'] as const;
/**
 * The optic standards a transceiver in a port's cage is usually recorded as,
 * offered as suggestions; anything else is typed. The IEEE names, plus DAC for
 * a direct-attach copper cable.
 */
export const TRANSCEIVER_STANDARDS = [
  '1000BASE-SX',
  '1000BASE-LX',
  '1000BASE-T',
  '10GBASE-SR',
  '10GBASE-LR',
  '10GBASE-ER',
  '10GBASE-T',
  '25GBASE-SR',
  '25GBASE-LR',
  '40GBASE-SR4',
  '40GBASE-LR4',
  '100GBASE-SR4',
  '100GBASE-LR4',
  '100GBASE-CWDM4',
  'DAC',
] as const;
/** The duplex a port runs at: negotiated, or forced full or half; blank when not recorded. */
export const PORT_DUPLEXES = ['auto', 'full', 'half'] as const;
/** How a port carries VLANs: one access tag, or a trunk with a native tag and tagged tags. */
export const PORT_MODES = ['access', 'trunk'] as const;
export const DEFAULT_PORT_MODE = 'access';
/**
 * PoE the port supplies: off, auto (negotiated), or a forced class. A port
 * recorded before C4 with the old `poe:true` reads as `auto`, `poe:false` as
 * `off`, so the boolean stays meaningful (shared/item-types.ts `portPoeMode`).
 */
export const PORT_POE_MODES = ['off', 'auto', 'af', 'at', 'bt'] as const;

// --- Modular panels, breakout positions, and numbering --
// A patch panel can hold swappable cassettes, each a small block of ports; a
// rear port can carry several positions for a breakout, an MPO trunk fanning to
// N legs; and a panel's ports can be numbered and laid out to taste. All three
// live in a panel's `details` JSON beside its existing port model, so no port
// row or endpoint recorded before them reads any differently — a cassette-less
// panel is a flat port count, as it was.

/** Cassettes one modular panel may hold; more than this is not a panel anyone racks. */
export const PANEL_MAX_CASSETTES = 24;
/** Ports one cassette (module) carries; a high-density LC cassette tops out here. */
export const CASSETTE_MAX_PORTS = 48;
/** Ports a cassette usually comes in, offered as one-tap picks. */
export const CASSETTE_PORT_PRESETS = [6, 8, 12, 24] as const;
/** The ports a new cassette starts with (a common 12-fiber LC module). */
export const DEFAULT_CASSETTE_PORTS = 12;
/**
 * Positions a single multi-position port may fan out to: an MPO trunk breaks
 * out to at most 24 legs (MPO-24). A port left at one position is a plain
 * single-jack port, exactly as before positions existed.
 */
export const PORT_MAX_POSITIONS = 24;
/** Position counts a breakout port usually has, offered as one-tap picks. */
export const PORT_POSITION_PRESETS = [4, 8, 12, 24] as const;
/** The largest number a panel's numbering may start from or step by. */
export const PANEL_NUMBER_MAX = 9999;
/** A panel numbers its ports from 1, one at a time, unless its layout says otherwise. */
export const DEFAULT_PANEL_NUMBER_START = 1;
export const DEFAULT_PANEL_NUMBER_STEP = 1;
export const DEFAULT_PORT_POE_MODE = 'off';
export const PORT_POE_MODE_LABELS: Readonly<Record<(typeof PORT_POE_MODES)[number], string>> = {
  off: 'Off',
  auto: 'Auto',
  af: '802.3af',
  at: '802.3at',
  bt: '802.3bt',
};

// --- Port naming rules, opt-in per template --------------------------
/** A port name under an enforcing template: unique within the device, uppercase, at most this long. */
export const PORT_NAME_MAX_LENGTH = 10;
/** How much of an enforced port name is shown before an ellipsis takes the rest. */
export const PORT_NAME_DISPLAY_LENGTH = 5;

// --- Device templates with a face layout -----------------------------
// A preset may carry a `layout`: the device's front and back faces, each a set
// of port groups (a connector, a name prefix, a counting direction, and a grid
// of rows × columns whose port numbers are computed), text fields, and icons,
// at a height of 1–8U. The rack drawing is made from it; here it is the data
// and its editor.
export const TEMPLATE_MIN_U = 1;
export const TEMPLATE_MAX_U = 8;
export const TEMPLATE_GROUP_MIN = 1;
export const TEMPLATE_GROUP_MAX_ROWS = 99;
export const TEMPLATE_GROUP_MAX_COLS = 99;
/** Port groups, text fields, and icons one face may carry. */
export const TEMPLATE_MAX_GROUPS = 24;
export const TEMPLATE_MAX_TEXTS = 24;
export const TEMPLATE_MAX_ICONS = 12;
export const TEMPLATE_PREFIX_MAX_LENGTH = 12;
export const TEMPLATE_TEXT_MAX_LENGTH = 40;
/** A port group's start number, and the ceiling a computed number may reach. */
export const TEMPLATE_PORT_NUMBER_MAX = 9999;
/** How a group's grid is counted: left-to-right (row by row) or top-to-bottom (column by column). */
export const TEMPLATE_COUNT_DIRECTIONS = ['ltr', 'ttb'] as const;
export const DEFAULT_COUNT_DIRECTION = 'ltr';

// --- Rack item faces -------------------------------------------------
/** Which face of the rack a device sits on; a full-depth device occupies both. */
export const ITEM_FACES = ['front', 'back'] as const;
export const DEFAULT_ITEM_FACE = 'front';

// --- Power feeds (shared/power.ts) ----------------------------------------

/**
 * The highest outlet number a feed may name. A source that declares how
 * many outlets it has is held to that count; one that leaves the field
 * blank is held to this ceiling, which is also the CHECK in migration
 * 0035. Nothing a technician documents has more outlets than this.
 */
export const OUTLET_MAX = 96;

// --- Search ---------------------------------------------------------------

export const SEARCH_QUERY_MIN_LENGTH = 2;
export const SEARCH_QUERY_MAX_LENGTH = 80;
/** Hits returned at most; the reply says when more matched. */
export const SEARCH_RESULT_LIMIT = 30;

// --- Address autocomplete -------------------------------------------------

// Address suggestions come from Mapbox Geocoding v6, proxied through the
// Worker so the token stays a server secret (worker/geocode/mapbox.ts).
// Without a MAPBOX_TOKEN the feature is off and the field is a plain input.
export const ADDRESS_QUERY_MIN_LENGTH = 3;
export const ADDRESS_QUERY_MAX_LENGTH = 200;
/** Suggestions offered at once; a phone list longer than this is noise. */
export const ADDRESS_SUGGESTION_LIMIT = 5;
/** Milliseconds a keystroke waits before a lookup, so typing is not one call per letter. */
export const ADDRESS_SUGGEST_DEBOUNCE_MS = 250;
/** Mapbox forward-geocoding endpoint; the token is added by the Worker. */
export const MAPBOX_GEOCODE_URL = 'https://api.mapbox.com/search/geocode/v6/forward';
/**
 * Mapbox Static Images: the map pictures, proxied by the Worker. A style's id
 * and `/static` follow, then the overlays and the view.
 */
export const MAPBOX_STYLES_URL = 'https://api.mapbox.com/styles/v1/mapbox';
/**
 * The map style for each theme: the streets map on a light page, Mapbox's dark
 * map on a dark one, so the picture is not a bright panel in a dark page. Both
 * are Mapbox's own styles, under the same terms and the same attribution
 * (MAP_ATTRIBUTION), which the pages print beside the picture.
 */
export const MAP_STYLES = { light: 'streets-v12', dark: 'dark-v11' } as const;
export const MAP_IMAGE_WIDTH_PX = 640;
export const MAP_IMAGE_HEIGHT_PX = 360;
/** Street level with the block around the building. */
export const MAP_ZOOM = 15;
/** What Mapbox's terms require beside a static map. */
export const MAP_ATTRIBUTION = '© Mapbox © OpenStreetMap';
/** How long a save waits for the address to be placed before saving it unplaced. */
export const GEOCODE_TIMEOUT_MS = 4000;
/** How long after a lookup that found nothing a property read waits before trying again. */
export const PLACE_RETRY_SECONDS = 60 * 60;

/** How far back the dashboard's activity chart looks, in days. */
export const ACTIVITY_DAYS = 30;
/**
 * How far back the API counts changes: a day more than the chart shows,
 * since the chart's days are the browser's and the first of them can start
 * before the API's UTC cut-off.
 */
export const ACTIVITY_WINDOW_SECONDS = (ACTIVITY_DAYS + 1) * 24 * 60 * 60;
/** How many nodes each "Needs attention" list names before it says how many more there are. */
export const ATTENTION_ROW_LIMIT = 100;
/** A warranty ending within this many days (or already ended) is worth a word before a visit. */
export const ATTENTION_WARRANTY_DAYS = 90;
/** An expiring record (an SSL certificate, a domain, a license) within this many days is worth a word. */
export const ATTENTION_RECORD_DAYS = 90;
/**
 * A device at an audited property not seen on site for this many months is
 * worth a look on the next visit: a yearly walk is the norm for a service
 * contract, so a device that missed one is the thing to find.
 */
export const VERIFY_STALE_MONTHS = 12;
/**
 * The query parameter that brings archived clients and properties back into the
 * dashboard, its attention lists, and the Resources tables, and the value that
 * turns it on. Absent, they are left out.
 */
export const SHOW_ARCHIVED_PARAM = 'archived';
export const SHOW_ARCHIVED_VALUE = '1';
/**
 * How far back an audit stamp made with no signal may say it was made. A
 * technician walks a basement offline and the stamps land later carrying the
 * moment of the scan; one claiming to be older than this is refused rather than
 * written into the record as fact.
 */
export const AUDIT_STAMP_MAX_AGE_DAYS = 30;
/** How many device types the dashboard's wheel names before it gathers the rest. */
export const OVERVIEW_WHEEL_SLICES = 6;
/** How many clients the dashboard's "devices per client" chart ranks. */
export const OVERVIEW_TOP_CLIENTS = 8;
/** Map pictures an hour per account; each is a Mapbox request. */
export const MAP_IMAGES_PER_HOUR = 300;
/** A map picture of an address is good for a day in the browser. */
export const MAP_IMAGE_MAX_AGE_SECONDS = 24 * 60 * 60;
/** The map of every property (GET /api/map): wider than a property's, since it fits them all. */
export const MAP_OVERVIEW_WIDTH_PX = 1024;
export const MAP_OVERVIEW_HEIGHT_PX = 576;
/** Pixels between the outermost pins and the picture's edge when the view fits them all. */
export const MAP_OVERVIEW_PADDING_PX = 48;
/**
 * Pins the overview draws at most: a Mapbox Static Images URL is capped at
 * 8 KB and each pin costs about 30 characters. The page says when the map
 * shows fewer properties than are placed.
 */
export const MAP_OVERVIEW_MAX_PINS = 200;

// --- Runs from a pattern (POST /api/rooms/:id/drops/batch) ----------------

/** The counter in a label pattern: "{n}" becomes 1, 2, 3, … from `start`. */
export const DROP_BATCH_COUNTER = '{n}';
/** The port in a label pattern: "{port}" becomes the panel port each run lands on. */
export const DROP_BATCH_PORT = '{port}';
/** Runs one batch makes at most: two 48-port panels' worth. */
export const DROP_BATCH_MAX = 96;
/** Digits the counter is padded to at most ("001"). */
export const DROP_BATCH_PADDING_MAX = 3;

// --- Cable IDs, tester readings, and pathways -------

/** A cable ID: bounded so it fits a label and a schedule cell. */
export const CABLE_ID_MAX_LENGTH = 40;
/** The prefix a generated cable ID carries: "CBL-0001". */
export const CABLE_ID_PREFIX = 'CBL';
/** Digits a generated cable ID's number is padded to. */
export const CABLE_ID_PAD = 4;
/** The tester's make/model/serial kept on a reading. */
export const READING_TESTER_MAX_LENGTH = 120;
/** A reading's free-text note. */
export const READING_NOTES_MAX_LENGTH = 500;
/** A pathway's name. */
export const PATHWAY_NAME_MAX_LENGTH = 200;
/** A pathway's trade-size text ("1 in EMT"). */
export const PATHWAY_TRADE_SIZE_MAX_LENGTH = 60;
/** A pathway's free-text note. */
export const PATHWAY_NOTES_MAX_LENGTH = 500;
/** The most cables a pathway's capacity may be set to. */
export const PATHWAY_CAPACITY_MAX = 10_000;

// --- Node identifiers and the naming scheme ----------

/** A node's short path segment: bounded so it fits a label and a table cell. */
export const IDENTIFIER_MAX_LENGTH = 40;
/** A per-type ID prefix in the naming scheme ("SW", "PP"); short and uppercase. */
export const IDENTIFIER_PREFIX_MAX_LENGTH = 8;
/** What sits between a prefix and its number ("" → SW01, "-" → SW-01). */
export const IDENTIFIER_SEPARATOR_MAX_LENGTH = 4;
/** The separator a fresh scheme uses: none, so a generated ID reads "SW01". */
export const IDENTIFIER_SEPARATOR_DEFAULT = '';
/** Digits a generated identifier's number is padded to by default ("01"). */
export const IDENTIFIER_PAD_DEFAULT = 2;
/** The narrowest and widest the padding may be set to (1 → "1", 6 → "000001"). */
export const IDENTIFIER_PAD_MIN = 1;
export const IDENTIFIER_PAD_MAX = 6;

// --- Change history -------------------------------------------------------

/** Changes listed per page; the reply says when older ones exist. */
export const HISTORY_PAGE_SIZE = 50;
/** Audit entries listed per page (GET /api/audit). */
export const AUDIT_PAGE_SIZE = 50;
/**
 * The most audit entries one CSV download carries. The file is built in memory
 * (about 300 bytes a row), so a year of a small team's sign-ins fits many times
 * over; more than this matching the filters is refused with the count, and the
 * person narrows the dates.
 */
export const AUDIT_EXPORT_MAX_ROWS = 20_000;
/** A username kept on an audit row: what an anonymous request typed is cut here. */
export const AUDIT_USERNAME_MAX_LENGTH = 64;
/** A before/after value longer than this is cut with an ellipsis. */
export const HISTORY_VALUE_MAX_LENGTH = 120;

// --- Topology views -------------------------------------------------------

/** Rooms one saved view may name; more than this is the whole client anyway. */
export const TOPOLOGY_VIEW_MAX_ROOMS = 200;
/**
 * Nodes one saved view may pin to a place of their own. A map with more drawn
 * things than this is read by scoping it, not by arranging every node by hand.
 */
export const TOPOLOGY_VIEW_MAX_POSITIONS = 500;
/**
 * How far from the map's top-left corner a node may be dragged, in the
 * drawing units shared/topology.ts lays out in. Large enough for any map the
 * automatic layout produces, small enough that a stored position cannot blow
 * up the sheet a report prints.
 */
export const TOPOLOGY_POSITION_MAX = 20_000;

// --- Rack elevation ------------------------------------------------------

/** Heights a rack usually comes in, offered as choices (any other is typed). */
export const RACK_UNIT_CHOICES = [6, 9, 12, 15, 18, 22, 24, 27, 36, 42, 45, 48] as const;
export const RACK_MAX_UNITS = 100;
/** Standard rack/enclosure depths in inches, offered as a dropdown. */
export const RACK_DEPTH_CHOICES = ['12 in', '15 in', '18 in', '24 in', '30 in', '36 in'] as const;
/** How a rack is mounted; the map and report show it beside the size. */
export const RACK_MOUNT_TYPES = ['Wall', 'Floor-standing', 'Ceiling'] as const;
/**
 * A rack's form factor. Stored as the code; '' means not set, the way an unset
 * depth or mount is ''. RACK_KIND_LABELS reads each aloud.
 */
export const RACK_KINDS = ['wall_mount', 'open_frame', 'two_post', 'cabinet'] as const;
export const RACK_KIND_LABELS: Readonly<Record<(typeof RACK_KINDS)[number], string>> = {
  wall_mount: 'Wall-mount',
  open_frame: 'Open frame',
  two_post: 'Two-post',
  cabinet: 'Cabinet',
};
/**
 * Which end of a rack its units are counted from when they are drawn, entered,
 * and printed (migration 0099). Most racks are labeled from the bottom; some
 * (Device42 calls them descending racks) from the top. A position is stored the
 * same either way; only what is shown maps.
 */
export const RACK_NUMBERINGS = ['bottom', 'top'] as const;
export const RACK_NUMBERING_LABELS: Readonly<Record<(typeof RACK_NUMBERINGS)[number], string>> = {
  bottom: 'From the bottom (U1 at the bottom)',
  top: 'From the top (U1 at the top)',
};
/** A rack's role or purpose (MDF, IDF, AV…), free text; empty when not set. */
export const RACK_ROLE_MAX_LENGTH = 60;
/** A rack reservation's label (its purpose) and who it is for. */
export const RESERVATION_LABEL_MAX_LENGTH = 80;
export const RESERVATION_OWNER_MAX_LENGTH = 80;
/**
 * The step a mounted device's height moves in: half a rack unit, so half-height
 * gear (a 0.5U shelf, a 1.5U device) sits on a half-unit boundary. It is also
 * the smallest height a mounted device may have.
 */
export const RACK_UNIT_STEP = 0.5;
/** Heights a mounted device usually has; half steps for the small sizes. */
export const ITEM_UNIT_CHOICES = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] as const;
export const ITEM_MAX_UNITS = 50;
/** Past this many rows the U scale beside an elevation prints every other number. */
export const RACK_SCALE_DENSE_ROWS = 24;
/** Units between printed numbers on a tall rack's U scale. */
export const RACK_SCALE_TALL_STEP = 2;
/** Sizes a patch panel usually comes in, offered as one-tap picks. */
export const PATCH_PANEL_PORT_PRESETS = [8, 12, 16, 24, 48, 96] as const;

// --- Photos ---------------------------------------------------------------

export const BYTES_PER_KIBIBYTE = 1024;
export const BYTES_PER_MEBIBYTE = BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE;
export const BYTES_PER_GIBIBYTE = BYTES_PER_KIBIBYTE * BYTES_PER_MEBIBYTE;
/** Server-side ceiling for one uploaded image; the browser resizes well below it. */
export const PHOTO_MAX_BYTES = 10 * BYTES_PER_MEBIBYTE;
/** Thumbnails are small by construction; anything larger is not one. */
export const PHOTO_THUMB_MAX_BYTES = BYTES_PER_MEBIBYTE / 2;
/** Multipart framing and the caption, on top of the two image parts. */
export const PHOTO_UPLOAD_OVERHEAD_BYTES = BYTES_PER_MEBIBYTE / 16;
export const PHOTO_CAPTION_MAX_LENGTH = 200;
/** Longest edge of the stored image after the browser-side resize, in pixels. */
export const PHOTO_MAX_EDGE_PX = 2048;
/**
 * Most pixels an uploaded image's header may declare (photos, avatars,
 * preset pictures, drawn signatures). The browser resizes a photo to
 * PHOTO_MAX_EDGE_PX before it is sent, so an honest upload is far below this;
 * 40 MP is a phone camera's full frame, and a header declaring more is a
 * decompression bomb aimed at whatever draws it (the app, the portal, the
 * report, the PDF renderer).
 */
export const PIXELS_PER_MEGAPIXEL = 1_000_000;
export const IMAGE_MAX_PIXELS = 40 * PIXELS_PER_MEGAPIXEL;
/** Longest edge of the gallery thumbnail, in pixels. */
export const PHOTO_THUMB_EDGE_PX = 320;
export const PHOTO_JPEG_QUALITY = 0.85;
/** Formats the Worker accepts by their magic bytes; the browser always sends JPEG. */
export const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/**
 * A drawn signature: a small two-tone PNG from the signing pad, checked by the
 * same magic-byte inspection as a photo; anything larger is not a signature.
 */
export const SIGNATURE_MAX_BYTES = BYTES_PER_MEBIBYTE / 2;
/** Multipart framing and the signer's name and role, on top of the image part. */
export const SIGNATURE_UPLOAD_OVERHEAD_BYTES = BYTES_PER_MEBIBYTE / 16;

// --- Reports --------------------------------------------------------------

/** Thumbnails embedded per room, rack, or item; the rest stay in the app. */
export const REPORT_PHOTOS_PER_NODE = 6;
/**
 * The bytes of photos one report embeds, and of its other pictures (floor
 * plans, checklist photos, signatures), before they are written as text. A
 * Worker has 128 MB, and a handover pack holds the report as a page, a Word
 * file, and a PDF at once. At the usual size of a thumbnail it is a few
 * hundred photos; the report says how many more there are.
 */
export const REPORT_PHOTOS_MAX_BYTES = 6 * BYTES_PER_MEBIBYTE;
export const REPORT_PICTURES_MAX_BYTES = 5 * BYTES_PER_MEBIBYTE;
/** Pictures read from storage at a time: a Worker holds at most six connections open. */
export const REPORT_EMBED_AT_ONCE = 6;
/**
 * The quiet zone around a printed report QR code, in modules: the standard's
 * four, so a phone finds the code on a busy printed page.
 */
export const REPORT_QR_QUIET_MODULES = 4;

// --- Time -----------------------------------------------------------------

export const MILLISECONDS_PER_SECOND = 1000;
export const SECONDS_PER_HOUR = 60 * 60;
export const SECONDS_PER_DAY = 24 * 60 * 60;

// --- Data export ----------------------------------------------------------

/** Bumped when the shape of GET /api/export changes incompatibly. */
// 2: the six `notes` columns became the `notes` table (migration 0026).
// 3: the file holds every table of the map and every column of each: the
//    readings, pathways, port groups, address and rack reservations, switch
//    stacks, and report settings joined it, with columns it had missed (a
//    link's details, a device's face and port parent, an account's scope and
//    portal flag, an edit's replaced values). A version 2 file is silent
//    about all of them, which a reader must not take to mean there were none.
// 4: the file is one organization's (migrations 0106–0107): the naming scheme
//    and the report settings are `organization_naming` and
//    `organization_report_settings`, without the old 'account' id, and an
//    account's role, scope, and portal flag are its membership's.
export const EXPORT_FORMAT_VERSION = 4;

// --- Photo archive --------------------------------------------------------

/** Why a photo was archived: a sentence or two, never blank. */
export const PHOTO_ARCHIVE_REASON_MAX_LENGTH = 500;

// --- Photo tags and annotation --------------------------------------------

/**
 * How much of a photo's ISO taken-at instant is shown: "2026-09-03T14:12",
 * rendered as "2026-09-03 14:12". EXIF DateTimeOriginal is the camera's own
 * wall clock with no time zone, so the app keeps that reading verbatim (as
 * UTC) and shows it back unchanged rather than shifting it into a zone the
 * camera never claimed. Seconds are noise on a site record.
 */
export const TAKEN_AT_DISPLAY_LENGTH = 16;

/**
 * How much of a picked file the EXIF reader looks at for the date
 * (src/photos/exif.ts). A JPEG segment is at most 65535 bytes and APP1
 * comes before the image data, so the block is always near the front; a
 * quarter of a megabyte leaves room for a thumbnail or an XMP block ahead
 * of it without pulling a 12-megapixel file into memory twice.
 */
export const EXIF_SCAN_MAX_BYTES = 256 * 1024;

/** Tags one photo may carry; past a handful a label stops being a label. */
export const PHOTO_TAGS_MAX = 8;
/** One tag: a word or two, never a sentence. */
export const PHOTO_TAG_MAX_LENGTH = 30;
/**
 * Offered as one-tap picks beside the tag field. Any other short label can
 * be typed; these are the ones a site visit uses over and over.
 */
export const PHOTO_TAG_SUGGESTIONS = [
  'before',
  'after',
  'rack front',
  'rack rear',
  'wall plate',
  'label',
  'damage',
] as const;
/**
 * The archive reason written on the original when an annotated copy takes
 * its place. Annotation never overwrites the picture that was uploaded: the
 * marked-up copy is a new photo and the original goes to the archive, where
 * it can still be read and restored.
 */
export const PHOTO_ANNOTATED_REASON = 'Annotated copy replaces it';

// --- Notes log ------------------------------------------------------------

/** One note's body; the same ceiling the old free-text field had, so an imported note fits. */
export const NOTE_MAX_LENGTH = 5000;

// --- Share links ----------------------------------------------------------

// A share link is a signed-out way into the HTML report of ONE property
// (migration 0036, worker/routes/shares.ts). The secret lives only in the
// URL the manager copies once; the database keeps a SHA-256 of it, exactly
// as password resets do.

/** The longest a share link may live, and the ceiling the create route enforces. */
export const SHARE_LINK_MAX_DAYS = 30;
/** The shortest a share link may live: a link that expires today is still a day. */
export const SHARE_LINK_MIN_DAYS = 1;
/** One day in seconds, the unit a share link's life is asked for in. */
export const SHARE_DAY_SECONDS = 24 * 60 * 60;
/** Random bytes behind a share secret: 256 bits, base64url, like a reset token. */
export const SHARE_SECRET_BYTES = 32;
/** Characters of the secret kept in the clear, so a link can be named in lists and audit rows. */
export const SHARE_PREFIX_LENGTH = 8;
/** What a link is for, in the manager's words ("For the landlord"). */
export const SHARE_LABEL_MAX_LENGTH = 120;
/** Lifetimes offered as one-tap picks in the new-link form; any day up to the maximum is typeable. */
export const SHARE_LINK_DAY_PRESETS = [1, 7, 14, 30] as const;
/**
 * A secret is 43 base64url characters; anything longer than this is not one
 * and is refused before the database is touched.
 */
export const SHARE_SECRET_MAX_LENGTH = 64;
/** Where a share link is opened. Deliberately not under /api: it is anonymous. */
export const SHARE_PATH_PREFIX = '/share';
/** How the anonymous share limits are counted: one hour per source address. */
export const SHARE_RATE_LIMIT_WINDOW_SECONDS = 60 * 60;
/** Shared reports one address may open in the window; a client reading a report, not a scraper. */
export const SHARE_VIEWS_PER_HOUR = 60;
/** Unknown, expired, or revoked secrets one address may present in the window. */
export const SHARE_MAX_FAILURES_PER_IP = 20;
/** What an anonymous share view is called in the audit log, where there is no account. */
export const SHARE_AUDIT_ACTOR = 'a visitor';

// --- Credential exchange (migration 0102) ----------------------

// A one-time secret link hands one stored login — a client vault entry or a
// device's admin login — to someone with no account, once. It reuses the
// share link's token (SHARE_SECRET_BYTES, SHARE_PREFIX_LENGTH,
// SHARE_SECRET_MAX_LENGTH: 256 bits, kept only as SHA-256) and its anonymous
// rate limits, but it opens a page of its own that shows the login once,
// after a press, and then never again (worker/routes/secret-links.ts).

/** The longest a one-time link may wait to be opened; after that it is gone unread. */
export const SECRET_LINK_MAX_DAYS = 7;
/** The shortest: a link that must be opened today is still a day. */
export const SECRET_LINK_MIN_DAYS = 1;
/** Lifetimes offered as one-tap picks in the send-once form. */
export const SECRET_LINK_DAY_PRESETS = [1, 3, 7] as const;
/** The life a new one-time link is offered with. */
export const SECRET_LINK_DEFAULT_DAYS = 1;
/** Where a one-time link opens: beside the share links, so it is anonymous in the same way. */
export const SECRET_LINK_PATH_PREFIX = `${SHARE_PATH_PREFIX}/once`;
/**
 * Stable, public-safe asset tag URL prefix for printed QR stickers and NFC
 * tags: redirects signed-in users straight to the live record and shows a
 * branded, script-free, non-enumerating landing page when scanned signed out.
 * Lives under `/share/*` so `run_worker_first` serves it directly.
 */
export const TAG_PATH_PREFIX = `${SHARE_PATH_PREFIX}/tag`;
/** A manager's note to the client on a credential request ("The login you use at comcast.com"). */
export const CREDENTIAL_REQUEST_MESSAGE_MAX_LENGTH = 1000;

// --- The app's own documents (scripts/vite-markdown.ts) -------

/** How many released versions of the changelog the About page shows, newest first. */
export const CHANGELOG_RELEASES_SHOWN = 3;

// --- Reading a label (src/scan/ocr.ts, scripts/vite-ocr-assets.ts)

/** The Tesseract.js release the OCR files are copied from; package.json pins the same. */
export const TESSERACT_VERSION = '7.0.0';
/**
 * Where the self-hosted OCR files are served, on this origin: a directory
 * named for the release, so every file in it is immutable.
 */
export const OCR_ASSET_BASE = `/ocr/tesseract-${TESSERACT_VERSION}/`;
/** The shortest word read off a label that is tried as a value; shorter ones are noise. */
export const LABEL_TOKEN_MIN_LENGTH = 3;
/**
 * A serial matches within one edit only when it is at least this long and
 * the OCR said it was this sure (0–100): a short value one character off is
 * another device, not a misread.
 */
export const LABEL_MATCH_NEAR_MIN_LENGTH = 8;
export const LABEL_MATCH_NEAR_MIN_CONFIDENCE = 80;
/**
 * The most records of each kind the Worker weighs for one label: what the
 * reading's values name across the estate, and every device of the property
 * it was read in (where a serial one character off is still looked for).
 */
export const LABEL_CANDIDATE_LIMIT = 2000;
/** The longest text a label reading may send; a sticker says a few lines, not a page. */
export const LABEL_TEXT_MAX_LENGTH = 1000;

// --- NFC tags (src/scan/nfc.ts) --------------------------------

/**
 * The longest serial number (UID) a tag may report, as hex pairs joined by
 * colons: ten bytes is the longest NFC UID, so 29 characters; a little room
 * is left for readers that report a longer identifier.
 */
export const NFC_SERIAL_MAX_LENGTH = 64;

// --- Label stock (shared/labels.ts) ----------------------------

/** Millimeters in an inch: the US sheets' datasheets are in inches, the page CSS is in mm. */
export const MM_PER_INCH = 25.4;
/** Typographic points in an inch. */
export const POINTS_PER_INCH = 72;
/** CSS pixels in an inch (the CSS reference pixel), for drawing a sheet's mm on screen. */
export const CSS_PX_PER_INCH = 96;
/** A label's name line and each line under it, in points; the print CSS reads the same. */
export const LABEL_NAME_POINTS = 9;
export const LABEL_LINE_POINTS = 6.5;
/** Line height as a multiple of the type size. */
export const LABEL_LINE_HEIGHT = 1.15;
/** Space kept clear inside a label's edge on every side, in mm, so nothing prints on a die cut. */
export const LABEL_PADDING_MM = 1.5;

// --- Device import (src/import, worker/routes/import.ts) -------------------

/** Rows one import may carry; a bigger export is split by hand. */
export const IMPORT_MAX_ROWS = 500;
/** Rows the mapping step shows before offering the rest. */
export const IMPORT_PREVIEW_ROWS = 10;

// --- The import review queue and the migrations ------------
//
// A migration (a password manager's export, an IT Glue or Hudu export) is read
// in the browser and sent a chunk at a time into one batch, so a file of any
// size goes in within the Worker's limits: each row of a chunk is a few
// statements (a lookup, the write, its history row, its queue row), and D1
// caps the queries one invocation may make at 1,000.

/** Rows of a migration sent in one request. */
export const IMPORT_CHUNK_ROWS = 40;
/** Rows one batch may hold, chunks summed; a bigger export is imported in parts. */
export const IMPORT_BATCH_MAX_ROWS = 20_000;
/** Rows one decision request settles; "Accept all" asks again until none are left. */
export const IMPORT_DECIDE_MAX = 60;
/** Rows of a batch the review lists a page at a time. */
export const IMPORT_REVIEW_PAGE_SIZE = 100;
/** Batches the imports page lists, newest first. */
export const IMPORT_BATCH_LIST_MAX = 100;
/** An importer's id (`itglue-export`), as migration 0120 bounds it. */
export const IMPORT_SOURCE_MAX_LENGTH = 40;
/** The file a batch was read from, as migration 0120 bounds it. */
export const IMPORT_FILE_NAME_MAX_LENGTH = 255;
/**
 * The most columns of a file an import names beside its rows, and the longest
 * name it keeps of each (shared/import-origin.ts reads them for the file's
 * own origin): a wide export has a few hundred, a name a few words.
 */
export const IMPORT_COLUMNS_MAX = 500;
export const IMPORT_COLUMN_NAME_MAX_LENGTH = 200;
/** The key an export names a row by (`org:512`), as migration 0120 bounds it. */
export const IMPORT_REF_MAX_LENGTH = 200;
/** What a queue row is called, as migration 0120 bounds it. */
export const IMPORT_LABEL_MAX_LENGTH = 300;
/** Where a queue row lands or why it was skipped, as migration 0120 bounds it. */
export const IMPORT_DETAIL_MAX_LENGTH = 1000;
/** Maximum characters accepted when pasting a switch CLI table. */
export const SWITCH_TABLE_MAX_CHARS = 200_000;
/**
 * The room a migration files a property's devices and racks in when the
 * export says which site they are at but not which room: one per property and
 * batch, made with the batch, for the person to sort from.
 */
export const IMPORT_SORTING_ROOM_NAME = 'Imported — to sort';
/**
 * The property a migration makes for a client whose devices the export
 * places nowhere (an IT Glue configuration with no location, a Hudu asset).
 */
export const IMPORT_UNPLACED_PROPERTY_NAME = 'Imported devices';

// The ZIP reader (shared/zip-read.ts) opens archives from outside: an IT Glue
// export, a 1Password 1PUX, a Hudu export. Each limit refuses a hostile or
// broken archive with the figures before it costs the browser its memory.

/** Entries one archive may list. */
export const ZIP_MAX_ENTRIES = 50_000;
/** What one entry may inflate to: a CSV, a document, or one attachment. */
export const ZIP_ENTRY_MAX_BYTES = 256 * BYTES_PER_MEBIBYTE;
/** What every entry read from one archive may inflate to, summed. */
export const ZIP_TOTAL_MAX_BYTES = 4 * BYTES_PER_GIBIBYTE;
/**
 * How many times its stored size an entry may inflate to. Real text runs to
 * about 10:1 and a CSV of repeated cells to perhaps 50:1; a zip bomb's
 * layers run past 1,000:1.
 */
export const ZIP_MAX_RATIO = 200;
/** A name inside an archive, in characters. */
export const ZIP_NAME_MAX_LENGTH = 1024;
/** How much of a picked file one read of an entry's stream takes: enough to inflate briskly, little to hold. */
export const ZIP_STREAM_CHUNK_BYTES = 4 * BYTES_PER_MEBIBYTE;
// What a device cost. It is stored in whole cents so a sum of costs cannot
// drift the way a float would, and turned back into units of the account's own
// currency only where it is typed and shown.
export const CENTS_PER_UNIT = 100;
export const CURRENCY_DECIMALS = 2;

/** Hex digits in a MAC address (six octets). */
export const MAC_HEX_DIGITS = 12;
/**
 * The fewest hex digits a search query must carry before it is also compared
 * with MACs by digits alone: three octets, as much as a sticker's tail or a
 * vendor prefix gives. Fewer would match ordinary words ("cafe", "2024") inside
 * every MAC on the estate.
 */
export const MAC_QUERY_MIN_DIGITS = 6;
/**
 * MACs a device may carry beyond its main one: a server's NICs and management
 * port, a firewall's interfaces. A device with more than this is a switch,
 * whose ports are recorded as ports rather than as addresses.
 */
export const EXTRA_MACS_MAX_ENTRIES = 16;
/** The words naming which port an extra MAC belongs to ("NIC 2", "iDRAC"). */
export const EXTRA_MAC_LABEL_MAX_LENGTH = 60;
/** Hex digits in an OUI, the maker's own prefix: the first three octets. */
export const OUI_HEX_DIGITS = 6;
/** Octets in an IPv4 address and the highest value one can hold. */
export const IPV4_OCTETS = 4;
export const IPV4_OCTET_MAX = 255;
/** Groups in an IPv6 address written in full, and the hex digits one may hold. */
export const IPV6_GROUPS = 8;
export const IPV6_GROUP_MAX_DIGITS = 4;
/** The longest prefix a CIDR may declare, per family ("10.0.10.0/24", "2001:db8::/64"). */
export const IPV4_PREFIX_MAX = 32;
export const IPV6_PREFIX_MAX = 128;

// --- Checklists -----------------------------------------------------------

/** A checklist's name ("Commissioning", "Handover 2026"). */
export const CHECKLIST_NAME_MAX_LENGTH = 120;
/** One step of a checklist: a sentence, not a procedure. */
export const CHECKLIST_ITEM_MAX_LENGTH = 500;
/** What was found or done at a step, written beside the check. */
export const CHECKLIST_ITEM_NOTE_MAX_LENGTH = 1000;
/** Steps one account template may carry: a procedure, not a manual. */
export const CHECKLIST_TEMPLATE_STEPS_MAX = 100;
/** The unit beside a number answer ("min", "dBm", "V"). */
export const CHECKLIST_ANSWER_UNIT_MAX_LENGTH = 20;
/** The hint under a step's answer ("as the UPS display shows it"). */
export const CHECKLIST_ANSWER_HINT_MAX_LENGTH = 200;
/** A typed answer to a text step; a number answer is far shorter by its own pattern. */
export const CHECKLIST_ANSWER_MAX_LENGTH = 500;
/** A number answer's characters, the sign and the decimal point included. */
export const CHECKLIST_NUMBER_ANSWER_MAX_LENGTH = 20;

// --- Customer sign-off (migration 0095) ------------------------

/** Who signed, as they wrote it, and in what capacity ("Site manager"). */
export const SIGNOFF_NAME_MAX_LENGTH = 120;
export const SIGNOFF_ROLE_MAX_LENGTH = 120;
/** Why a manager re-opened a signed checklist or work order. */
export const SIGNOFF_REOPEN_REASON_MAX_LENGTH = 500;

// --- Documentation completeness ------------------------------

/** How many of a check's missing nodes the property page and the report name. */
export const COMPLETENESS_MISSING_SHOWN = 5;
/** At or above this share a property reads as mostly documented rather than as having gaps. */
export const COMPLETENESS_MOSTLY_PERCENT = 75;

// --- Work orders (migration 0062) ------------------------------

/** A work order's title ("Fit the second-floor switches"). */
export const WORK_ORDER_TITLE_MAX_LENGTH = 120;
/** Who is doing the work, as typed: a technician, a crew, a contractor. */
export const WORK_ORDER_ASSIGNEE_MAX_LENGTH = 120;
/** What the order says about itself beyond its lines. */
export const WORK_ORDER_NOTES_MAX_LENGTH = 2000;
/** The note beside one line ("use the spare in the van"). */
export const WORK_ORDER_LINE_NOTE_MAX_LENGTH = 500;
/** Maximum length of the explanation recorded when closing a work order with unverified records. */
export const WORK_ORDER_CLOSE_REASON_MAX_LENGTH = 500;

// --- PSA ticket references (migration 0133) ----------------------

/** External ticket code on a work order or note (e.g. "HALO-4821"); matches the SQL CHECK. */
export const TICKET_REF_MAX_LENGTH = 80;
/** Optional http(s) URL pointing at an external PSA ticket; matches the SQL CHECK. */
export const TICKET_URL_MAX_LENGTH = 500;

// --- Dante audio routing tables (migration 0135) ----------------

/** Max length of a Dante transmitter or receiver device/channel name; matches SQL CHECK. */
export const DANTE_NAME_MAX_LENGTH = 120;
/** Max length of sample rate or encoding label; matches SQL CHECK. */
export const DANTE_META_MAX_LENGTH = 40;
/** Max length of a multicast flow label; matches SQL CHECK. */
export const DANTE_FLOW_MAX_LENGTH = 80;
/** Max length of a Dante route note; matches SQL CHECK. */
export const DANTE_NOTES_MAX_LENGTH = 500;
/** Maximum channel subscriptions accepted in a single preset XML/CSV import. */
export const DANTE_IMPORT_MAX_ROWS = 1000;
/** Standard Audinate Dante sample-rate choices; '' means not recorded. */
export const DANTE_SAMPLE_RATES = [
  '',
  '44.1 kHz',
  '48 kHz',
  '88.2 kHz',
  '96 kHz',
  '176.4 kHz',
  '192 kHz',
] as const;
/** Standard Audinate Dante PCM encoding choices; '' means not recorded. */
export const DANTE_ENCODINGS = ['', 'PCM 16', 'PCM 24', 'PCM 32'] as const;

// --- Report branding and sections (migration 0064) ---------------

/** The company name on every report ("Acme Networks"); matches the SQL CHECK. */
export const REPORT_COMPANY_MAX_LENGTH = 120;
/** The line under the report's title ("Prepared for …"). */
export const REPORT_COVER_MAX_LENGTH = 500;
/** The line at the foot of every report page. */
export const REPORT_FOOTER_MAX_LENGTH = 300;
/** A logo the browser has already resized: half a mebibyte is ample for a header mark. */
export const REPORT_LOGO_MAX_BYTES = 512 * 1024;

/**
 * A preset's product picture. Drawn at icon size on the map, the rack face, and
 * the lists, and the map carries every drawn model's picture at once, so the
 * same half-mebibyte ceiling the logo has is generous here.
 */
export const PRESET_PICTURE_MAX_BYTES = 512 * 1024;

// --- Service requests (migration 0063) -------------------------

/** What a client asks for, in a line ("Wi-Fi drops in the lobby"). */
export const SERVICE_REQUEST_TITLE_MAX_LENGTH = 120;
/** What is wrong, where, since when. */
export const SERVICE_REQUEST_BODY_MAX_LENGTH = 2000;
/** The team's answer under the request. */
export const SERVICE_REQUEST_RESPONSE_MAX_LENGTH = 2000;

// --- Device model presets (migration 0034) --------------------------------

/** A preset's name, as the item form's picker lists it ("UniFi USW-24-PoE"). */
export const PRESET_NAME_MAX_LENGTH = 120;
/**
 * Presets one import request may bring in. Each costs the Worker several D1
 * queries — the name check, the insert and its read-back, the audit row, the
 * webhook fan-out — and D1 caps the queries one Worker invocation may make, so
 * a request's work is bounded here rather than by the library's size. A library
 * file is not: the export writes every preset, and the import sends a larger
 * one a part of this size at a time (shared/preset-library.ts's
 * presetLibraryParts), so any library the app holds goes back in.
 */
export const PRESET_IMPORT_MAX = 200;

// --- Custom asset types (migration 0052) ----------------------

/** A custom type's name, shown in the type picker beside the built-in ones. */
export const CUSTOM_TYPE_NAME_MAX_LENGTH = 40;
/** A custom field's stable key ("assetTag"): letters, digits, and underscores. */
export const CUSTOM_FIELD_KEY_MAX_LENGTH = 40;
/** A custom field's or type's human label ("Asset tag"). */
export const CUSTOM_FIELD_LABEL_MAX_LENGTH = 60;
/** Fields one custom type may define; enough for a real record, not a database. */
export const CUSTOM_TYPE_MAX_FIELDS = 40;
/** Options a custom choice field may list. */
export const CUSTOM_FIELD_MAX_OPTIONS = 40;
/** One custom choice option's text. */
export const CUSTOM_FIELD_OPTION_MAX_LENGTH = 60;
/** The typed kinds a custom field may be, matching the form builder. */
export const CUSTOM_FIELD_KINDS = ['text', 'number', 'choice', 'boolean', 'url', 'date'] as const;
/** A stored custom value's text ceiling (a URL, a date, a free string). */
export const CUSTOM_VALUE_MAX_LENGTH = 1000;
/** The keys `details` reserves for the selected custom type and its validated values. */
export const CUSTOM_TYPE_DETAIL_KEY = 'customType';
export const CUSTOM_VALUES_DETAIL_KEY = 'custom';

// --- Contacts and site access ---------------------------------------------

/** A contact's name: a person or a desk ("Front desk"), not a paragraph. */
export const CONTACT_NAME_MAX_LENGTH = 120;
/** What the contact is to the site ("Office manager", "Landlord"). */
export const CONTACT_ROLE_MAX_LENGTH = 100;
/** An alarm, gate, or lockbox code as typed. */
export const ACCESS_CODE_MAX_LENGTH = 100;
/** The free note beside the codes: which panel, which keypad, where the key is. */
export const ACCESS_NOTES_MAX_LENGTH = 2000;

// --- Attachments (files on a node) ----------------------------------------

/** Ceiling for one uploaded file; with the multipart framing it must fit under FORM_BODY_MAX_BYTES. */
export const ATTACHMENT_MAX_BYTES = 10 * BYTES_PER_MEBIBYTE;
/** Multipart framing, the kind, and the title, on top of the file part. */
export const ATTACHMENT_UPLOAD_OVERHEAD_BYTES = BYTES_PER_MEBIBYTE / 16;
/** An optional title shown instead of the file name. */
export const ATTACHMENT_TITLE_MAX_LENGTH = 120;
/** The name the file was uploaded with, as most file systems bound it. */
export const ATTACHMENT_FILENAME_MAX_LENGTH = 255;

// --- A property's photos and files as one zip ----------------

/**
 * The most file bytes one zip carries. The archive is streamed from R2, so
 * the bound is not the Worker's 128 MB but the ZIP32 format (4 GiB, headers
 * included, with no ZIP64) and the CPU time to checksum every byte as it
 * passes: the streamed CRC ran at about 450 MiB/s in V8 (the engine workerd
 * runs) on a desktop CPU, some 5 s for 2 GiB against the paid plan's 30 s
 * default. A property past it is refused with the figures, never cut short.
 */
export const FILES_ZIP_MAX_BYTES = 2 * BYTES_PER_GIBIBYTE;
/**
 * The most files one zip carries: each is one read from R2, a subrequest,
 * and the paid plan allows 10,000 per request with the database's own
 * queries beside them.
 */
export const FILES_ZIP_MAX_FILES = 5000;
/** A folder or file name in the zip is cut to this many characters, its extension kept. */
export const FILES_ZIP_NAME_MAX_LENGTH = 100;
/**
 * What the Worker stores a file as. PDF and images are told by their magic
 * bytes; the text types by an accepted extension and valid UTF-8; the
 * tester and config exports by extension alone, served as bytes.
 */
export const ATTACHMENT_CONTENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/json',
  'application/octet-stream',
  // Video and audio memos, each told by its own magic bytes in
  // worker/photos/sniff.ts. The two lists below are the same values, kept apart
  // so a kind can be checked against the family its bytes turned out to be;
  // this list is what the column may hold.
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'audio/mpeg',
  'audio/mp4',
  'audio/wav',
] as const;
/** Extensions of the types told by their signature, as the file picker offers them. */
export const ATTACHMENT_SIGNATURE_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'] as const;
/** Extensions accepted without a magic-byte signature (lower-case, no dot). */
export const ATTACHMENT_TEXT_EXTENSIONS = ['txt', 'log', 'csv', 'json'] as const;
/** Tester and config exports (LinkWare `.flw`, device `.cfg`/`.conf`): stored and served as bytes. */
export const ATTACHMENT_BINARY_EXTENSIONS = ['flw', 'cfg', 'conf'] as const;
/** The PDF signature; a `.pdf` without it is refused. */
export const PDF_SIGNATURE = '%PDF';
/** Content types that start this way are pictures a browser can draw in an `<img>`. */
export const IMAGE_CONTENT_TYPE_PREFIX = 'image/';

// --- Floor plans (a plan image with device pins) --------------------------

/** How far one arrow-key press moves the focused pin, as a fraction of the image. */
export const PIN_NUDGE = 0.01;
/** The report prints a plan of at most this many mebibytes. */
const REPORT_PLAN_MEBIBYTES = 1;
/**
 * A plan image the report embeds as a data URI. Attachments keep no
 * thumbnail of their own, so a plan larger than this is named in the report
 * instead of printed; the document (and the PDF renderer's memory) stays
 * bounded whatever was uploaded.
 */
export const REPORT_PLAN_MAX_BYTES = REPORT_PLAN_MEBIBYTES * BYTES_PER_MEBIBYTE;

// --- Floor-plan drawing surface (floors and shapes, migration 0044) --------

// A floor is drawn in its own coordinate space: a viewBox of PLAN_UNITS_WIDE by
// PLAN_UNITS_HIGH abstract units. Every shape stores its points in that space,
// never in pixels, so the same floor reads on a phone column, a desktop panel,
// and a printed page — the way a plan pin is a fraction of its image. Lengths
// are those units multiplied by the floor's scale, once one is set by measuring
// a known distance.

/** The width of a floor's drawing space in abstract plan units. */
export const PLAN_UNITS_WIDE = 1600;
/** The height of a floor's drawing space in abstract plan units (a 4:3 sheet). */
export const PLAN_UNITS_HIGH = 1200;
/** How much of an underlay's file is read for its size; every format states it near the start. */
export const PLAN_SHEET_HEADER_BYTES = 512 * BYTES_PER_KIBIBYTE;
/** A new line or wall vertex within this many units of an existing endpoint snaps to it. */
export const PLAN_SNAP_UNITS = 24;
/** A drawn segment within this many degrees of a right angle snaps square. */
export const PLAN_SNAP_ANGLE_DEGREES = 8;
/** One arrow-key step of the crosshair, a shape, or a corner, in plan units. */
export const PLAN_NUDGE_UNITS = 8;
/** One press of a **Move corner** button, in plan units: a hundredth of the plan's width. */
export const PLAN_CORNER_STEP_UNITS = 16;
/** The scale bar aims for about this fraction of the canvas width, rounded to a tidy length. */
export const PLAN_SCALE_BAR_TARGET = 0.25;
/** A floor name is a short label; bound it the way a room's is. */
export const FLOOR_NAME_MAX_LENGTH = 60;
/** A shape's text note (a markup label) is bounded so a stray paste cannot fill the row. */
export const PLAN_SHAPE_LABEL_MAX_LENGTH = 120;
/** A single shape may hold at most this many points, so one polyline cannot be unbounded. */
export const PLAN_SHAPE_MAX_POINTS = 200;

// --- Offline editing and sync (migration 0040) -----------------------------

// A technician works in plant rooms, basements, and lifts with no signal. The
// app keeps a copy of the properties it was told to keep, answers reads from
// it when the network is gone, and queues writes until it is back. Three
// pieces of the protocol live on both sides of the wire, so they are named
// here rather than twice.

/**
 * The header a write carries so replaying it is safe: a UUID the client
 * generates once per operation. The Worker atomically claims the write and
 * replays a matching completed reply within the retention window. An
 * uncertain outcome refuses another execution while its claim remains.
 */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
/**
 * The header a write carries to say which version of the row it was made
 * against: the `updatedAt` the client last saw, quoted as an ETag. A single
 * node's GET returns the same value in `ETag`.
 */
export const IF_MATCH_HEADER = 'If-Match';
/** Completed-reply retention; uncertain claims never expire automatically. */
export const IDEMPOTENCY_TTL_HOURS = 48;
export const IDEMPOTENCY_TTL_SECONDS = IDEMPOTENCY_TTL_HOURS * 60 * 60;
/**
 * The largest reply kept for replay. Every write's reply is one node or a
 * short list. A larger reply is answered normally but leaves an uncertain
 * claim: a retry cannot run the route again and duplicate the write.
 */
export const IDEMPOTENCY_RESPONSE_MAX_BYTES = 64 * BYTES_PER_KIBIBYTE;
/** Rows one manifest answers with before it says `truncated`. */
export const SYNC_MANIFEST_LIMIT = 2000;
/** Photos and files one offline bundle names, newest first, before it says `truncated`. */
export const OFFLINE_BUNDLE_MEDIA_LIMIT = 500;

// --- Knowledge base: articles and runbooks (migration 0042) ----------------

// An article is a documentation page for a client or one of its properties: a
// site summary, a reboot order, an ISP-outage runbook. The body is stored as
// portable Markdown text (never HTML), so the stored value is inert and is
// escaped on render exactly as the report builder escapes everything; the
// renderer only ever emits the fixed set of tags its tokens name (see
// shared/article-body.ts).

/** An article's title ("Reboot order", "ISP outage steps"). */
export const ARTICLE_TITLE_MAX_LENGTH = 200;
/** An article's Markdown body; a long runbook fits, and it stays well under JSON_BODY_MAX_BYTES. */
export const ARTICLE_BODY_MAX_LENGTH = 50_000;
/** The key of the template an article was started from ('' for a blank one). */
export const ARTICLE_TEMPLATE_MAX_LENGTH = 40;
/** Articles listed for one node before the list says how many more there are. */
export const ARTICLE_LIST_LIMIT = 200;
/** How much of a body a search hit or a list preview shows. */
export const ARTICLE_EXCERPT_MAX_LENGTH = 160;

// Review dates, folders, and drafts (migration 0103). A folder is one level,
// named on the article itself; a review is a dated row with who made it; a
// draft is read by its author and the managers only.

/** A folder's name ("Runbooks", "Network"); one level, so a short name. */
export const ARTICLE_FOLDER_MAX_LENGTH = 80;
/** What a reviewer wrote beside "Mark reviewed" ("Checked the reboot order on site"). */
export const ARTICLE_REVIEW_NOTE_MAX_LENGTH = 500;
/** An article whose review falls due within this many days is marked "Review due soon". */
export const ARTICLE_REVIEW_SOON_DAYS = 30;
/** "Mark reviewed" offers the next review this many days on, which the reviewer can change. */
export const ARTICLE_REVIEW_INTERVAL_DAYS = 180;

// --- Expiring records: SSL certificates, domains, licenses (migration 0042) -

/** An expiring record's name ("acme.example.com", "Windows Server 2022"). */
export const RECORD_NAME_MAX_LENGTH = 200;
/** The record's own identifier (a serial, a certificate fingerprint, an order number). */
export const RECORD_IDENTIFIER_MAX_LENGTH = 200;
/** The renewal note beside the record: who renews it, where, and how. */
export const RECORD_NOTES_MAX_LENGTH = 2000;
/** Records listed for one client before the list says how many more there are. */
export const RECORD_LIST_LIMIT = 200;

// --- Config snapshots and diff (migration 0042, shared/diff.ts) ------------

/**
 * The largest config attachment the diff view reads into the browser. A
 * device configuration is text; anything past this is not one, and reading it
 * to diff it line by line would be a memory cost the phone should not pay.
 */
export const CONFIG_DIFF_MAX_BYTES = 2 * BYTES_PER_MEBIBYTE;
/** Lines one side of a config diff reads before it stops, so the browser stays responsive. */
export const CONFIG_DIFF_MAX_LINES = 20_000;
/**
 * The largest LCS table the diff builds (rows × columns of the changed middle,
 * after the common prefix and suffix are trimmed). Beyond it the middle is
 * diffed coarsely rather than allocating a table that would exhaust memory.
 */
export const CONFIG_DIFF_MAX_CELLS = 4_000_000;

// --- Resources: the estate-wide tables (shared/schemas/resources.ts) --------

// One flat, filterable table per record type across every client. The Worker
// fetches the rows a scope allows, filters and sorts them, and answers one
// page at a time; a CSV export walks the whole matching set at once.

/** Rows a resource page returns by default. */
export const RESOURCE_PAGE_SIZE = 50;
/** The largest page a request may ask for, so one call cannot pull the estate. */
export const RESOURCE_PAGE_SIZE_MAX = 200;
/** Rows a CSV export of "all matching" writes at most, whatever the estate holds. */
export const RESOURCE_EXPORT_MAX = 5000;
/**
 * Rows one bulk edit acts on at most. Each row is its own request — the same
 * one its own form makes, so it is ruled on, audited, and queued offline alike
 * — so the ceiling keeps one press to a few minutes' work rather than the whole
 * estate.
 */
export const BULK_EDIT_MAX_ROWS = 500;

// --- Cross-node records: tags, relationships, responsibility (migration 0053)

/** A tag's label ("critical", "guest network", "to replace"). */
export const TAG_NAME_MAX_LENGTH = 60;
/** The note beside a typed relationship ("fails over to", "documented in run book"). */
export const RELATIONSHIP_NOTE_MAX_LENGTH = 500;
/** Relationship candidates returned before the caller must narrow its search. */
export const CROSS_NODE_LIST_LIMIT = 200;

// --- Networks: VLANs, WLANs, IP space, circuits (migrations 0057–0059) ------

// The network records a client's map needs beside its devices. A VLAN is
// defined once for the client and may be narrowed to one property; a WLAN is
// the wireless side of one; an IP reservation is an address someone set aside
// inside a VLAN's subnet; a circuit is the ISP service a WAN link lands on.
// Documentation, never management: nothing here is pushed to a device and
// nothing is scanned.

/** The paragraph beside a VLAN's one-line purpose. */
export const VLAN_NOTES_MAX_LENGTH = 2000;
/** VLANs listed for one client before the list says how many more there are. */
export const VLAN_LIST_LIMIT = 500;

/** An SSID is at most 32 octets on the air; the record keeps the same ceiling. */
export const WLAN_SSID_MAX_LENGTH = 32;
/** Which bands a WLAN is broadcast on; '' while nobody has recorded one. */
export const WLAN_BANDS = ['2.4 GHz', '5 GHz', '6 GHz', '2.4 + 5 GHz', 'All bands'] as const;
/** How a WLAN is secured, as a controller names it. */
export const WLAN_SECURITY_MODES = [
  'Open',
  'WPA2 Personal',
  'WPA2 Enterprise',
  'WPA3 Personal',
  'WPA3 Enterprise',
  'WPA2/WPA3',
  'WEP',
] as const;
/** The note beside a WLAN (what joins it, which controller owns it). */
export const WLAN_NOTES_MAX_LENGTH = 2000;
/** WLANs one client may hold; a site with more than this is not a Wi-Fi record. */
export const WLAN_LIST_LIMIT = 200;
/** WLANs one access point may broadcast at once. */
export const WLAN_BROADCAST_MAX = 32;

/** An address cell: an IPv6 address with a zone is the longest thing written here. */
export const IP_ADDRESS_MAX_LENGTH = 60;
/** What a reservation is for ("printer, static by the vendor", "gateway"). */
export const IP_RESERVATION_PURPOSE_MAX_LENGTH = 200;
/** The note beside a reservation. */
export const IP_RESERVATION_NOTES_MAX_LENGTH = 2000;
/** Reservations one subnet may hold. */
export const IP_RESERVATION_LIST_LIMIT = 500;
/**
 * Addresses one subnet's list names before it says how many more are in use.
 * A /16 is counted, never listed: the page reads the addresses that are
 * actually recorded, not every address the block could hold.
 */
export const IP_ADDRESS_LIST_LIMIT = 500;
/** Segments the free-space bar is drawn in, so a /24 and a /64 both read at a glance. */
export const IP_FREE_BAR_SEGMENTS = 40;

/** An ISP's name on a circuit record. */
export const CIRCUIT_PROVIDER_MAX_LENGTH = 120;
/** The provider's own reference for the circuit ("ACME-12345-678"). */
export const CIRCUIT_REFERENCE_MAX_LENGTH = 120;
/** Where the circuit lands at each end ("MDF, 2nd floor", "Provider POP, Elm St"). */
export const CIRCUIT_END_MAX_LENGTH = 200;
/** The note beside a circuit. */
export const CIRCUIT_NOTES_MAX_LENGTH = 2000;
/** How the circuit hands off to the customer's own equipment. */
export const CIRCUIT_HANDOFFS = [
  'RJ45 copper',
  'Single-mode fiber',
  'Multi-mode fiber',
  'Coax',
  'DSL',
  'Fixed wireless',
  'Other',
] as const;
/**
 * The largest bandwidth a circuit records, in Mbps: 400 Gbps, far past any
 * service a low-voltage integrator installs, so a typo is caught and a real
 * figure never is.
 */
export const CIRCUIT_BANDWIDTH_MAX_MBPS = 400_000;
/** Circuits one client may hold. */
export const CIRCUIT_LIST_LIMIT = 200;
/** Megabits in a gigabit, so a bandwidth reads as "1 Gbps" rather than "1000 Mbps". */
export const MBPS_PER_GBPS = 1000;

// --- Where a photo was taken (migration 0060) ---------------------

// The browser is asked for a position once per session, at the moment photos
// are picked or the camera is used on a plan pin. It is never waited on: the
// ask has a hard timeout, and a refusal, a missing API, or a failed fix all
// answer "no point" so the upload goes on without one.

/** How long the browser is given to report a position before the photo goes up without one. */
export const PHOTO_LOCATION_TIMEOUT_MS = 8000;
/** A fix this recent is still "where I am standing", so the phone need not wake its radio again. */
export const PHOTO_LOCATION_MAX_AGE_MS = 60_000;
/** Decimal places a coordinate is written to: five is about a meter at the equator. */
export const COORDINATE_DISPLAY_DIGITS = 5;
/** The range a latitude lives in; the same bound the column CHECK carries. */
export const LATITUDE_MAX_DEGREES = 90;
/** The range a longitude lives in; the same bound the column CHECK carries. */
export const LONGITUDE_MAX_DEGREES = 180;
/**
 * Placed photos drawn on one property's map picture. A static map marker's
 * label is a single character, so the numbered pins stop at nine and the page
 * says how many more photos carried a position.
 */
export const MAP_PHOTO_MAX_PINS = 9;

// --- The property photo timeline ----------------------------------

/**
 * Photos one property's timeline answers with: the newest this many, in time
 * order. Past it the page says how many older ones it left out.
 */
export const PHOTO_TIMELINE_LIMIT = 500;
/** How much of an ISO instant is the calendar day the timeline groups by: `YYYY-MM-DD`. */
export const PHOTO_TIMELINE_DAY_LENGTH = 10;

// --- The shared photo gallery -------------------------------------

/**
 * Photos one shared gallery embeds. Every thumbnail travels in the document as
 * a data URI, because the share route serves one self-contained page and can
 * fetch nothing (the report's own `default-src 'none'` policy), so the cap is
 * what keeps that page printable and the Worker's time bounded. Past it the
 * page says how many more the property holds rather than trailing off.
 */
export const GALLERY_PHOTO_MAX = 120;
/** The bytes of photos one shared gallery embeds; it is only ever a page, so it may hold more than a report. */
export const GALLERY_PHOTOS_MAX_BYTES = 12 * BYTES_PER_MEBIBYTE;

// --- Video and audio memos (migration 0061) -----------------------

// A memo is an attachment like any other file — archived with a reason, named
// in the report, found in the export — but it is bigger than a manual and it
// plays rather than downloads, so it carries its own ceiling and its own
// signature check. The caps are per kind: a minute of phone video is worth far
// more bytes than a spoken note.

/** Ceiling for one uploaded video memo; roughly a minute of phone video. */
export const VIDEO_MAX_BYTES = 25 * BYTES_PER_MEBIBYTE;
/** Ceiling for one uploaded audio memo; roughly eight minutes at 128 kbps. */
export const AUDIO_MAX_BYTES = 8 * BYTES_PER_MEBIBYTE;
/** What the Worker stores a video memo as, each told by its magic bytes. */
export const VIDEO_CONTENT_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
/** What the Worker stores an audio memo as, each told by its magic bytes. */
export const AUDIO_CONTENT_TYPES = ['audio/mpeg', 'audio/mp4', 'audio/wav'] as const;
/** Extensions of the video types, as the file picker offers them (lower-case, no dot). */
export const ATTACHMENT_VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm'] as const;
/** Extensions of the audio types, as the file picker offers them (lower-case, no dot). */
export const ATTACHMENT_AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav'] as const;
/**
 * The longest run time a memo may declare, in seconds. The browser reads the
 * duration off the file before it uploads it; anything past four hours is a
 * misread header rather than a note, and is filed as "unknown" instead.
 */
export const MEDIA_DURATION_MAX_SECONDS = 4 * 60 * 60;
/** Seconds in a minute, for writing a memo's run time as "4:07". */
export const SECONDS_PER_MINUTE = 60;
/** How long a deleted node stays in the recycle bin before it is purged. */
export const RECYCLE_BIN_RETENTION_DAYS = 30;
export const RECYCLE_BIN_RETENTION_SECONDS = RECYCLE_BIN_RETENTION_DAYS * 24 * 60 * 60;
/** The most object keys one R2 `delete` call takes; a purge removes its bytes in calls of this many. */
export const R2_DELETE_MAX_KEYS = 1000;

// --- Plan markups (migration 0067) --------------------------------

// A markup says something about the plan rather than recording what is on it:
// a freehand line, an arrow that points, a revision cloud round what changed.
// All three are drawn in the floor's own abstract unit space, so these sizes
// are plan units and read the same on a phone, a desktop, and a printed page.

/**
 * The length one scallop of a revision cloud spans along the outline. Each
 * edge is cut into whole scallops of about this size, so a small cloud still
 * gets at least one bulge per edge and a large one is not a row of pinpricks.
 */
export const PLAN_CLOUD_ARC_UNITS = 48;
/**
 * A scallop's radius as a multiple of the chord it spans. It must be over a
 * half for the arc to exist at all; above that it is how far the bulge stands
 * out from the outline.
 */
export const PLAN_CLOUD_BULGE = 0.62;
/** How long an arrow's barbs are, in plan units. */
export const PLAN_ARROW_HEAD_UNITS = 34;
/** The angle each barb makes with the shaft, in degrees. */
export const PLAN_ARROW_HEAD_DEGREES = 26;

// --- Camera field-of-view cones on floor plans (migration 0134) -

/** Exclusive upper bound for compass heading degrees on a floor plan (0 = top, clockwise). */
export const CAMERA_FOV_HEADING_MAX = 360;
/** Narrowest lens opening angle (telephoto) in degrees. */
export const CAMERA_FOV_MIN_ANGLE = 10;
/** Widest lens opening angle (360° fisheye dome) in degrees. */
export const CAMERA_FOV_MAX_ANGLE = 360;
/** Default camera opening angle when toggling a cone on. */
export const CAMERA_FOV_DEFAULT_ANGLE = 90;
/** Default compass heading (0 = pointing up/north on the sheet). */
export const CAMERA_FOV_DEFAULT_HEADING = 0;
/** Shortest cone reach in abstract plan units. */
export const CAMERA_FOV_MIN_RANGE = 16;
/** Default cone reach in abstract plan units when toggling a cone on. */
export const CAMERA_FOV_DEFAULT_RANGE = 220;
/** Quick-pick lens angles offered in the floor-plan camera inspector. */
export const CAMERA_FOV_ANGLE_PRESETS = [60, 90, 110, 180, 360] as const;

// --- Plan revisions (migration 0068) ------------------------------

/**
 * How far back a plan's revision chain is followed when the older revisions
 * are listed. A plan that has been reissued this many times is a plan whose
 * history is a document of its own; the list says it stops rather than walking
 * an unbounded chain on every read.
 */
export const PLAN_REVISION_MAX = 50;

// --- A run's length read off the plan -----------------------------

/**
 * The divisor an estimated cable length is rounded by: ten, so the number
 * offered reads to one decimal, the way a length field is typed. The estimate
 * is a straight line between two pinned devices and is offered for a person to
 * accept, never written on its own, so more precision would only look like a
 * measurement it is not.
 */
export const PLAN_ESTIMATE_DECIMALS = 10;

// --- Capacity coloring ------------------------------------------

// One scale for every "how full is it" figure the map draws (shared/capacity.ts):
// a room's devices, a room's ports, a rack's units, a switch's PoE budget. The
// thresholds are fractions of the total, chosen so "filling up" starts where a
// technician would begin to plan the next panel rather than at an arbitrary
// half.

/** Anything used at all, up to this fraction of the total, reads as room to spare. */
export const CAPACITY_LIGHT_FRACTION = 0.01;
/** From this fraction of the total, a thing reads as filling up. */
export const CAPACITY_BUSY_FRACTION = 0.6;
/** From this fraction of the total, a thing reads as nearly full. */
export const CAPACITY_FULL_FRACTION = 0.85;

// --- Scheduled backup to the customer's own storage (migration 0121) --

/**
 * The name and version of the backup archive format (docs/backup-format.md),
 * written into every manifest. It names the format, not the deployment, so an
 * archive reads the same whatever the app that wrote it is called. 2: one
 * organization's archive (the SaaS edition): the
 *    manifest names the organization, and the export inside is that
 *    organization's alone (export format 4). Version 1 is `main`'s, whose
 *    archives hold a whole single-owner installation.
 */
export const BACKUP_FORMAT = 'backup-archive/2';
/**
 * How much of the plain archive one encrypted segment carries. Each segment is
 * one part of the multipart upload, so it is above S3's 5 MiB floor for every
 * part but the last, and small enough that one segment and its ciphertext sit
 * in a Worker's 128 MB beside the export.
 */
export const BACKUP_SEGMENT_BYTES = 8 * BYTES_PER_MEBIBYTE;
/** The AES-GCM tag after each segment's ciphertext. */
export const BACKUP_TAG_BYTES = 16;
/**
 * PBKDF2-SHA-256 rounds turning the passphrase into the archive's key. The
 * Workers runtime refuses more than 100,000, so this is its ceiling; the
 * passphrase's minimum length below carries the rest of the strength.
 */
export const BACKUP_PBKDF2_ITERATIONS = 100_000;
/** A fresh random salt for each archive's key. */
export const BACKUP_SALT_BYTES = 16;
/** The random first eight bytes of every segment's nonce; the last four count the segment. */
export const BACKUP_NONCE_PREFIX_BYTES = 8;
/** The fewest characters a backup passphrase may have: a sentence of four or five words is about thirty. */
export const BACKUP_PASSPHRASE_MIN_LENGTH = 16;
export const BACKUP_PASSPHRASE_MAX_LENGTH = 200;
/** How many backups a destination keeps when nobody says otherwise, and the most it may keep. */
export const BACKUP_KEEP_DEFAULT = 7;
export const BACKUP_KEEP_MAX = 90;
/** The quiet hour a new destination runs at, in UTC, before anyone chooses another. */
export const BACKUP_DEFAULT_HOUR_UTC = 3;
export const BACKUP_HOURS_PER_DAY = 24;
/** The newest runs a destination's history shows. */
export const BACKUP_RUNS_LISTED = 20;
/**
 * A run still marked running this long after it started has stopped without
 * ending (the Worker ran out of time or was restarted); the next scheduled
 * tick closes it as failed so it reaches the attention list and the mail.
 */
export const BACKUP_RUN_STALE_MINUTES = 30;
/**
 * How long one scheduled run goes on starting retries, and then backups: a run
 * has fifteen minutes, and the organizations it did not reach come first in
 * the next one.
 */
export const SCHEDULED_WEBHOOKS_MAX_MS = 4 * 60 * 1000;
export const SCHEDULED_BACKUPS_MAX_MS = 5 * 60 * 1000;
/** How many hours a scheduled backup may start late, while the ones before it are still being written. */
export const BACKUP_CATCH_UP_HOURS = 3;
/**
 * One scheduled run starts no further backup once it has moved this many
 * objects. A Worker may make 10,000 requests in a run and one backup may need
 * most of them, so the organizations after it wait for the next run.
 */
export const BACKUP_RUN_OBJECTS = 1000;
/**
 * The most photos and files one backup carries. Each is one read from R2, and
 * every R2 read, D1 query, and S3 request counts against the Worker's
 * subrequests for one invocation (10,000 on Workers Paid); this leaves room
 * for the 512 parts a 4 GiB archive takes and the queries around them. A
 * larger estate fails with the figures rather than writing a short backup.
 */
export const BACKUP_MAX_OBJECTS = 8000;
/** The longest message a run keeps, cut there. */
export const BACKUP_MESSAGE_MAX_LENGTH = 1000;
/** Field limits of a destination, as migration 0121 checks them. */
export const BACKUP_NAME_MAX_LENGTH = 80;
export const BACKUP_ENDPOINT_MAX_LENGTH = 300;
export const BACKUP_REGION_MAX_LENGTH = 40;
export const BACKUP_BUCKET_MIN_LENGTH = 3;
export const BACKUP_BUCKET_MAX_LENGTH = 63;
export const BACKUP_PREFIX_MAX_LENGTH = 200;
export const BACKUP_ACCESS_KEY_MAX_LENGTH = 128;
export const BACKUP_SECRET_MAX_LENGTH = 256;
/**
 * How long one request to a bucket may take, its body and its answer
 * together: enough for an 8 MiB part over a slow uplink, and short enough that
 * an endpoint that never answers cannot hold the scheduled run for everybody.
 */
export const BACKUP_REQUEST_TIMEOUT_MS = 60 * 1000;
/** The most of a bucket's XML answer or error body that is read; S3's own are a few hundred bytes. */
export const BACKUP_REPLY_MAX_BYTES = 64 * BYTES_PER_KIBIBYTE;

// --- The expiry digest (migration 0122) ---------------------------

/** The hour, in UTC, a due digest goes out: early morning for the Americas, mid-morning for Europe. */
export const DIGEST_HOUR_UTC = 7;
/** A weekly digest goes on this day (Date#getUTCDay: Monday). */
export const DIGEST_WEEKDAY = 1;
/** A monthly digest goes on this day of the month. */
export const DIGEST_MONTH_DAY = 1;
/** The rows each section of the mail lists before it says how many more there are. */
export const DIGEST_ROWS_PER_SECTION = 10;
/** Where an unsubscribe link opens: beside the share report, outside the API and its session. */
export const UNSUBSCRIBE_PATH_PREFIX = `${SHARE_PATH_PREFIX}/unsubscribe`;

// --- Time-limited guest contributor passes (migration 0136, Business) -

/** Where a guest contributor link opens: beside share links, outside `/api` and session cookies. */
export const GUEST_PASS_PATH_PREFIX = `${SHARE_PATH_PREFIX}/guest`;
/** Bounds for how long a guest contributor pass stays open, in whole days. */
export const GUEST_PASS_MIN_DAYS = 1;
export const GUEST_PASS_MAX_DAYS = 30;
export const GUEST_PASS_DEFAULT_DAYS = 7;
/** Notes, photos, runs, and files one pass takes in all, so that a leaked link cannot fill the storage. */
export const GUEST_PASS_MAX_CONTRIBUTIONS = 300;
/** Field bounds on a guest contributor pass. */
export const GUEST_NAME_MAX_LENGTH = 100;
export const GUEST_EMAIL_MAX_LENGTH = 200;
export const GUEST_SCOPE_NOTE_MAX_LENGTH = 240;
/** Max active/historical guest passes listed per property. */
export const GUEST_PASS_LIST_LIMIT = 200;
/** Actor label written on history/audit rows created by a guest pass (never a real user account). */
export const GUEST_AUDIT_ACTOR = 'guest';
/** Preset day durations offered in the new guest pass form. */
export const GUEST_PASS_DAY_PRESETS = [1, 3, 7, 14, 30] as const;

// --- Client sign-off & point-in-time audit snapshots (0137, Business) -

export const SNAPSHOT_LABEL_MAX_LENGTH = 120;
export const SNAPSHOT_NOTES_MAX_LENGTH = 500;
export const SNAPSHOT_ATTESTATION_MAX_LENGTH = 600;
export const SNAPSHOT_SIGNER_EMAIL_MAX_LENGTH = 200;
export const SNAPSHOT_LIST_LIMIT = 100;
export const SNAPSHOT_SHA256_LENGTH = 64;
export const SNAPSHOT_SHORT_HASH_LENGTH = 12;
export const SNAPSHOT_DEFAULT_ATTESTATION =
  'I have reviewed this frozen point-in-time documentation package and confirm it reflects the agreed site record as of the capture timestamp.';
