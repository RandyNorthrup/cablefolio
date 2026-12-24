// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import {
  mfaCodeInputSchema,
  mfaDisableInputSchema,
  type MfaSetup,
  type MfaStatus,
  type RecoveryCodes,
} from '../../shared/schemas/mfa.ts';
import { RECOVERY_CODE_GROUP_LENGTH } from '../auth/totp-constants.ts';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  normaliseRecoveryCode,
  otpauthUri,
  verifyTotp,
} from '../auth/totp.ts';
import { base32Decode, base32Encode } from '../crypto/base32.ts';
import {
  deleteMfa,
  enableMfa,
  getMfa,
  isMfaEnabled,
  listMfaSecrets,
  listRecoveryCodes,
  type MfaRecord,
  newRecoveryCodeId,
  replaceMfaSecret,
  replaceRecoveryCodes,
  replaceRecoveryCodeSealed,
  spendMfaStep,
  startMfa,
  useRecoveryCode,
} from '../db/mfa.ts';
import { nowSeconds } from '../db/time.ts';
import { AppError, conflict, invalid } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { keysOf, openSealed, sealValue } from './sealed.ts';
import { countedCheck, isOwnPassword } from './sign-in-attempts.ts';
import type { AppEnv } from '../app-env.ts';
import type { UserRecord } from '../db/users.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// The second factor, for the signed-in account:
//   GET    /api/users/me/mfa                  enabled? recovery codes left?
//   POST   /api/users/me/mfa/setup            start enrollment: secret + otpauth URI
//   POST   /api/users/me/mfa/enable           first code proves the app; recovery codes back
//   POST   /api/users/me/mfa/recovery-codes   a code; a fresh set of recovery codes back
//   POST   /api/users/me/mfa/disable          password + code; the factor is gone
// The sign-in half (challenge, code) is in worker/routes/auth.ts; an
// admin's reset of someone's factor is in worker/routes/users.ts. Secrets
// and recovery codes are sealed under CREDENTIAL_KEY; without it the
// feature is off (503), never plaintext.

export const mfaRoutes = new Hono<AppEnv>();

const FEATURE = 'The second factor';
/** Associated data for a sealed TOTP secret: bound to the account. */
const secretContext = (userId: string): string => `mfa:${userId}`;
/** Associated data for a sealed recovery code: bound to its row. */
const recoveryContext = (id: string): string => `recovery:${id}`;
/** Recovery codes are eight base32 characters; anything else is a TOTP code. */
const RECOVERY_CODE_LENGTH = RECOVERY_CODE_GROUP_LENGTH * 2;

function wrongCode(): AppError {
  return new AppError(HTTP_STATUS.BAD_REQUEST, API_ERROR.INVALID_CODE, 'That code is not right');
}

async function openSecret(keys: CredentialKeys, record: MfaRecord): Promise<Uint8Array> {
  return base32Decode(await openSealed(keys, record.secretSealed, secretContext(record.userId)));
}

/**
 * Check a code from the authenticator against the account's secret,
 * refusing a replay of the last accepted step, and spend the new step. Null
 * when the code does not match, or another request has just spent it.
 */
export async function acceptTotp(
  db: D1Database,
  keys: CredentialKeys,
  record: MfaRecord,
  code: string,
): Promise<number | null> {
  const secret = await openSecret(keys, record);
  const step = await verifyTotp(secret, code, nowSeconds(), { lastUsedStep: record.lastStep });
  return step !== null && (await spendMfaStep(db, record.userId, step)) ? step : null;
}

/** Spend a recovery code if it is one of the account's unused ones. */
export async function acceptRecoveryCode(
  db: D1Database,
  keys: CredentialKeys,
  userId: string,
  input: string,
): Promise<boolean> {
  const wanted = normaliseRecoveryCode(input);
  for (const row of await listRecoveryCodes(db, userId)) {
    if (row.usedAt !== null) {
      continue;
    }
    const stored = await openSealed(keys, row.codeSealed, recoveryContext(row.id));
    if (normaliseRecoveryCode(stored) === wanted) {
      return await useRecoveryCode(db, row.id);
    }
  }
  return false;
}

/** Whether the input has the shape of a recovery code rather than an app code. */
export function looksLikeRecoveryCode(input: string): boolean {
  return normaliseRecoveryCode(input).length === RECOVERY_CODE_LENGTH;
}

/** A fresh set of recovery codes, sealed and stored; the plaintext goes back once. */
async function issueRecoveryCodes(
  db: D1Database,
  keys: CredentialKeys,
  userId: string,
): Promise<string[]> {
  const codes = generateRecoveryCodes();
  const sealed = [];
  for (const code of codes) {
    const id = newRecoveryCodeId();
    sealed.push({ id, sealed: await sealValue(keys, code, recoveryContext(id)) });
  }
  await replaceRecoveryCodes(db, userId, sealed);
  return codes;
}

/** The enabled record, or a 400 saying there is no second factor to use. */
async function enabledRecord(c: Context<AppEnv>, user: UserRecord): Promise<MfaRecord> {
  const record = await getMfa(c.env.DB, user.id);
  if (record?.enabledAt === null || record === null) {
    throw invalid('The second factor is not on for this account');
  }
  return record;
}

/** Re-seal every second-factor secret and recovery code under the current key. */
export async function resealMfa(db: D1Database, keys: CredentialKeys): Promise<number> {
  let resealed = 0;
  for (const record of await listMfaSecrets(db)) {
    const secret = await openSealed(keys, record.secretSealed, secretContext(record.userId));
    await replaceMfaSecret(
      db,
      record.userId,
      await sealValue(keys, secret, secretContext(record.userId)),
    );
    resealed += 1;
    for (const row of await listRecoveryCodes(db, record.userId)) {
      const code = await openSealed(keys, row.codeSealed, recoveryContext(row.id));
      await replaceRecoveryCodeSealed(
        db,
        row.id,
        await sealValue(keys, code, recoveryContext(row.id)),
      );
      resealed += 1;
    }
  }
  return resealed;
}

mfaRoutes.get('/', async (c) => {
  const user = c.get('user');
  const enabled = await isMfaEnabled(c.env.DB, user.id);
  const codes = enabled ? await listRecoveryCodes(c.env.DB, user.id) : [];
  const status: MfaStatus = {
    enabled,
    recoveryCodesLeft: codes.filter((row) => row.usedAt === null).length,
  };
  return c.json(status);
});

mfaRoutes.post('/setup', async (c) => {
  const keys = keysOf(c, FEATURE);
  const user = c.get('user');
  if (await isMfaEnabled(c.env.DB, user.id)) {
    throw conflict('The second factor is already on; turn it off to enroll again');
  }
  const secret = generateTotpSecret();
  const encoded = base32Encode(secret);
  await startMfa(c.env.DB, user.id, await sealValue(keys, encoded, secretContext(user.id)));
  const setup: MfaSetup = {
    secret: encoded,
    uri: otpauthUri({ issuer: c.env.APP_NAME, account: user.username, secret }),
  };
  return c.json(setup);
});

mfaRoutes.post('/enable', async (c) => {
  const keys = keysOf(c, FEATURE);
  const user = c.get('user');
  const { code } = await parseJsonBody(c, mfaCodeInputSchema);
  const record = await getMfa(c.env.DB, user.id);
  if (record === null) {
    throw invalid('Start enrollment first');
  }
  if (record.enabledAt !== null) {
    throw conflict('The second factor is already on');
  }
  const step = await acceptTotp(c.env.DB, keys, record, code);
  if (step === null) {
    throw wrongCode();
  }
  await enableMfa(c.env.DB, user.id, step);
  const recoveryCodes = await issueRecoveryCodes(c.env.DB, keys, user.id);
  await audit(c, 'mfa_enabled');
  const body: RecoveryCodes = { recoveryCodes };
  return c.json(body);
});

mfaRoutes.post('/recovery-codes', async (c) => {
  const keys = keysOf(c, FEATURE);
  const user = c.get('user');
  const { code } = await parseJsonBody(c, mfaCodeInputSchema);
  const record = await enabledRecord(c, user);
  const accepted = await countedCheck(
    c,
    user.username,
    async () => (await acceptTotp(c.env.DB, keys, record, code)) !== null,
  );
  if (!accepted) {
    throw wrongCode();
  }
  const recoveryCodes = await issueRecoveryCodes(c.env.DB, keys, user.id);
  await audit(c, 'recovery_codes_reset');
  const body: RecoveryCodes = { recoveryCodes };
  return c.json(body);
});

mfaRoutes.post('/disable', async (c) => {
  const keys = keysOf(c, FEATURE);
  const user = c.get('user');
  const { password, code } = await parseJsonBody(c, mfaDisableInputSchema);
  const record = await enabledRecord(c, user);
  if (!(await isOwnPassword(c, password))) {
    throw invalid('The password is not right');
  }
  const accepted = await countedCheck(c, user.username, async () =>
    looksLikeRecoveryCode(code)
      ? await acceptRecoveryCode(c.env.DB, keys, user.id, code)
      : (await acceptTotp(c.env.DB, keys, record, code)) !== null,
  );
  if (!accepted) {
    throw wrongCode();
  }
  await deleteMfa(c.env.DB, user.id);
  await audit(c, 'mfa_disabled');
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
