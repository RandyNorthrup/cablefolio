// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { Base32DecodeError, base32Decode, base32Encode } from './base32.ts';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

// RFC 4648 §10 test vectors, with the `=` padding the RFC shows removed.
const RFC_4648_VECTORS: readonly (readonly [text: string, encoded: string])[] = [
  ['', ''],
  ['f', 'MY'],
  ['fo', 'MZXQ'],
  ['foo', 'MZXW6'],
  ['foob', 'MZXW6YQ'],
  ['fooba', 'MZXW6YTB'],
  ['foobar', 'MZXW6YTBOI'],
];

describe('base32', () => {
  it('encodes the RFC 4648 vectors without padding', () => {
    for (const [text, encoded] of RFC_4648_VECTORS) {
      expect(base32Encode(utf8(text))).toBe(encoded);
    }
  });

  it('decodes the RFC 4648 vectors', () => {
    for (const [text, encoded] of RFC_4648_VECTORS) {
      expect(new TextDecoder().decode(base32Decode(encoded))).toBe(text);
    }
  });

  it('round-trips random bytes of every remainder length', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 33, 64]) {
      const bytes = crypto.getRandomValues(new Uint8Array(length));
      const encoded = base32Encode(bytes);
      expect(encoded).toMatch(/^[A-Z2-7]*$/u);
      expect(encoded).toHaveLength(Math.ceil((length * 8) / 5));
      expect(base32Decode(encoded)).toEqual(bytes);
    }
  });

  it('round-trips every byte value', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
  });

  it('accepts lowercase, spaces, and trailing padding when decoding', () => {
    expect(base32Decode('mzxw6ytboi')).toEqual(utf8('foobar'));
    expect(base32Decode('MZXW 6YTB OI')).toEqual(utf8('foobar'));
    expect(base32Decode('MZXW6===')).toEqual(utf8('foo'));
    expect(base32Decode('mzxw 6ytb=')).toEqual(utf8('fooba'));
  });

  it('rejects characters outside the alphabet with a typed error', () => {
    expect(() => base32Decode('MZXW6YTB0I')).toThrow(Base32DecodeError);
    expect(() => base32Decode('MZXW6YTB0I')).toThrow('"0" is not base32');
    expect(() => base32Decode('MZXW1')).toThrow(Base32DecodeError);
    expect(() => base32Decode('MZXW-6YTB')).toThrow('"-" is not base32');
    expect(() => base32Decode('MZ=XW6YTB')).toThrow('"=" is not base32');
    expect(() => base32Decode('MZXW\t6YTB')).toThrow(Base32DecodeError);
  });

  it('rejects lengths no byte string encodes to', () => {
    for (const bad of ['M', 'MZX', 'MZXW6Y', 'MZXW6YTBO']) {
      expect(() => base32Decode(bad)).toThrow(Base32DecodeError);
      expect(() => base32Decode(bad)).toThrow('length');
    }
  });

  it('rejects non-zero padding bits so each value has one encoding', () => {
    // "f" is 01100110: "M" (01100) then "Y" (110 + two zero bits). "MZ" has
    // the same first byte but its last two bits are 01, so it is not canonical.
    expect(base32Decode('MY')).toEqual(utf8('f'));
    expect(() => base32Decode('MZ')).toThrow(Base32DecodeError);
    expect(() => base32Decode('MZ')).toThrow('padding bits');
  });

  it('names the error type for callers that catch it', () => {
    let caught: unknown;
    try {
      base32Decode('!');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Base32DecodeError);
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Base32DecodeError).name).toBe('Base32DecodeError');
  });
});
