// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { base32Encode } from '../crypto/base32.ts';
import { timingSafeEqualBytes } from './password.ts';
import {
  OTPAUTH_TOTP_PREFIX,
  RECOVERY_CODE_BYTES,
  RECOVERY_CODE_COUNT,
  RECOVERY_CODE_GROUP_LENGTH,
  RECOVERY_CODE_SEPARATOR,
  TOTP_ALGORITHM,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
  TOTP_SECRET_BYTES,
  TOTP_WINDOW_STEPS,
} from './totp-constants.ts';

// Time-based one-time passwords (RFC 6238) over HOTP (RFC 4226): HMAC-SHA1,
// six digits, thirty-second steps — the parameters every authenticator app
// supports without configuration. Pure WebCrypto so the same module runs in
// workerd and in the Node 24 tests. Nothing here touches storage: the caller
// keeps the secret, the last step it accepted (to refuse a replayed code),
// and the recovery codes.

const HMAC_SHA1 = { name: 'HMAC', hash: 'SHA-1' } as const;
/** The HOTP counter is a 64-bit big-endian integer (RFC 4226 §5.1). */
const COUNTER_BYTES = 8;
/** The low four bits of the last digest byte choose the truncation offset. */
const OFFSET_MASK = 0x0f;
/** The truncated word has its top bit cleared to give a 31-bit positive integer. */
const TRUNCATION_MASK = 0x7f_ff_ff_ff;
const DECIMAL_RADIX = 10;
const CODE_MODULUS = DECIMAL_RADIX ** TOTP_DIGITS;
const DIGITS_ONLY = /^\d+$/u;
/** Whitespace and hyphens a person adds when reading a recovery code aloud or off paper. */
const RECOVERY_CODE_NOISE = /[\s-]/gu;

export interface VerifyTotpOptions {
  /** Steps either side of now that still match; defaults to TOTP_WINDOW_STEPS. */
  readonly window?: number;
  /**
   * Step counter of the last code this secret was verified with, or null
   * when none has been. That step and every earlier one are refused, so a
   * captured code cannot be replayed within the window (RFC 6238 §5.2).
   */
  readonly lastUsedStep?: number | null;
}

export interface OtpauthParams {
  /** Who issued the credential; shown by the app above the account name. */
  readonly issuer: string;
  /** The account the code is for, usually the login name. */
  readonly account: string;
  readonly secret: Uint8Array;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** Step counter for a Unix time: T = floor(time / X) (RFC 6238 §4.2). */
function totpStep(timeSeconds: number): number {
  return Math.floor(timeSeconds / TOTP_PERIOD_SECONDS);
}

function counterBytes(step: number): Uint8Array {
  const bytes = new Uint8Array(COUNTER_BYTES);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(step));
  return bytes;
}

/** HOTP(secret, counter) as a zero-padded decimal string (RFC 4226 §5.3). */
async function hotp(secret: Uint8Array, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', secret, HMAC_SHA1, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign(HMAC_SHA1, key, counterBytes(step)));
  const view = new DataView(digest.buffer);
  const offset = view.getUint8(digest.length - 1) & OFFSET_MASK;
  const binary = view.getUint32(offset) & TRUNCATION_MASK;
  return String(binary % CODE_MODULUS).padStart(TOTP_DIGITS, '0');
}

/** A fresh random shared secret of TOTP_SECRET_BYTES. */
export function generateTotpSecret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(TOTP_SECRET_BYTES));
}

/**
 * The code an authenticator shows at `timeSeconds`, or `stepOffset` steps
 * away from it (−1 is the previous code, +1 the next).
 */
export async function totpCode(
  secret: Uint8Array,
  timeSeconds: number,
  stepOffset = 0,
): Promise<string> {
  return await hotp(secret, totpStep(timeSeconds) + stepOffset);
}

/**
 * Verify a submitted code against every step within the window around
 * `nowSeconds`. Returns the step the code matched so the caller can persist
 * it as `lastUsedStep`, or `null` when nothing matched — a null here means
 * "wrong code", never an error to hide. The comparison is constant-time per
 * candidate step; a code of the wrong shape is refused before any hashing.
 */
export async function verifyTotp(
  secret: Uint8Array,
  code: string,
  nowSeconds: number,
  options: VerifyTotpOptions = {},
): Promise<number | null> {
  if (code.length !== TOTP_DIGITS || !DIGITS_ONLY.test(code)) {
    return null;
  }
  const windowSteps = options.window ?? TOTP_WINDOW_STEPS;
  const current = totpStep(nowSeconds);
  const submitted = utf8(code);
  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const step = current + offset;
    if (typeof options.lastUsedStep === 'number' && step <= options.lastUsedStep) {
      continue;
    }
    const expected = utf8(await hotp(secret, step));
    if (timingSafeEqualBytes(expected, submitted)) {
      return step;
    }
  }
  return null;
}

/**
 * Provisioning link for the authenticator app (the Key URI format):
 * `otpauth://totp/<issuer>:<account>?secret=…&issuer=…&algorithm=SHA1&digits=6&period=30`.
 * Issuer and account are percent-encoded in both the label and the query,
 * so a space or a colon in either survives the round trip through a QR code.
 */
export function otpauthUri({ issuer, account, secret }: OtpauthParams): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const parameters = Object.entries({
    secret: base32Encode(secret),
    issuer,
    algorithm: TOTP_ALGORITHM,
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  })
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&');
  return `${OTPAUTH_TOTP_PREFIX}${label}?${parameters}`;
}

/** One recovery code, `xxxx-xxxx` in lowercase base32 (no 0/1/8/9 to misread). */
function recoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(RECOVERY_CODE_BYTES));
  const text = base32Encode(bytes).toLowerCase();
  const head = text.slice(0, RECOVERY_CODE_GROUP_LENGTH);
  const tail = text.slice(RECOVERY_CODE_GROUP_LENGTH);
  return `${head}${RECOVERY_CODE_SEPARATOR}${tail}`;
}

/** RECOVERY_CODE_COUNT fresh codes in display form; the caller seals them at rest. */
export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => recoveryCode());
}

/** The form codes are compared in: spaces and hyphens removed, lowercase. */
export function normaliseRecoveryCode(input: string): string {
  return input.replaceAll(RECOVERY_CODE_NOISE, '').toLowerCase();
}
