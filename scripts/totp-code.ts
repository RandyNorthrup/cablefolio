// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Prints the six-digit code an authenticator app would show for a secret:
// the base32 text the Security page displays at enrollment.
//
//   node scripts/totp-code.ts <secret>          the code for right now
//   node scripts/totp-code.ts <secret> --step 1 the code one 30-second period on
//
// An authenticator in the terminal, for trying the second factor without a
// phone; the e2e journey plays the app with it. Uses the Worker's own TOTP
// code, so what prints here is what the Worker accepts. Runs directly under
// Node 24 (type stripping), which is why every relative import carries its
// .ts extension.

import { parseArgs } from 'node:util';
import { MILLISECONDS_PER_SECOND } from '../shared/constants.ts';
import { totpCode } from '../worker/auth/totp.ts';
import { base32Decode } from '../worker/crypto/base32.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { step: { type: 'string', default: '0' } },
});

const [secret] = positionals;
const step = Number(values.step);
if (secret === undefined || !Number.isInteger(step)) {
  throw new Error('Usage: node scripts/totp-code.ts <base32 secret> [--step <periods from now>]');
}

console.info(
  await totpCode(base32Decode(secret), Math.floor(Date.now() / MILLISECONDS_PER_SECOND), step),
);
