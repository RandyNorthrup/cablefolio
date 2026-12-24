// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Tunables for TOTP multi-factor authentication (RFC 6238 over HOTP, RFC
// 4226) and its recovery codes. Sibling constants module for
// worker/auth/totp.ts. The TOTP values are the ones every mainstream
// authenticator app assumes when a provisioning URI names them, so they are
// fixed here rather than negotiated per account.

/** Digits the authenticator shows; RFC 6238's default and the only length some apps render. */
export const TOTP_DIGITS = 6;
/** Seconds one code stays valid: the time step "X" of RFC 6238 §4. */
export const TOTP_PERIOD_SECONDS = 30;
/** Steps either side of "now" that still verify; ±1 absorbs one period of clock skew. */
export const TOTP_WINDOW_STEPS = 1;
/** Bytes of shared secret: 160 bits, the HMAC-SHA1 output length RFC 4226 §4 recommends. */
export const TOTP_SECRET_BYTES = 20;
/** Hash named in the provisioning URI; SHA1 is the one every app implements. */
export const TOTP_ALGORITHM = 'SHA1';
/** Scheme and type prefix of a Key URI (`otpauth://TYPE/LABEL?PARAMETERS`). */
export const OTPAUTH_TOTP_PREFIX = 'otpauth://totp/';
/** One-time recovery codes issued when MFA is enabled; each is spent on use. */
export const RECOVERY_CODE_COUNT = 10;
/** Random bytes per recovery code: 40 bits is exactly eight base32 characters. */
export const RECOVERY_CODE_BYTES = 5;
/** Characters per displayed group, so a code reads `xxxx-xxxx`. */
export const RECOVERY_CODE_GROUP_LENGTH = 4;
/** Separator between the two displayed groups. */
export const RECOVERY_CODE_SEPARATOR = '-';
