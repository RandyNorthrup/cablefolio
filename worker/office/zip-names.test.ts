// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { FILES_ZIP_NAME_MAX_LENGTH } from '../../shared/constants.ts';
import { ArchiveNames, safeSegment } from './zip-names.ts';

// Names inside a property's zip: safe on every file system the archive may be
// opened on, bounded with the extension kept, and unique in their folder
// ignoring case — folders and files alike.

describe('safeSegment', () => {
  it('takes out separators and characters Windows refuses, and trims dots and spaces', () => {
    expect(safeSegment('Rack A/B: "front"?', 'Rack')).toBe('Rack A B front');
    expect(safeSegment('..\\secret\u0000.', 'File')).toBe('secret');
    expect(safeSegment(' '.repeat(3), 'Room')).toBe('Room');
    expect(safeSegment('...', 'Room')).toBe('Room');
  });

  it('keeps a file’s extension, lower-cased, through the cut, and guards device names', () => {
    const long = `${'x'.repeat(FILES_ZIP_NAME_MAX_LENGTH * 2)}.PDF`;
    const cut = safeSegment(long, 'File', true);
    expect(cut.length).toBe(FILES_ZIP_NAME_MAX_LENGTH);
    expect(cut.endsWith('.pdf')).toBe(true);
    expect(safeSegment('CON', 'Room')).toBe('CON_');
    expect(safeSegment('lpt1.txt', 'File', true)).toBe('lpt1_.txt');
    expect(safeSegment('.jpg', 'File', true)).toBe('File.jpg');
    expect(safeSegment('Console', 'Room')).toBe('Console');
  });
});

describe('ArchiveNames', () => {
  it('folders each node under its parents, once, with sibling names made unique', () => {
    const names = new ArchiveNames();
    const closet = { type: 'room' as const, id: 'r1', name: 'Closet' };
    const rack = { type: 'rack' as const, id: 'k1', name: 'Rack A' };
    expect(names.folderOf([closet, rack])).toBe('Closet/Rack A/');
    expect(names.folderOf([closet])).toBe('Closet/');
    // Another room of the same name, ignoring case, is a folder of its own.
    expect(names.folderOf([{ type: 'room', id: 'r2', name: 'CLOSET' }])).toBe('CLOSET (2)/');
    expect(names.folderOf([closet, { type: 'item', id: 'i1', name: '' }])).toBe('Closet/Device/');
    expect(names.folderOf([])).toBe('');
  });

  it('gives each file a name of its own in its folder, and keeps the reserved one free', () => {
    const names = new ArchiveNames();
    expect(names.reserve('Contents.csv')).toBe('Contents.csv');
    expect(names.fileIn('', 'contents.CSV', 'File')).toBe('contents (2).csv');
    expect(names.fileIn('Closet/', 'Photo 2026-10-01.jpg', 'Photo')).toBe(
      'Closet/Photo 2026-10-01.jpg',
    );
    expect(names.fileIn('Closet/', 'photo 2026-10-01.JPG', 'Photo')).toBe(
      'Closet/photo 2026-10-01 (2).jpg',
    );
    expect(names.fileIn('Office/', 'Photo 2026-10-01.jpg', 'Photo')).toBe(
      'Office/Photo 2026-10-01.jpg',
    );
    // A file never takes a folder's name, nor a folder a file's.
    const room = { type: 'room' as const, id: 'r9', name: 'Panel' };
    expect(names.fileIn('', 'Panel', 'File')).toBe('Panel');
    expect(names.folderOf([room])).toBe('Panel (2)/');
  });
});
