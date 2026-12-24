// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { vi } from 'vitest';

// jsdom has no Web NFC, so every test that writes or reads a tag stubs the
// same `NDEFReader`: one fake, so the tests agree about what Chrome on Android
// looks like. `tap` holds a tag to the "phone": it dispatches the `reading`
// event a real reader fires, with the tag's serial and records.

/** A record as Web NFC hands it over when a tag is read. */
interface FakeRecord {
  readonly recordType: string;
  readonly data: DataView;
}

/** A URL or text record, encoded the way a reader delivers it. */
export function record(recordType: 'url' | 'text', text: string): FakeRecord {
  return { recordType, data: new DataView(new TextEncoder().encode(text).buffer) };
}

/** A call that succeeds once the tag is near, which in a test is at once; it takes what Web NFC takes. */
async function done(..._args: readonly unknown[]): Promise<void> {
  await Promise.resolve();
}

export class FakeNdefReader extends EventTarget {
  /** The reader the code under test made last. */
  static last: FakeNdefReader | null = null;

  readonly scan = vi.fn(done);

  readonly write = vi.fn(done);

  readonly makeReadOnly = vi.fn(done);

  constructor() {
    super();
    FakeNdefReader.last = this;
  }
}

/** A browser with Web NFC; returns nothing, read the reader from `FakeNdefReader.last`. */
export function stubNfc(): void {
  FakeNdefReader.last = null;
  vi.stubGlobal('NDEFReader', FakeNdefReader);
}

/** Hold a tag to the phone: the reader fires `reading` with its serial and records. */
export function tap(
  reader: EventTarget,
  serialNumber: string,
  records: readonly FakeRecord[],
): void {
  const event = new Event('reading');
  Object.assign(event, { serialNumber, message: { records } });
  reader.dispatchEvent(event);
}
