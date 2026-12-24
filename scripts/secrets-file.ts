// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The text half of scripts/generate-secrets.ts: what goes into .dev.vars and
// LOGIN.local.md, and what a run changed. Kept apart from the command so it
// can be tested without touching a real file.
//
// .dev.vars is not only this script's: the owner adds MAIL_FROM,
// MAPBOX_TOKEN, and CREDENTIAL_KEY_PREVIOUS to it by hand, and
// `npm run secrets:push` uploads the whole file over the Worker's secrets.
// So a run edits the file rather than writing a new one: it replaces the
// values it was asked to replace and keeps every other line — comments, blank
// lines, and every key it was not given — exactly as it was. A rewrite that
// dropped CREDENTIAL_KEY would leave every sealed value in production
// unreadable once pushed.

/** `KEY=value` as .dev.vars, dotenv, and `wrangler secret bulk` read it. */
const ASSIGNMENT = /^(?<key>[A-Za-z_]\w*)=/u;
const CRLF = '\r\n';
const LF = '\n';

/** What a run did to .dev.vars. */
export interface VarsChange {
  /** The file as it is to be written. */
  readonly text: string;
  /** The keys given a new value, in the order they were given; never their values. */
  readonly rotated: readonly string[];
  /** The keys already in the file that the run left exactly as they were. */
  readonly kept: readonly string[];
}

/** The key a line assigns, or null for a comment, a blank line, or anything else. */
function keyOf(line: string): string | null {
  return ASSIGNMENT.exec(line)?.groups?.['key'] ?? null;
}

/**
 * Give each key of `values` its new value in a .dev.vars text: in place where
 * the key is already there (every occurrence, so whichever a reader takes is
 * the new one), appended at the end where it is not. Every other line, and
 * the file's own line endings, stay as they were.
 */
export function setVars(existing: string, values: ReadonlyMap<string, string>): VarsChange {
  const eol = existing.includes(CRLF) ? CRLF : LF;
  const lines = existing.split(eol);
  // A file that ends with a newline splits into a last, empty entry; new
  // keys go before it so the file still ends with one.
  const ending = lines.at(-1) === '' ? lines.pop() : undefined;
  const present = new Set<string>();
  const edited = lines.map((line) => {
    const key = keyOf(line);
    if (key === null) {
      return line;
    }
    present.add(key);
    const value = values.get(key);
    return value === undefined ? line : `${key}=${value}`;
  });
  const appended = [...values]
    .filter(([key]) => !present.has(key))
    .map(([key, value]) => `${key}=${value}`);
  const text = [...edited, ...appended, ...(ending === undefined ? [] : [ending])].join(eol);
  return {
    text,
    rotated: [...values.keys()],
    kept: [...present].filter((key) => !values.has(key)),
  };
}

/** The value a .dev.vars text gives `key`, the last one when it is given twice; null when none. */
export function varValue(text: string, key: string): string | null {
  const line = text.split(/\r?\n/u).findLast((each) => keyOf(each) === key);
  return line === undefined ? null : line.slice(key.length + 1);
}

/** The first line of a .dev.vars this script starts. */
export function varsHeader(generatedAt: string): string {
  return `# Generated ${generatedAt} by scripts/generate-secrets.ts — do not commit.`;
}

/**
 * LOGIN.local.md: the login the script made, and what it does and does not
 * do. AUTH_USERNAME and AUTH_PASSWORD_HASH only seed the owner account: the
 * first sign-in to a database with no accounts creates the owner from them
 * (worker/routes/auth.ts, ensureOwner), and from then on the account lives in
 * the database, where these values never reach it again. The heading names the
 * deployment (`appName`, wrangler.jsonc `APP_NAME`).
 */
export function loginNote(
  username: string,
  password: string,
  generatedAt: string,
  appName: string,
): string {
  return [
    `# ${appName} login`,
    '',
    `Generated: ${generatedAt}`,
    '',
    `- **Username:** \`${username}\``,
    `- **Password:** \`${password}\``,
    '',
    'This login creates the owner account the first time anyone signs in to a',
    'database that has no accounts yet: a fresh local database (`npm run dev`),',
    'or production before its first sign-in once `npm run secrets:push` has',
    'uploaded `.dev.vars`. Once an owner exists, the account lives in the',
    'database and this login changes nothing there, pushed or not: change a',
    'password on the Profile page, or have an admin set one on the Accounts page.',
    '',
    'This file is gitignored. Keep it private, or move the password into a',
    'password manager and delete the file.',
    '',
  ].join('\n');
}

/** What a run tells its operator about .dev.vars: the keys it set and the keys it kept, never a value. */
export function describeChange(file: string, change: VarsChange): string {
  const set = `${file}: set ${change.rotated.join(', ')}`;
  return change.kept.length === 0 ? `${set}.` : `${set}; kept ${change.kept.join(', ')} unchanged.`;
}
