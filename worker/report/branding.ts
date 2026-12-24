// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { imageContentTypeOf, imageDataUri, imageKey } from '../photos/image-keys.ts';
import type { PhotoContentType } from '../../shared/schemas/photo.ts';

// The report logo's bytes: where they sit in the photos bucket, what type a key
// says they are, and the data URI the report's own page embeds them as (its
// Content-Security-Policy allows `data:` images and nothing fetched). The
// bucket-key shape itself is `worker/photos/image-keys.ts`, shared with the
// preset pictures, so there is one place that knows how such a key is written
// and read.

/** Where the logo's bytes sit; a fresh key per upload. */
const LOGO_PREFIX = 'branding/logo';
/** What the logo is called in a refusal. */
const LOGO = 'The logo';

/** A fresh key for the organization's logo of this type, so a new upload never overwrites the old bytes in flight. */
export function logoKey(organizationId: string, contentType: PhotoContentType): string {
  return imageKey(organizationId, LOGO_PREFIX, contentType);
}

/** The type a logo key was written with; a key of another shape is not a logo. */
export function logoContentType(key: string): PhotoContentType {
  return imageContentTypeOf(key, LOGO);
}

/** The logo as a data URI for the report's own page, or '' without one (or with its bytes gone). */
export async function logoDataUri(bucket: R2Bucket, key: string | null): Promise<string> {
  return await imageDataUri(bucket, key, LOGO);
}
