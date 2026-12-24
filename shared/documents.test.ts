// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  documentFromMarkdown,
  documentOutline,
  fillPlaceholders,
  guideSlug,
  releasesFromChangelog,
} from './documents.ts';

// The build-time step for the app's own documents: a placeholder is filled from
// the constants or the build fails, a document has its title split from its
// blocks, and the changelog yields its latest released versions without
// [Unreleased].

const CHANGELOG = [
  '# Changelog',
  '',
  'Intro with a [link](https://keepachangelog.com/).',
  '',
  '## [Unreleased]',
  '',
  '### Added',
  '',
  '- Not out yet',
  '',
  '## [3.1.0] - 2026-09-17',
  '',
  '### Changed',
  '',
  '- **One control height.** Every button',
  '  is the same height.',
  '',
  '## [3.0.0] - 2026-09-16',
  '',
  '- Three',
  '',
  '## [2.1.0] - 2026-09-07',
  '',
  '- Two point one',
].join('\n');

describe('fillPlaceholders', () => {
  it('fills a number or a string, and refuses a name that is not one', () => {
    expect(fillPlaceholders('{{DAYS}} days, {{NAME}}', { DAYS: 30, NAME: 'pm' })).toBe(
      '30 days, pm',
    );
    expect(() => fillPlaceholders('{{MISSING}}', {})).toThrow(/\{\{MISSING\}\} names no/u);
    expect(() => fillPlaceholders('{{LIST}}', { LIST: [1, 2] })).toThrow(/\{\{LIST\}\}/u);
    // Lower-case braces are not a placeholder and stay as written.
    expect(fillPlaceholders('{{port}}', {})).toBe('{{port}}');
  });
});

describe('documentFromMarkdown', () => {
  it('takes the opening # line as the title and parses the rest in document mode', () => {
    const document = documentFromMarkdown(
      '# Getting **around**\n\nSee [Offline](/help/offline#keep).\n\n## A section',
    );
    expect(document.title).toBe('Getting around');
    expect(document.blocks[0]).toEqual({
      kind: 'paragraph',
      lines: [
        [
          { kind: 'text', text: 'See ' },
          {
            kind: 'link',
            href: '/help/offline#keep',
            spans: [{ kind: 'text', text: 'Offline' }],
          },
          { kind: 'text', text: '.' },
        ],
      ],
    });
    expect(document.blocks[1]).toMatchObject({ kind: 'heading', level: 2 });
  });

  it('refuses a document that does not open with its title', () => {
    expect(() => documentFromMarkdown('Some text\n\n# Late title')).toThrow(/# Title/u);
  });
});

describe('releasesFromChangelog', () => {
  it('returns the latest released versions, newest first, without [Unreleased]', () => {
    const releases = releasesFromChangelog(CHANGELOG, 2);
    expect(releases.map((release) => release.version)).toEqual(['3.1.0', '3.0.0']);
    expect(releases[0]?.date).toBe('2026-09-17');
    expect(JSON.stringify(releases)).not.toContain('Not out yet');
    // A wrapped list item is one item.
    const list = releases[0]?.blocks.find((block) => block.kind === 'bullets');
    expect(list?.kind === 'bullets' ? list.items : []).toHaveLength(1);
    expect(releasesFromChangelog(CHANGELOG, 10)).toHaveLength(3);
  });
});

describe('guideSlug', () => {
  it('drops the folder, the order number, and the extension', () => {
    expect(guideSlug('../../docs/guide/03-ports-and-links.md')).toBe('ports-and-links');
    expect(guideSlug('offline.md')).toBe('offline');
  });
});

describe('documentOutline', () => {
  it('is the opening paragraph as plain text and the ## sections in order', () => {
    const outline = documentOutline(
      documentFromMarkdown(
        '# Offline\n\nKeep **working** with no signal.\n\n## Keep a property\n\nText.\n\n### Not a section\n\n## Settle a conflict\n',
      ),
    );
    expect(outline).toEqual({
      summary: 'Keep working with no signal.',
      sections: [
        { slug: 'keep-a-property', title: 'Keep a property' },
        { slug: 'settle-a-conflict', title: 'Settle a conflict' },
      ],
    });
  });

  it('has an empty summary and no sections when the document has neither', () => {
    expect(documentOutline(documentFromMarkdown('# Title\n\n- only\n- a list\n'))).toEqual({
      summary: '',
      sections: [],
    });
  });
});
