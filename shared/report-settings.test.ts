// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  EVERY_SECTION,
  parseSections,
  REPORT_SECTIONS,
  sectionDefaults,
  sectionsFor,
  sectionsOn,
  sectionsQuery,
} from './report-settings.ts';

// Report sections: the stored defaults read as a full set with an absent key
// on, a download's own choice replacing them, the query written and read back,
// and a name that is not a section refused.

describe('sectionDefaults / sectionsFor', () => {
  it('reads an absent key as on and a stored false as off', () => {
    const set = sectionDefaults({ notes: false, photos: true });
    expect(set.notes).toBe(false);
    expect(set.photos).toBe(true);
    expect(set.topology).toBe(true);
    expect(Object.keys(set)).toHaveLength(REPORT_SECTIONS.length);
  });

  it('lets a download choose its own sections, and falls back to the defaults for none', () => {
    const defaults = sectionDefaults({ notes: false });
    expect(sectionsFor(defaults, null)).toBe(defaults);
    expect(sectionsFor(defaults, [])).toBe(defaults);
    const chosen = sectionsFor(defaults, ['notes', 'contacts']);
    expect(chosen.notes).toBe(true);
    expect(chosen.contacts).toBe(true);
    expect(chosen.photos).toBe(false);
    expect(sectionsOn(chosen)).toEqual(['contacts', 'notes']);
  });
});

describe('parseSections / sectionsQuery', () => {
  it('round-trips a choice through the query string and refuses a name that is not a section', () => {
    expect(parseSections()).toBeNull();
    expect(parseSections('')).toEqual([]);
    expect(parseSections('photos, notes ,photos')).toEqual(['photos', 'notes']);
    expect(sectionsQuery(['photos', 'notes'])).toBe('sections=photos%2Cnotes');
    expect(sectionsQuery(null)).toBe('');
    expect(() => parseSections('photos,secrets')).toThrow('No such report section: secrets');
    expect(sectionsOn(EVERY_SECTION)).toEqual([...REPORT_SECTIONS]);
  });
});
