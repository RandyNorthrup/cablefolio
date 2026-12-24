// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY } from '../../src/theme/theme.ts';
import { THEME_BOOT_SCRIPT, themeBootHash } from '../theme-boot.ts';
import {
  documentText,
  faqsFromMarkdown,
  fillSiteDocument,
  FORMER_NAME,
  howTos,
  readDocument,
} from './documents.ts';

describe('fillSiteDocument', () => {
  it('names the product Cablefolio through either name placeholder, and fills constants as the app does', () => {
    const filled = fillSiteDocument(
      '{{APP_NAME}} keeps {{RECYCLE_BIN_RETENTION_DAYS}} days; {{PRODUCT_NAME}} too.',
    );
    expect(filled).toBe('Cablefolio keeps 30 days; Cablefolio too.');
  });

  it('replaces the former name in a document written before the placeholder, even across a line break', () => {
    expect(fillSiteDocument(`${FORMER_NAME} is a tree.\nThe Project\nMap name leads home.`)).toBe(
      'Cablefolio is a tree.\nThe Cablefolio name leads home.',
    );
  });

  it('fills the site’s own facts and still refuses a name that is not a value', () => {
    expect(fillSiteDocument('Write to {{SUPPORT_EMAIL}} within {{TRIAL_DAYS}} days.')).toBe(
      'Write to support@cablefolio.com within 14 days.',
    );
    expect(() => fillSiteDocument('{{NOT_A_CONSTANT}}')).toThrow(/NOT_A_CONSTANT/u);
  });
});

const SOURCE = `# Offline

Project Map keeps working with no signal.

## Keep a property on this device

1. Open the property.
2. Press **Keep offline**.

## Watch the queue

- A line says how many.
- It sends itself.

## Settle a conflict

1. Compare the two.
2. Choose one.
3. Done.

Then a paragraph.

1. A second list in the same section.
2. Not a second how-to.
`;

describe('readDocument', () => {
  it('reads a guide file as the app does: slug, title, summary, and sections', () => {
    const document = readDocument('docs/guide/11-offline.md', SOURCE);
    expect(document.slug).toBe('offline');
    expect(document.title).toBe('Offline');
    expect(document.summary).toBe('Cablefolio keeps working with no signal.');
    expect(document.sections.map((section) => section.slug)).toEqual([
      'keep-a-property-on-this-device',
      'watch-the-queue',
      'settle-a-conflict',
    ]);
  });
});

describe('howTos', () => {
  it('makes a how-to of each section whose body is numbered steps, the first list only', () => {
    const steps = howTos(readDocument('docs/guide/11-offline.md', SOURCE).blocks);
    expect(steps).toEqual([
      {
        name: 'Keep a property on this device',
        anchor: 'keep-a-property-on-this-device',
        steps: ['Open the property.', 'Press Keep offline.'],
      },
      {
        name: 'Settle a conflict',
        anchor: 'settle-a-conflict',
        steps: ['Compare the two.', 'Choose one.', 'Done.'],
      },
    ]);
  });
});

describe('documentText', () => {
  it('is the document as plain words', () => {
    const text = documentText(readDocument('docs/guide/11-offline.md', SOURCE).blocks);
    expect(text).toContain('Press Keep offline.');
    expect(text).not.toContain('**');
  });
});

describe('faqsFromMarkdown', () => {
  it('reads each ## question and the Markdown under it', () => {
    const faqs = faqsFromMarkdown(
      '# FAQ\n\nIntro.\n\n## Is it {{APP_NAME}}?\n\nYes.\n\nReally.\n\n## Offline?\n\nYes, offline.\n',
    );
    expect(faqs).toEqual([
      { question: 'Is it Cablefolio?', answer: 'Yes.\n\nReally.' },
      { question: 'Offline?', answer: 'Yes, offline.' },
    ]);
  });
});

describe('the inline theme script', () => {
  it('reads the key the app’s theme module stores the choice under', () => {
    expect(THEME_BOOT_SCRIPT).toContain(`localStorage.getItem('${THEME_STORAGE_KEY}')`);
  });

  it('is allowed by a sha256 source of its exact text', async () => {
    const hash = await themeBootHash();
    expect(hash).toMatch(/^'sha256-[A-Za-z0-9+/]{43}='$/u);
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`${THEME_BOOT_SCRIPT} `),
    );
    expect(hash).not.toBe(`'sha256-${Buffer.from(digest).toString('base64')}'`);
  });
});
