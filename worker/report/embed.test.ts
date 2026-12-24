// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { PHOTO_THUMB_MAX_BYTES, REPORT_EMBED_AT_ONCE } from '../../shared/constants.ts';
import { EmbedBudget, embedPictures, type StoredPicture } from './embed.ts';

// Pictures put into a document within its memory budget: the thumbnails first,
// a guest's full-size photo only with what they leave, and what did not fit
// told apart from what is gone.

const THUMB = 3;
const LARGE = PHOTO_THUMB_MAX_BYTES + 1;

/** A bucket of objects by key and size; it keeps what was read and the most asked for at once. */
function bucketOf(sizes: Readonly<Record<string, number>>) {
  const read: string[] = [];
  const canceled: string[] = [];
  let open = 0;
  let most = 0;
  const bucket = {
    get: async (key: string) => {
      open += 1;
      most = Math.max(most, open);
      await Promise.resolve();
      open -= 1;
      const size = sizes[key];
      return size === undefined
        ? null
        : {
            size,
            body: {
              cancel: async () => {
                canceled.push(key);
                await Promise.resolve();
              },
            },
            arrayBuffer: async () => {
              read.push(key);
              return await Promise.resolve(new ArrayBuffer(size));
            },
          };
    },
  } as unknown as R2Bucket;
  return { bucket, read, canceled, most: () => most };
}

function picture(key: string): StoredPicture {
  return { key, contentType: 'image/jpeg' };
}

describe('embedPictures', () => {
  it('draws each picture as a data URI, in the order given, and says whose bytes are gone', async () => {
    const { bucket } = bucketOf({ a: THUMB, c: THUMB });
    const embedded = await embedPictures(
      bucket,
      [picture('a'), picture('b'), picture('c')],
      new EmbedBudget(PHOTO_THUMB_MAX_BYTES),
    );
    expect(embedded).toEqual([
      { state: 'drawn', dataUri: 'data:image/jpeg;base64,AAAA' },
      { state: 'gone' },
      { state: 'drawn', dataUri: 'data:image/jpeg;base64,AAAA' },
    ]);
  });

  it('gives the thumbnails their room before a full-size photo, wherever it stands', async () => {
    const { bucket, read, canceled } = bucketOf({ guest: LARGE, a: THUMB, b: THUMB });
    const embedded = await embedPictures(
      bucket,
      [picture('guest'), picture('a'), picture('b')],
      new EmbedBudget(LARGE + THUMB),
    );
    expect(embedded.map((entry) => entry.state)).toEqual(['left_out', 'drawn', 'drawn']);
    // The one left out is never read into memory, either time it was looked at.
    expect(read).toEqual(['a', 'b']);
    expect(canceled).toEqual(['guest', 'guest']);
  });

  it('draws a full-size photo while there is room for it', async () => {
    const { bucket } = bucketOf({ guest: LARGE, a: THUMB });
    const embedded = await embedPictures(
      bucket,
      [picture('guest'), picture('a')],
      new EmbedBudget(LARGE + THUMB),
    );
    expect(embedded.map((entry) => entry.state)).toEqual(['drawn', 'drawn']);
  });

  it('shares one budget between the calls that are given it', async () => {
    const { bucket } = bucketOf({ a: THUMB, b: THUMB });
    const budget = new EmbedBudget(THUMB);
    const [first] = await embedPictures(bucket, [picture('a')], budget);
    const [second] = await embedPictures(bucket, [picture('b')], budget);
    expect([first?.state, second?.state]).toEqual(['drawn', 'left_out']);
  });

  it('asks for a few at a time', async () => {
    const keys = Array.from(
      { length: REPORT_EMBED_AT_ONCE * 2 + 1 },
      (_, index) => `k${String(index)}`,
    );
    const { bucket, most } = bucketOf(Object.fromEntries(keys.map((key) => [key, THUMB])));
    const embedded = await embedPictures(
      bucket,
      keys.map((key) => picture(key)),
      new EmbedBudget(PHOTO_THUMB_MAX_BYTES),
    );
    expect(embedded.every((entry) => entry.state === 'drawn')).toBe(true);
    expect(most()).toBe(REPORT_EMBED_AT_ONCE);
  });
});
