// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { base64UrlEncode } from './base64url.ts';
import { sha256Hex } from './hex.ts';

// Minting a bearer secret, in one place. Personal API tokens
// (worker/auth/api-token.ts) and read-only share links
// (worker/db/share-links.ts) are the same shape of thing: random bytes the
// holder keeps, a SHA-256 the database keeps, and the first characters kept
// in the clear so a list and an audit row can name one without naming the
// secret. Both call this rather than each writing the three steps again.

export interface MintedSecret {
  /** The value the holder keeps; shown once and never stored. */
  readonly secret: string;
  /** What the database stores instead, so a copy of it opens nothing. */
  readonly hash: string;
  /** The first characters, for lists and audit entries. */
  readonly prefix: string;
}

export interface SecretShape {
  readonly bytes: number;
  /** Characters kept in the clear, counted from the start of the secret. */
  readonly displayLength: number;
  /** A fixed opening ('pm_' for a token); '' when the secret is bytes alone. */
  readonly label?: string;
}

export async function mintSecret(shape: SecretShape): Promise<MintedSecret> {
  const secret = `${shape.label ?? ''}${base64UrlEncode(crypto.getRandomValues(new Uint8Array(shape.bytes)))}`;
  return { secret, hash: await sha256Hex(secret), prefix: secret.slice(0, shape.displayLength) };
}
