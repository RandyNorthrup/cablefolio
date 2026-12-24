// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PHOTO_THUMB_MAX_BYTES, REPORT_EMBED_AT_ONCE } from '../../shared/constants.ts';
import { base64Encode } from '../crypto/base64url.ts';

// Putting pictures into a document (a report, a shared gallery) as data URIs.
//
// The document, the bytes it is made from, and what is made of it next (a PDF,
// a Word file, a ZIP) are all in the Worker's memory at once, and a Worker that
// runs out of memory answers nothing at all. So a document has a budget, and
// what does not fit is left out and counted, which the page then says.
//
// A picture the app stored is a small thumbnail. One a guest sent through the
// plain upload form is stored as it came, up to the photo limit, because a
// Worker cannot scale a picture down. Those go last, so that a dozen of them
// never push out the thumbnails, whoever sent them.

/** A stored picture, by its key in the bucket. */
export interface StoredPicture {
  readonly key: string;
  readonly contentType: string;
}

/** What became of one: drawn, or its bytes are gone, or there was no room left for it. */
export type EmbeddedPicture =
  | { readonly state: 'drawn'; readonly dataUri: string }
  | { readonly state: 'gone' }
  | { readonly state: 'left_out' };

/** The bytes of pictures one document may still take. */
export class EmbedBudget {
  #left: number;

  constructor(bytes: number) {
    this.#left = bytes;
  }

  /** Whether a picture of this size fits; its bytes are spent if it does. */
  take(bytes: number): boolean {
    if (bytes > this.#left) {
      return false;
    }
    this.#left -= bytes;
    return true;
  }
}

/** One picture read, unless it is larger than `sizeLimit` ('later') or than what is left. */
async function embed(
  picture: StoredPicture,
  object: R2ObjectBody | null,
  budget: EmbedBudget,
  sizeLimit: number,
): Promise<EmbeddedPicture | 'later'> {
  if (object === null) {
    return { state: 'gone' };
  }
  const later = object.size > sizeLimit;
  if (later || !budget.take(object.size)) {
    await object.body.cancel();
    return later ? 'later' : { state: 'left_out' };
  }
  const base64 = base64Encode(new Uint8Array(await object.arrayBuffer()));
  return { state: 'drawn', dataUri: `data:${picture.contentType};base64,${base64}` };
}

/**
 * Each picture as a data URI, in the order given, a few read at a time. The
 * small ones are taken first and the large ones with what they leave, so the
 * same pictures are in the document every time it is made.
 */
export async function embedPictures(
  bucket: R2Bucket,
  pictures: readonly StoredPicture[],
  budget: EmbedBudget,
): Promise<EmbeddedPicture[]> {
  const done = new Map<StoredPicture, EmbeddedPicture>();
  let waiting = pictures;
  for (const sizeLimit of [PHOTO_THUMB_MAX_BYTES, Number.POSITIVE_INFINITY]) {
    const large: StoredPicture[] = [];
    for (let at = 0; at < waiting.length; at += REPORT_EMBED_AT_ONCE) {
      const batch = waiting.slice(at, at + REPORT_EMBED_AT_ONCE);
      const objects = await Promise.all(
        batch.map(async (picture) => await bucket.get(picture.key)),
      );
      for (const [index, picture] of batch.entries()) {
        const result = await embed(picture, objects[index] ?? null, budget, sizeLimit);
        if (result === 'later') {
          large.push(picture);
        } else {
          done.set(picture, result);
        }
      }
    }
    waiting = large;
  }
  return pictures.map((picture) => done.get(picture) ?? { state: 'gone' });
}
