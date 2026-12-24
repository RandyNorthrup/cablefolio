// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

const HEX_RADIX = 16;
const HEX_BYTE_WIDTH = 2;

/** Lower-case hex, two characters a byte: how digests and signatures are written. */
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(HEX_RADIX).padStart(HEX_BYTE_WIDTH, '0')).join(
    '',
  );
}

/** SHA-256 of a text, as hex: how tokens are stored so a leaked table signs nothing in. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(digest));
}

/** SHA-256 of bytes, as hex: how a backup part's digest is signed for S3 and kept in the manifest. */
export async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}
