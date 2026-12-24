// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// base32 (RFC 4648 §6) without padding. Encoding is uppercase, the form
// authenticator apps expect inside an otpauth URI. Decoding accepts either
// case and ignores spaces and trailing `=` padding, so a secret or recovery
// code typed from a screen still parses; anything else outside the alphabet
// is rejected with a Base32DecodeError rather than skipped. The decoder is
// canonical: a length that no byte string encodes to, or non-zero bits after
// the last byte, are errors too, so exactly one text decodes to each value.
//
// Implemented over plain bit shifting (no `btoa`, which has no base32 form)
// so the same module runs in workerd and in Node 24.

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BITS_PER_CHAR = 5;
const BITS_PER_BYTE = 8;
const CHAR_MASK = 0x1f;
const BYTE_MASK = 0xff;
const TRAILING_PADDING = /=+$/u;

/** Thrown when text is not canonical base32. The message names the problem. */
export class Base32DecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Base32DecodeError';
  }
}

/** Bits still waiting in `buffer` are the low `bits` bits; drop everything above them. */
function lowBits(buffer: number, bits: number): number {
  return buffer & ((1 << bits) - 1);
}

/** Uppercase base32 without padding; the empty input encodes to the empty string. */
export function base32Encode(bytes: Uint8Array): string {
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << BITS_PER_BYTE) | byte;
    bits += BITS_PER_BYTE;
    while (bits >= BITS_PER_CHAR) {
      bits -= BITS_PER_CHAR;
      output += BASE32_ALPHABET.charAt((buffer >>> bits) & CHAR_MASK);
      buffer = lowBits(buffer, bits);
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET.charAt((buffer << (BITS_PER_CHAR - bits)) & CHAR_MASK);
  }
  return output;
}

/**
 * Decode base32 in either case, ignoring spaces and trailing `=` padding.
 * Throws Base32DecodeError on any other character, on a length no byte
 * string produces, and on non-zero bits left over after the last byte.
 */
export function base32Decode(text: string): Uint8Array {
  const cleaned = text.replaceAll(' ', '').replace(TRAILING_PADDING, '').toUpperCase();
  const output: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of cleaned) {
    const value = BASE32_ALPHABET.indexOf(char);
    if (value === -1) {
      throw new Base32DecodeError(`Character ${JSON.stringify(char)} is not base32`);
    }
    buffer = (buffer << BITS_PER_CHAR) | value;
    bits += BITS_PER_CHAR;
    if (bits >= BITS_PER_BYTE) {
      bits -= BITS_PER_BYTE;
      output.push((buffer >>> bits) & BYTE_MASK);
      buffer = lowBits(buffer, bits);
    }
  }
  // A length no byte string encodes to (1, 3, or 6 characters over a whole
  // group of 8) leaves at least one full character of bits unused.
  if (bits >= BITS_PER_CHAR) {
    throw new Base32DecodeError(`Input length ${String(cleaned.length)} is not valid base32`);
  }
  if (buffer !== 0) {
    throw new Base32DecodeError('Input has non-zero padding bits');
  }
  return Uint8Array.from(output);
}
