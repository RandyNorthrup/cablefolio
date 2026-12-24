// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { base64UrlDecode, base64UrlEncode } from './base64url.ts';

describe('base64url', () => {
  it('round-trips every byte value', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    const encoded = base64UrlEncode(bytes);
    expect(encoded).not.toMatch(/[+/=]/u);
    expect(base64UrlDecode(encoded)).toEqual(bytes);
  });

  it('encodes without padding and decodes every remainder length', () => {
    for (const length of [0, 1, 2, 3, 4, 5]) {
      const bytes = Uint8Array.from({ length }, (_, index) => index * 7);
      const encoded = base64UrlEncode(bytes);
      expect(encoded.endsWith('=')).toBe(false);
      expect(base64UrlDecode(encoded)).toEqual(bytes);
    }
  });

  it('matches a known vector', () => {
    // "hello" → aGVsbG8 (standard base64 aGVsbG8=)
    expect(base64UrlEncode(new TextEncoder().encode('hello'))).toBe('aGVsbG8');
    expect(new TextDecoder().decode(base64UrlDecode('aGVsbG8'))).toBe('hello');
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => base64UrlDecode('aGVs+bG8')).toThrow('not base64url');
    expect(() => base64UrlDecode('aGVsbG8=')).toThrow('not base64url');
  });
});
