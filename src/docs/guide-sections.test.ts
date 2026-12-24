// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { GUIDE_SECTIONS } from './guide-sections.ts';
import { GUIDE } from './guide.ts';

// Every "More in the user guide" link a page's help ends with lands on a
// guide page and a section of it that exist in the guide as built.

const SECTION_LINK = /^\/help\/(?<page>[\w-]+)#(?<section>[\w-]+)$/u;

describe('GUIDE_SECTIONS', () => {
  it('names only pages and sections the guide has', () => {
    const missing = Object.values(GUIDE_SECTIONS).filter((href) => {
      const match = SECTION_LINK.exec(href);
      const page = GUIDE.find((each) => each.slug === match?.groups?.['page']);
      return !page?.sections.some((section) => section.slug === match?.groups?.['section']);
    });
    expect(missing).toEqual([]);
    // A link to a section the guide does not have would be caught.
    expect(GUIDE.some((page) => page.sections.some((section) => section.slug === 'no-such'))).toBe(
      false,
    );
  });
});
