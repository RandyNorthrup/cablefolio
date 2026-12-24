// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { GUIDE_DIR, HELP_DIR, KB_CATEGORIES } from '../content/kb.ts';
import { loadArticles } from './kb.ts';

// The help center refuses to build with a hole in it: an article in no
// category, a category naming a missing article, or two files at one address.

const every = KB_CATEGORIES.flatMap((category) => category.articles);

function fakeRepo(guide: readonly string[], help: readonly string[]) {
  const files = new Map<string, string>();
  for (const name of guide) {
    files.set(`${GUIDE_DIR}/${name}`, `# ${name}\n\nAbout ${name}.\n`);
  }
  for (const name of help) {
    files.set(`${HELP_DIR}/${name}`, `# ${name}\n\nAbout ${name}.\n`);
  }
  return {
    read: (file: string) => files.get(file) ?? '',
    list: (dir: string) => (dir === GUIDE_DIR ? guide : help),
  };
}

describe('loadArticles', () => {
  it('places every file in its category, in reading order, at /help/<slug>/', () => {
    const repo = fakeRepo(
      every.map((slug, index) => `${String(index).padStart(2, '0')}-${slug}.md`),
      [],
    );
    const articles = loadArticles(repo.read, repo.list);
    expect(articles.map((article) => article.slug)).toEqual(every);
    expect(articles[0]?.path).toBe(`/help/${every[0] ?? ''}/`);
  });

  it('refuses a file in no category', () => {
    const repo = fakeRepo([...every.map((slug) => `${slug}.md`), '99-stray.md'], []);
    expect(() => loadArticles(repo.read, repo.list)).toThrow(/in no category.*stray/u);
  });

  it('refuses a category naming an article with no file', () => {
    const repo = fakeRepo(
      every.slice(1).map((slug) => `${slug}.md`),
      [],
    );
    expect(() => loadArticles(repo.read, repo.list)).toThrow(/has no file/u);
  });

  it('refuses two files with one address', () => {
    const repo = fakeRepo(
      every.map((slug) => `${slug}.md`),
      ['faq.md'],
    );
    expect(() => loadArticles(repo.read, repo.list)).toThrow(/would both be \/help\/faq\//u);
  });
});
