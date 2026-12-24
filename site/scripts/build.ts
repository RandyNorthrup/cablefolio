// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { build, runnerImport } from 'vite';
import { ISO_DATE_LENGTH, OG_HEIGHT, OG_WIDTH } from '../constants.ts';
import { ogCardHtml } from '../src/og.ts';
import { ogImagePath } from '../src/paths.ts';
import type { BuiltSite, SiteInputs } from '../src/site.tsx';

// Builds the public website into site/dist (npm run site:build):
//
//   1. the client script and stylesheet, bundled and hashed by Vite;
//   2. the static files: the app's own favicon and icons (public/), and the
//      site's own (site/public: the screenshots from npm run site:shots);
//   3. every page and file, rendered by site/src/site.tsx — which is TSX, so
//      it is loaded through Vite's module runner — with each page's sitemap
//      date taken from git;
//   4. an Open Graph card per page, drawn in headless Chromium.
//
// Nothing here reads the network or a secret: per-deployment values are
// written into pages by the site's Worker as it serves them.

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DIST = path.join(ROOT, 'site', 'dist');
const SITE_PUBLIC = path.join(ROOT, 'site', 'public');
const SCREENS_DIR = path.join(SITE_PUBLIC, 'screens');
const MANIFEST_DIR = path.join(DIST, '.vite');

interface ManifestEntry {
  readonly file: string;
}

function isManifest(value: unknown): value is Record<string, ManifestEntry> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof Reflect.get(entry, 'file') === 'string',
    )
  );
}

async function buildClient(): Promise<{ script: string; style: string }> {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    publicDir: false,
    build: {
      outDir: DIST,
      emptyOutDir: true,
      manifest: true,
      sourcemap: false,
      target: 'es2022',
      rolldownOptions: {
        input: {
          site: path.join(ROOT, 'site', 'client', 'main.ts'),
          style: path.join(ROOT, 'site', 'styles', 'site.css'),
        },
        // The client reuses the app's theme module, which also holds React
        // hooks the site never calls; nothing from node_modules is kept for
        // its side effects, so React stays out of the bundle.
        treeshake: { moduleSideEffects: (id: string) => !id.includes('node_modules') },
      },
    },
  });
  const parsed: unknown = JSON.parse(
    readFileSync(path.join(MANIFEST_DIR, 'manifest.json'), 'utf8'),
  );
  rmSync(MANIFEST_DIR, { recursive: true, force: true });
  if (!isManifest(parsed)) {
    throw new Error('The client build wrote no readable manifest');
  }
  const entries = Object.values(parsed);
  const script = entries.find(
    (entry) => entry.file.endsWith('.js') && entry.file.includes('site-'),
  );
  const style = entries.find((entry) => entry.file.endsWith('.css'));
  if (script === undefined || style === undefined) {
    throw new Error('The client build is missing its script or its stylesheet');
  }
  return { script: `/${script.file}`, style: `/${style.file}` };
}

function copyStatic(): void {
  cpSync(path.join(ROOT, 'public', 'favicon.svg'), path.join(DIST, 'favicon.svg'));
  cpSync(path.join(ROOT, 'public', 'icons'), path.join(DIST, 'icons'), { recursive: true });
  // The site's own static files: the screenshots, and any verification
  // file a search engine asks for (an IndexNow key, site/README.md step 9).
  if (existsSync(SITE_PUBLIC)) {
    cpSync(SITE_PUBLIC, DIST, { recursive: true });
  }
}

function git(args: readonly string[]): string {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
}

/** The newest commit date among some files; today when any of them has uncommitted changes. */
function gitLastmod(): (sources: readonly string[]) => string {
  const today = new Date().toISOString().slice(0, ISO_DATE_LENGTH);
  const cache = new Map<string, string>();
  return (sources) => {
    const key = sources.join('\n');
    const known = cache.get(key);
    if (known !== undefined) {
      return known;
    }
    const dirty = git(['status', '--porcelain', '--', ...sources]) !== '';
    const committed = git(['log', '-1', '--format=%cs', '--', ...sources]);
    const date = dirty || committed === '' ? today : committed;
    cache.set(key, date);
    return date;
  };
}

function screenCatalog(): SiteInputs['screens'] {
  const files = new Set(
    existsSync(SCREENS_DIR) ? readdirSync(SCREENS_DIR).map((name) => `screens/${name}`) : [],
  );
  return { has: (file) => files.has(file) };
}

async function renderSite(assets: { script: string; style: string }): Promise<BuiltSite> {
  const { module } = await runnerImport<{ buildSite: (inputs: SiteInputs) => BuiltSite }>(
    path.join(ROOT, 'site', 'src', 'site.tsx'),
    { configFile: false, root: ROOT, logLevel: 'warn', oxc: { jsx: { runtime: 'automatic' } } },
  );
  return module.buildSite({
    read: (file) => readFileSync(path.join(ROOT, file), 'utf8'),
    list: (dir) => readdirSync(path.join(ROOT, dir)),
    lastmod: gitLastmod(),
    screens: screenCatalog(),
    assets,
    now: new Date(),
  });
}

function writeSite(site: BuiltSite): void {
  for (const file of site.files) {
    const target = path.join(DIST, file.path);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.body);
  }
}

async function drawCards(site: BuiltSite): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: OG_WIDTH, height: OG_HEIGHT } });
    for (const each of site.pages) {
      await page.setContent(ogCardHtml(each), { waitUntil: 'load' });
      const target = path.join(DIST, ogImagePath(each.path));
      mkdirSync(path.dirname(target), { recursive: true });
      await page.screenshot({ path: target, type: 'png' });
    }
  } finally {
    await browser.close();
  }
}

const started = Date.now();
const assets = await buildClient();
copyStatic();
const site = await renderSite(assets);
writeSite(site);
await drawCards(site);
console.info(
  `site: ${String(site.pages.length)} pages, ${String(site.files.length)} files, and their cards in ${String(Date.now() - started)} ms → site/dist`,
);
