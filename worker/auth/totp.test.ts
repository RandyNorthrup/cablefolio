// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode } from '../crypto/base32.ts';
import {
  RECOVERY_CODE_COUNT,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
  TOTP_SECRET_BYTES,
  TOTP_WINDOW_STEPS,
} from './totp-constants.ts';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  normaliseRecoveryCode,
  otpauthUri,
  totpCode,
  verifyTotp,
} from './totp.ts';

// RFC 6238 Appendix B, SHA-1 rows. The RFC prints eight digits; a six-digit
// code is the same truncated value modulo 10^6, i.e. the last six digits.
const RFC_6238_SECRET = new TextEncoder().encode('12345678901234567890');
const RFC_6238_VECTORS: readonly (readonly [timeSeconds: number, eightDigits: string])[] = [
  [59, '94287082'],
  [1_111_111_109, '07081804'],
  [1_111_111_111, '14050471'],
  [1_234_567_890, '89005924'],
  [2_000_000_000, '69279037'],
  [20_000_000_000, '65353130'],
];

const NOW = 1_700_000_000;
const STEP = Math.floor(NOW / TOTP_PERIOD_SECONDS);
const PREVIOUS = NOW - TOTP_PERIOD_SECONDS;
const NEXT = NOW + TOTP_PERIOD_SECONDS;

describe('totpCode', () => {
  it('matches the RFC 6238 SHA-1 vectors', async () => {
    for (const [timeSeconds, eightDigits] of RFC_6238_VECTORS) {
      expect(await totpCode(RFC_6238_SECRET, timeSeconds)).toBe(eightDigits.slice(-TOTP_DIGITS));
    }
  });

  it('always yields exactly TOTP_DIGITS digits, zero-padded', async () => {
    // 1234567890 → 89005924 → "005924": the leading zeros must survive.
    expect(await totpCode(RFC_6238_SECRET, 1_234_567_890)).toBe('005924');
    for (const [timeSeconds] of RFC_6238_VECTORS) {
      expect(await totpCode(RFC_6238_SECRET, timeSeconds)).toMatch(/^\d{6}$/u);
    }
  });

  it('moves by whole steps with stepOffset', async () => {
    expect(await totpCode(RFC_6238_SECRET, 59, 1)).toBe(await totpCode(RFC_6238_SECRET, 89));
    expect(await totpCode(RFC_6238_SECRET, 1_111_111_111, -1)).toBe(
      await totpCode(RFC_6238_SECRET, 1_111_111_109),
    );
    expect(await totpCode(RFC_6238_SECRET, 59, 1)).not.toBe(await totpCode(RFC_6238_SECRET, 59));
  });

  it('is constant within a step and changes across it', async () => {
    expect(await totpCode(RFC_6238_SECRET, 30)).toBe(await totpCode(RFC_6238_SECRET, 59));
    expect(await totpCode(RFC_6238_SECRET, 59)).not.toBe(await totpCode(RFC_6238_SECRET, 60));
  });
});

describe('generateTotpSecret', () => {
  it('returns TOTP_SECRET_BYTES random bytes', () => {
    const first = generateTotpSecret();
    const second = generateTotpSecret();
    expect(first).toHaveLength(TOTP_SECRET_BYTES);
    expect(first).toHaveLength(20);
    expect(first).not.toEqual(second);
  });
});

describe('verifyTotp', () => {
  // Fixed secrets keep every assertion deterministic: with random ones a
  // wrong code could coincide with a neighboring step's code once in ~10^6.
  const secret = RFC_6238_SECRET;
  const otherSecret = new TextEncoder().encode('09876543210987654321');

  it('accepts the current code and returns its step', async () => {
    const code = await totpCode(secret, NOW);
    expect(await verifyTotp(secret, code, NOW)).toBe(STEP);
  });

  it('accepts the previous and next step within the default window', async () => {
    expect(TOTP_WINDOW_STEPS).toBe(1);
    expect(await verifyTotp(secret, await totpCode(secret, PREVIOUS), NOW)).toBe(STEP - 1);
    expect(await verifyTotp(secret, await totpCode(secret, NEXT), NOW)).toBe(STEP + 1);
  });

  it('rejects a code two steps away on either side', async () => {
    const twoBack = await totpCode(secret, NOW - 2 * TOTP_PERIOD_SECONDS);
    const twoAhead = await totpCode(secret, NOW + 2 * TOTP_PERIOD_SECONDS);
    expect(await verifyTotp(secret, twoBack, NOW)).toBeNull();
    expect(await verifyTotp(secret, twoAhead, NOW)).toBeNull();
  });

  it('honors an explicit window', async () => {
    const previous = await totpCode(secret, PREVIOUS);
    const twoAhead = await totpCode(secret, NOW + 2 * TOTP_PERIOD_SECONDS);
    expect(await verifyTotp(secret, previous, NOW, { window: 0 })).toBeNull();
    expect(await verifyTotp(secret, await totpCode(secret, NOW), NOW, { window: 0 })).toBe(STEP);
    expect(await verifyTotp(secret, twoAhead, NOW, { window: 2 })).toBe(STEP + 2);
  });

  it('rejects a wrong code of the right shape', async () => {
    const inWindow = await Promise.all(
      [-1, 0, 1].map(async (offset) => await totpCode(secret, NOW, offset)),
    );
    const wrong = ['000000', '000001'].find((candidate) => !inWindow.includes(candidate));
    expect(wrong).toBeDefined();
    expect(await verifyTotp(secret, wrong ?? '', NOW)).toBeNull();
    const otherInWindow = await Promise.all(
      [-1, 0, 1].map(async (offset) => await totpCode(otherSecret, NOW, offset)),
    );
    expect(otherInWindow).not.toContain(inWindow[1]);
    expect(await verifyTotp(otherSecret, inWindow[1] ?? '', NOW)).toBeNull();
  });

  it('rejects the wrong length, non-digits, and the empty string', async () => {
    const code = await totpCode(secret, NOW);
    expect(await verifyTotp(secret, code.slice(1), NOW)).toBeNull();
    expect(await verifyTotp(secret, `${code}0`, NOW)).toBeNull();
    expect(await verifyTotp(secret, `${code.slice(0, -1)}a`, NOW)).toBeNull();
    expect(await verifyTotp(secret, ' 12345', NOW)).toBeNull();
    expect(await verifyTotp(secret, '', NOW)).toBeNull();
  });

  it('refuses a replay of the last used step and anything older', async () => {
    const current = await totpCode(secret, NOW);
    const previous = await totpCode(secret, PREVIOUS);
    const next = await totpCode(secret, NEXT);
    expect(await verifyTotp(secret, current, NOW, { lastUsedStep: STEP })).toBeNull();
    expect(await verifyTotp(secret, previous, NOW, { lastUsedStep: STEP })).toBeNull();
    expect(await verifyTotp(secret, next, NOW, { lastUsedStep: STEP })).toBe(STEP + 1);
    expect(await verifyTotp(secret, current, NOW, { lastUsedStep: STEP - 1 })).toBe(STEP);
    expect(await verifyTotp(secret, current, NOW, { lastUsedStep: null })).toBe(STEP);
  });
});

describe('otpauthUri', () => {
  it('builds the Key URI with every parameter and percent-encodes the label', () => {
    const secret = base32Decode('JBSWY3DPEHPK3PXP');
    const uri = otpauthUri({ issuer: 'Project: Map', account: 'Randy Northrup', secret });
    expect(uri).toBe(
      'otpauth://totp/Project%3A%20Map:Randy%20Northrup' +
        '?secret=JBSWY3DPEHPK3PXP&issuer=Project%3A%20Map&algorithm=SHA1&digits=6&period=30',
    );
  });

  it('parses back with the URL API', () => {
    const secret = generateTotpSecret();
    const url = new URL(otpauthUri({ issuer: 'Northwind Docs', account: 'randy@example', secret }));
    expect(url.protocol).toBe('otpauth:');
    expect(url.host).toBe('totp');
    expect(decodeURIComponent(url.pathname)).toBe('/Northwind Docs:randy@example');
    expect(url.searchParams.get('issuer')).toBe('Northwind Docs');
    expect(url.searchParams.get('digits')).toBe(String(TOTP_DIGITS));
    expect(url.searchParams.get('period')).toBe(String(TOTP_PERIOD_SECONDS));
    expect(url.searchParams.get('algorithm')).toBe('SHA1');
    expect(base32Decode(url.searchParams.get('secret') ?? '')).toEqual(secret);
    expect(url.searchParams.get('secret')).toBe(base32Encode(secret));
  });
});

describe('recovery codes', () => {
  it('generates RECOVERY_CODE_COUNT distinct codes in xxxx-xxxx form', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(codes).toHaveLength(10);
    for (const code of codes) {
      expect(code).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}$/u);
    }
    expect(new Set(codes).size).toBe(codes.length);
    expect(generateRecoveryCodes()).not.toEqual(codes);
  });

  it('normalizes spacing, hyphens, and case', () => {
    expect(normaliseRecoveryCode('ABCD-EFGH')).toBe('abcdefgh');
    expect(normaliseRecoveryCode(' ab cd - ef\tgh ')).toBe('abcdefgh');
    expect(normaliseRecoveryCode('abcdefgh')).toBe('abcdefgh');
    expect(normaliseRecoveryCode('abcd-efgi')).not.toBe('abcdefgh');
    expect(normaliseRecoveryCode('abcd_efgh')).toBe('abcd_efgh');
  });
});
