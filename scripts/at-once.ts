// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** How `atOnce` shares out the work. */
export interface AtOnceOptions {
  /** How many are under way at a time. */
  readonly limit: number;
  /** How often one is tried before it counts as failed. */
  readonly tries: number;
}

/**
 * Does `work` for every item, `limit` at a time, and answers the ones that
 * still failed after `tries`. One failure stops nothing: a restore of
 * thousands of files should not start over for one that did not go up.
 */
export async function atOnce<T>(
  items: readonly T[],
  { limit, tries }: AtOnceOptions,
  work: (item: T) => Promise<boolean>,
): Promise<T[]> {
  const waiting = items.values();
  const failed: T[] = [];
  const worker = async () => {
    for (const item of waiting) {
      let done = false;
      for (let attempt = 0; attempt < tries && !done; attempt += 1) {
        done = await work(item);
      }
      if (!done) {
        failed.push(item);
      }
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return failed;
}
