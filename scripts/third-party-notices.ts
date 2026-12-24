// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/mini';

// The notices of everybody else's code the app ships: every runtime package
// the lockfile installs, with the license text it carries, then the parts
// that come inside one of them or were drawn from a set
// (scripts/bundled-notices.txt). The About page links to the result.
//
//   npm run notices      after changing a dependency
//
// scripts/third-party-notices.test.ts fails while the file is out of date.

const ROOT = path.join(import.meta.dirname, '..');
export const NOTICES_FILE = 'public/third-party-notices.txt';
const BUNDLED_FILE = 'scripts/bundled-notices.txt';
const LICENSE_FILE = /^(?:licen[cs]e|copying|notice)/iu;
const PACKAGE_DIR = 'node_modules/';
const RULE_WIDTH = 72;
const RULE = '-'.repeat(RULE_WIDTH);

const lockSchema = z.object({
  packages: z.record(
    z.string(),
    z.object({
      version: z.optional(z.string()),
      license: z.optional(z.string()),
      dev: z.optional(z.boolean()),
      devOptional: z.optional(z.boolean()),
      optional: z.optional(z.boolean()),
    }),
  ),
});

const manifestSchema = z.object({
  homepage: z.optional(z.string()),
  repository: z.optional(z.union([z.string(), z.object({ url: z.string() })])),
});

/** Where a package lives, as its manifest says: its repository, or else its home page. */
function sourceOf(manifest: z.infer<typeof manifestSchema>): string {
  const { repository, homepage } = manifest;
  const url = typeof repository === 'string' ? repository : repository?.url;
  return (url ?? homepage ?? '').replace(/^git\+/u, '').replace(/\.git$/u, '');
}

/** One package's entry: its name, license, and source, then the license text it carries. */
function packageNotice(dir: string, version: string, license: string): string {
  const absolute = path.join(ROOT, dir);
  const manifest = z.parse(
    manifestSchema,
    JSON.parse(readFileSync(path.join(absolute, 'package.json'), 'utf8')),
  );
  const texts = readdirSync(absolute)
    .filter((name) => LICENSE_FILE.test(name))
    .toSorted((a, b) => a.localeCompare(b))
    .map((name) => readFileSync(path.join(absolute, name), 'utf8').trim());
  return [
    `${dir.slice(dir.lastIndexOf(PACKAGE_DIR) + PACKAGE_DIR.length)} ${version}`,
    RULE,
    '',
    `License: ${license}`,
    `Source:  ${sourceOf(manifest)}`,
    '',
    ...(texts.length === 0 ? ['The package carries no license text of its own.'] : texts),
  ].join('\n');
}

/** The whole file, from what is installed now. */
export function noticesText(): string {
  const lock = z.parse(
    lockSchema,
    JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')),
  );
  const packages = Object.entries(lock.packages)
    .filter(
      ([dir, entry]) =>
        dir !== '' && entry.dev !== true && entry.devOptional !== true && entry.optional !== true,
    )
    .map(([dir, entry]) => packageNotice(dir, entry.version ?? '', entry.license ?? 'not stated'));
  const text = [
    'Third-party notices',
    '===================',
    '',
    'Cablefolio is licensed under the GNU Affero General Public License, version 3.',
    'It includes the work of others, listed here under their own licenses.',
    '',
    '',
    ...packages.flatMap((notice) => [notice, '', '']),
    readFileSync(path.join(ROOT, BUNDLED_FILE), 'utf8'),
  ].join('\n');
  // One line ending and no trailing spaces, whatever each license file used.
  return text.replaceAll(/[^\S\n]+$/gmu, '');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(path.join(ROOT, NOTICES_FILE), noticesText());
  console.info(`Wrote ${NOTICES_FILE}`);
}
