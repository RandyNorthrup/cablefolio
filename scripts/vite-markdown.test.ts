// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type ArticleBlock, headingSlug } from '../shared/article-body.ts';
import { CHANGELOG_RELEASES_SHOWN } from '../shared/constants.ts';
import { guideSlug, type MarkdownDocument } from '../shared/documents.ts';
import { COMMITTED_CONFIG, HOSTED_CONFIG } from './deploy-config.ts';
import { readAppName, readPlanValues } from './vite-app-name.ts';
import { markdownModule } from './vite-markdown.ts';

// The Vite step that turns the app's own Markdown into modules, run over the
// real files: every guide page and trust page converts with its placeholders
// filled, the changelog yields the releases the About page shows, and every
// link in the guide lands on a page and a section that exist — a renamed
// heading fails here rather than in a reader's hands.

const ROOT = path.join(import.meta.dirname, '..');
const GUIDE_DIR = path.join(ROOT, 'docs', 'guide');
const EXPORT_PREFIX = 'export default ';
/** The name the committed configuration has (wrangler.jsonc). */
const APP_NAME = readAppName(COMMITTED_CONFIG);
/** A name no deployment of this repository has, to see the documents follow the setting. */
const OTHER_NAME = 'Other Co';
const GUIDE_LINK = /^\/help\/(?<page>[\w-]+)(?:#(?<anchor>[\w-]+))?$/u;

/** A reader for the cases that must not read anything but a Markdown import. */
function read(): string {
  return '# Never read';
}

function load(file: string, query: string, appName = APP_NAME): unknown {
  const source = markdownModule(
    `${file}${query}`,
    (name) => readFileSync(name, 'utf8'),
    appName,
    readPlanValues(appName, HOSTED_CONFIG),
  );
  if (source === null) {
    throw new Error(`${file}${query} was not converted`);
  }
  return JSON.parse(source.slice(EXPORT_PREFIX.length, -1)) as unknown;
}

function guidePages(): Map<string, MarkdownDocument> {
  const pages = new Map<string, MarkdownDocument>();
  for (const name of readdirSync(GUIDE_DIR).filter((each) => each.endsWith('.md'))) {
    pages.set(guideSlug(name), load(path.join(GUIDE_DIR, name), '?document') as MarkdownDocument);
  }
  return pages;
}

/** Every link href in some parsed blocks, however deep. */
function hrefs(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((each) => hrefs(each));
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value);
    const kind = entries.find(([key]) => key === 'kind')?.[1];
    const href = entries.find(([key]) => key === 'href')?.[1];
    const own = kind === 'link' && typeof href === 'string' ? [href] : [];
    return [...own, ...entries.flatMap(([, each]) => hrefs(each))];
  }
  return [];
}

/** Every heading anchor of a document. */
function anchors(blocks: readonly ArticleBlock[]): Set<string> {
  return new Set(
    blocks.flatMap((block) => (block.kind === 'heading' ? [headingSlug(block.spans)] : [])),
  );
}

describe('markdownModule', () => {
  it('leaves every other import to Vite', () => {
    expect(markdownModule('/src/App.tsx', read, APP_NAME)).toBeNull();
    expect(markdownModule('/docs/guide/01.md', read, APP_NAME)).toBeNull();
    expect(markdownModule('/notes.txt?document', read, APP_NAME)).toBeNull();
    expect(markdownModule('/x.md?document', read, APP_NAME)).toContain('"title":"Never read"');
  });

  it('names the deployment as wrangler.jsonc does, in the guide and both trust pages', () => {
    const files = [
      path.join(GUIDE_DIR, '01-getting-around.md'),
      path.join(ROOT, 'docs', 'accessibility.md'),
      path.join(ROOT, 'docs', 'privacy.md'),
    ];
    for (const file of files) {
      expect(readFileSync(file, 'utf8')).toContain('{{APP_NAME}}');
      expect(JSON.stringify(load(file, '?document'))).toContain(APP_NAME);
      const renamed = JSON.stringify(load(file, '?document', OTHER_NAME));
      expect(renamed).toContain(OTHER_NAME);
      expect(renamed).not.toContain(APP_NAME);
    }
  });

  it('converts every guide page and both trust pages, with every placeholder filled', () => {
    const pages = guidePages();
    expect(pages.size).toBeGreaterThanOrEqual(14);
    for (const name of ['accessibility.md', 'privacy.md']) {
      const document = load(path.join(ROOT, 'docs', name), '?document') as MarkdownDocument;
      expect(document.title).not.toBe('');
      expect(JSON.stringify(document)).not.toMatch(/\{\{[A-Z]/u);
    }
    const unfinished = [...pages]
      .filter(
        ([, document]) => document.title === '' || /\{\{[A-Z]/u.test(JSON.stringify(document)),
      )
      .map(([slug]) => slug);
    expect(unfinished).toEqual([]);
  });

  it('links every guide page only to pages and sections that exist', () => {
    const pages = guidePages();
    const broken: string[] = [];
    for (const [slug, document] of pages) {
      for (const href of hrefs(document.blocks)) {
        const match = GUIDE_LINK.exec(href);
        if (match === null) {
          continue;
        }
        const target = pages.get(match.groups?.['page'] ?? '');
        const anchor = match.groups?.['anchor'];
        if (target === undefined || (anchor !== undefined && !anchors(target.blocks).has(anchor))) {
          broken.push(`${slug} → ${href}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('gives the About page the latest releases of the changelog', () => {
    const { releases } = load(path.join(ROOT, 'CHANGELOG.md'), '?releases') as {
      releases: { version: string }[];
    };
    expect(releases).toHaveLength(CHANGELOG_RELEASES_SHOWN);
    expect(releases.every((release) => /^\d+\.\d+\.\d+$/u.test(release.version))).toBe(true);
  });
});
