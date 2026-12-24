// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { cableIdKey, nextCableId, resolveCableId } from './cable-id.ts';

// The cable-ID scheme: a running "CBL-NNNN" that steps past the highest
// generated ID already in the property, and leaves a typed ID as it is.

describe('nextCableId', () => {
  it('starts at CBL-0001 in an empty property', () => {
    expect(nextCableId([])).toBe('CBL-0001');
  });

  it('steps one past the highest generated number, whatever the order', () => {
    expect(nextCableId(['CBL-0001', 'CBL-0007', 'CBL-0003'])).toBe('CBL-0008');
  });

  it('ignores IDs a person typed that do not follow the scheme', () => {
    expect(nextCableId(['D-07', 'jack-12', 'CBL-0002'])).toBe('CBL-0003');
    expect(nextCableId(['D-07', 'jack-12'])).toBe('CBL-0001');
  });

  it('pads to four digits and keeps counting past them', () => {
    expect(nextCableId(['CBL-9999'])).toBe('CBL-10000');
  });
});

describe('resolveCableId', () => {
  it('keeps a typed ID, trimmed', () => {
    expect(resolveCableId('  Jack-12  ', ['CBL-0001'])).toBe('Jack-12');
  });

  it('generates one clear of the existing IDs when blank', () => {
    expect(resolveCableId('', ['CBL-0001', 'CBL-0002'])).toBe('CBL-0003');
    expect(resolveCableId(' '.repeat(3), [])).toBe('CBL-0001');
  });
});

describe('cableIdKey', () => {
  it('reads a tester’s own spelling of a generated ID as the same key', () => {
    const key = cableIdKey('CBL-0007');
    expect(cableIdKey('cbl 7')).toBe(key);
    expect(cableIdKey('CBL7')).toBe(key);
    expect(cableIdKey(' Cbl_007 ')).toBe(key);
    expect(cableIdKey('CBL-0070')).not.toBe(key);
    expect(cableIdKey('CBL-0008')).not.toBe(key);
  });

  it('keeps digit groups apart, so a different number never collides', () => {
    expect(cableIdKey('1-10')).not.toBe(cableIdKey('11-0'));
    expect(cableIdKey('D-101')).toBe(cableIdKey('D101'));
    expect(cableIdKey('D1-01')).not.toBe(cableIdKey('D101'));
    expect(cableIdKey('000')).toBe(cableIdKey('0'));
    expect(cableIdKey('12345678901234567890123')).toBe('12345678901234567890123');
  });
});
