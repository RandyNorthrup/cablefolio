// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Generates the Worker's secrets and the login that seeds the owner account.
//
//   node scripts/generate-secrets.ts            first run: writes .dev.vars, LOGIN.local.md,
//                                               and .env.e2e (Playwright credentials)
//   node scripts/generate-secrets.ts --force    rotate SESSION_SECRET (every session ends once
//                                               pushed); every other line of .dev.vars is kept
//   node scripts/generate-secrets.ts --force --new-login
//                                               also replace the seed login with a new password
//                                               (rewrites LOGIN.local.md and .env.e2e)
//   node scripts/generate-secrets.ts --force --password <value> [--username <name>]
//                                               the same with a chosen password (and username)
//   node scripts/generate-secrets.ts --print-env
//                                               additionally print E2E_USERNAME / E2E_PASSWORD
//                                               lines on stdout for CI ($GITHUB_ENV)
//   node scripts/generate-secrets.ts --credential-key
//                                               print one fresh CREDENTIAL_KEY line and nothing
//                                               else (pipe it into .dev.vars, or into
//                                               `wrangler secret put CREDENTIAL_KEY`)
//
// A run over an existing .dev.vars edits it (scripts/secrets-file.ts): it sets
// what it says it sets and keeps everything else — CREDENTIAL_KEY,
// CREDENTIAL_KEY_PREVIOUS, MAIL_FROM, MAPBOX_TOKEN, and any line added by
// hand — because `npm run secrets:push` uploads the whole file over the
// Worker's secrets. It prints which keys it set and which it kept.
//
// The login (AUTH_USERNAME, AUTH_PASSWORD_HASH) only seeds the owner account:
// the first sign-in to a database with no accounts creates the owner from it,
// and from then on a new login here changes nothing in that database. So a
// rotation leaves the login alone unless asked, and LOGIN.local.md says so.
//
// Runs directly under Node 24 (type stripping), which is why every relative
// import carries its .ts extension. Uses the exact same hashing code as the
// Worker, so a hash produced here always verifies there.

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { SECRET_KEY_BYTES } from '../shared/constants.ts';
import { randomPassword } from '../shared/password.ts';
import { hashPassword } from '../worker/auth/password.ts';
import { base64UrlEncode } from '../worker/crypto/base64url.ts';
import { describeChange, loginNote, setVars, varsHeader, varValue } from './secrets-file.ts';
import { readAppName } from './vite-app-name.ts';

const DEFAULT_USERNAME = 'owner';
const DEFAULT_VARS_FILE = '.dev.vars';
const DEFAULT_LOGIN_FILE = 'LOGIN.local.md';
// Read by playwright.config.ts when E2E_USERNAME/E2E_PASSWORD are not exported.
const E2E_ENV_FILE = '.env.e2e';
const OWNER_ONLY_FILE_MODE = 0o600;

const { values } = parseArgs({
  options: {
    force: { type: 'boolean', default: false },
    'new-login': { type: 'boolean', default: false },
    'print-env': { type: 'boolean', default: false },
    'credential-key': { type: 'boolean', default: false },
    username: { type: 'string' },
    password: { type: 'string' },
    out: { type: 'string', default: DEFAULT_VARS_FILE },
    'login-file': { type: 'string', default: DEFAULT_LOGIN_FILE },
  },
});

function generateKey(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES)));
}

interface Login {
  readonly username: string;
  readonly password: string;
}

/** Write a file only its owner can read. */
async function writePrivate(file: string, text: string): Promise<void> {
  await writeFile(file, text, { encoding: 'utf8', mode: OWNER_ONLY_FILE_MODE });
}

async function main(): Promise<void> {
  if (values['credential-key']) {
    console.info(`CREDENTIAL_KEY=${generateKey()}`);
    return;
  }
  const varsFile = path.resolve(values.out);
  const loginFile = path.resolve(values['login-file']);
  const existing = existsSync(varsFile) ? await readFile(varsFile, 'utf8') : null;

  if (existing !== null && !values.force) {
    throw new Error(
      `${varsFile} already exists. Re-run with --force to rotate the session secret (add --new-login to replace the seed login too); every other value is kept.`,
    );
  }
  const fresh = existing === null;
  const replaceLogin =
    fresh || values['new-login'] || values.password !== undefined || values.username !== undefined;
  if (values['print-env'] && !replaceLogin) {
    throw new Error('--print-env prints a new login; add --new-login to make one.');
  }

  const generatedAt = new Date().toISOString();
  const updates = new Map<string, string>();
  let login: Login | null = null;
  if (replaceLogin) {
    const current = existing === null ? null : varValue(existing, 'AUTH_USERNAME');
    const username = values.username ?? current ?? DEFAULT_USERNAME;
    const password = values.password ?? randomPassword();
    if (username !== current) {
      updates.set('AUTH_USERNAME', username);
    }
    updates.set('AUTH_PASSWORD_HASH', await hashPassword(password));
    login = { username, password };
  }
  updates.set('SESSION_SECRET', generateKey());
  // Only a new file gets a credential key: a second one in an existing file
  // would replace the key every sealed value in production is sealed under.
  if (fresh) {
    updates.set('CREDENTIAL_KEY', generateKey());
  }

  const change = setVars(existing ?? `${varsHeader(generatedAt)}\n`, updates);
  await writePrivate(varsFile, change.text);
  console.error(describeChange(varsFile, change));
  if (!fresh) {
    console.error(
      'Push it with `npm run secrets:push`: the new SESSION_SECRET signs every session out.',
    );
  }
  if (login === null) {
    return;
  }

  await writePrivate(
    loginFile,
    loginNote(login.username, login.password, generatedAt, readAppName()),
  );
  const e2eFile = path.resolve(E2E_ENV_FILE);
  await writePrivate(e2eFile, `E2E_USERNAME=${login.username}\nE2E_PASSWORD=${login.password}\n`);
  console.error(`Wrote ${loginFile} (username: ${login.username})`);
  console.error(`Wrote ${e2eFile} (Playwright credentials)`);
  console.error(
    'This login creates the owner only on a database with no accounts yet; once an owner exists, change passwords on the Profile page.',
  );

  if (values['print-env']) {
    console.info(`E2E_USERNAME=${login.username}`);
    console.info(`E2E_PASSWORD=${login.password}`);
  }
}

await main();
