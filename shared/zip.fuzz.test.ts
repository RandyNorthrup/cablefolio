// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { zipFixture } from './zip-fixture.ts';
import { bytesSource, openZip, readZipStored, ZIP_LIMITS, ZipError } from './zip.ts';

// The ZIP reader takes files from strangers. Whatever the bytes are, it
// answers with entries or with a ZipError: never another kind of error, and
// never more bytes than an entry said it holds.

/** Small enough to run many, big enough to cross a few entries. */
const NAMES = ['a.csv', 'folder/b.txt', 'c.json'] as const;

/** Reads everything an archive offers; the outcome is what matters, not the text. */
async function drain(bytes: Uint8Array): Promise<void> {
  const archive = await openZip(bytesSource(bytes));
  for (const entry of archive.entries) {
    const data = await archive.read(entry);
    expect(data.length).toBe(entry.size);
    expect(entry.name).not.toMatch(/(?:^|\/)\.\.(?:\/|$)|^\/|^[A-Za-z]:/u);
  }
  expect(archive.entries.length).toBeLessThanOrEqual(ZIP_LIMITS.maxEntries);
}

/** What reading them came to: the archive read whole, or refused as a ZipError. Anything else throws. */
async function outcome(run: () => Promise<void> | void): Promise<'read' | 'refused'> {
  try {
    await run();
    return 'read';
  } catch (error) {
    if (error instanceof ZipError) {
      return 'refused';
    }
    throw error;
  }
}

describe('a ZIP from outside, fuzzed', () => {
  it('refuses random bytes with a ZipError', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 400 }), async (bytes) => {
        const opened = outcome(async () => {
          await drain(bytes);
        });
        expect(await opened).toBe('refused');
        const stored = outcome(() => {
          readZipStored(bytes);
        });
        expect(await stored).toBe('refused');
      }),
    );
  });

  it('refuses or reads an archive with bytes overwritten, and never crashes', async () => {
    const good = await zipFixture(
      NAMES.map((name, index) => ({ name, data: `${name}\n`.repeat(20), deflate: index !== 1 })),
    );
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(good.length - 1), fc.integer({ min: 0, max: 255 })), {
          minLength: 1,
          maxLength: 6,
        }),
        async (patches) => {
          const bytes = new Uint8Array(good);
          for (const [at, value] of patches) {
            bytes[at] = value;
          }
          const opened = outcome(async () => {
            await drain(bytes);
          });
          expect(['read', 'refused']).toContain(await opened);
        },
      ),
      {
        numRuns: 500,
        // An entry that inflates past its size, from data that is broken after that point too.
        examples: [
          [
            [
              [44, 80],
              [416, 13],
            ],
          ],
        ],
      },
    );
  });

  it('refuses or reads an archive cut short anywhere', async () => {
    const good = await zipFixture(NAMES.map((name) => ({ name, data: name })));
    await fc.assert(
      fc.property(fc.nat(good.length), async (length) => {
        const opened = outcome(async () => {
          await drain(good.slice(0, length));
        });
        expect(await opened).toBe(length === good.length ? 'read' : 'refused');
      }),
    );
  });
});
