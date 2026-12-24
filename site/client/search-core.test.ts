// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { queryWords, searchEntries } from './search-core.ts';
import type { SearchEntry } from '../src/files.ts';

const entry = (title: string, description = '', text = ''): SearchEntry => ({
  title,
  url: `/${title.toLowerCase().replaceAll(' ', '-')}/`,
  group: 'Help center',
  description,
  text,
});

const ENTRIES = [
  entry('Offline', 'Work with no signal', 'keep a property on this device and sync'),
  entry('How offline sync works', 'The queue and conflicts', 'sync order'),
  entry('Labels', 'Print labels', 'QR codes, NFC tags, and offline reading'),
  entry('Pricing', 'Plans', 'Starter Pro Business'),
];

describe('searchEntries', () => {
  it('finds entries holding every word, the title counting most', () => {
    expect(searchEntries(ENTRIES, 'offline').map((found) => found.title)).toEqual([
      'Offline',
      'How offline sync works',
      'Labels',
    ]);
    expect(searchEntries(ENTRIES, 'offline sync').map((found) => found.title)).toEqual([
      'How offline sync works',
      'Offline',
    ]);
  });

  it('finds nothing for words nothing holds, or for words too short to mean anything', () => {
    expect(searchEntries(ENTRIES, 'zzqx')).toEqual([]);
    expect(searchEntries(ENTRIES, 'a')).toEqual([]);
    expect(queryWords('Off-line, SYNC!')).toEqual(['off', 'line', 'sync']);
  });
});
