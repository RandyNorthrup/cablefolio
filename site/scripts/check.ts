// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { readPlanConfig } from '../../scripts/vite-app-name.ts';
import { GUIDE_DIR, HELP_DIR } from '../content/kb.ts';
import { checkOpening, checkPricing, checkSite } from '../src/checks.ts';

// The site's own gate over its built files (npm run site:check, after
// npm run site:build): site/src/checks.ts says what is checked. Prints every
// problem and exits 1 when there is any.

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DIST = path.join(ROOT, 'site', 'dist');
const TEXT = /\.(?:html|md|txt|xml|json)$/u;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const PNG_SIGNATURE_BYTES = 8;
/** Where a PNG's IHDR chunk holds its width and height. */
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;

function walk(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    const relative = prefix === '' ? name : `${prefix}/${name}`;
    return statSync(full).isDirectory() ? walk(full, relative) : [relative];
  });
}

function pngSize(file: string): { width: number; height: number } | null {
  const full = path.join(DIST, file);
  if (!existsSync(full)) {
    return null;
  }
  const bytes = readFileSync(full);
  if (bytes.subarray(0, PNG_SIGNATURE_BYTES).toString('hex') !== PNG_SIGNATURE) {
    return null;
  }
  return {
    width: bytes.readUInt32BE(PNG_WIDTH_OFFSET),
    height: bytes.readUInt32BE(PNG_HEIGHT_OFFSET),
  };
}

function main(): number {
  if (!existsSync(DIST)) {
    console.error('site/dist does not exist: run npm run site:build first');
    return 1;
  }
  const files = walk(DIST);
  const text = new Map(
    files
      .filter((file) => TEXT.test(file))
      .map((file) => [file, readFileSync(path.join(DIST, file), 'utf8')]),
  );
  const binary = new Set(files.filter((file) => !TEXT.test(file)));
  const articleSources = [GUIDE_DIR, HELP_DIR].flatMap((dir) =>
    readdirSync(path.join(ROOT, dir))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `${dir}/${name}`),
  );

  const problems = [
    ...checkSite({
      text,
      binary,
      pngSize,
      sourceExists: (file) => existsSync(path.join(ROOT, file)),
      articleSources,
    }),
    // The pricing the site publishes, against the plans the service enforces.
    ...checkPricing(readPlanConfig().tiers),
    ...checkOpening(),
  ];

  const pages = [...text.keys()].filter((file) => file.endsWith('.html')).length;
  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(`  ✗ ${problem}`);
    }
    console.error(`site:check: ${String(problems.length)} problem(s) in ${String(pages)} pages`);
    return 1;
  }
  console.info(
    `site:check: ${String(pages)} pages, ${String(files.length)} files — titles, descriptions, canonicals, JSON-LD, sitemap, llms.txt, links, help sources, placeholders, keywords, OG cards, and the pricing against PLAN_TIERS all pass`,
  );
  return 0;
}

process.exitCode = main();
