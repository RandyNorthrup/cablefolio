// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// NFC tags through Web NFC, and nothing more.
//
// Chrome on Android is the only browser with `NDEFReader`: Safari, Firefox,
// Samsung Internet, and every desktop browser lack it, and a phone with no
// NFC hardware has the class but rejects every call. So the caller asks
// `nfcSupported()` before offering anything, and every failure comes back as
// words the sheet can show rather than as silence.
//
// A tag carries the node's page URL as its first record — the URL its QR
// label carries — so an iPhone, which reads the first URI record of a tag in
// the background without any app, opens the same page. A second, text record
// may carry the short ID for a third-party reader app. Nothing secret, and
// nothing about the device, is ever written to a tag.
//
// Every call that touches a tag must come from a tap: Chrome refuses scan,
// write, and makeReadOnly outside a user gesture.

/** What a Web NFC record looks like when it is read. */
interface NdefRecordLike {
  readonly recordType: string;
  readonly data?: DataView | null;
  readonly encoding?: string | null;
}

/** A record to write: a URL or a text, as Web NFC takes them. */
interface NdefRecordInit {
  readonly recordType: 'url' | 'text';
  readonly data: string;
}

export interface NdefMessageInit {
  readonly records: readonly NdefRecordInit[];
}

interface ScanOptions {
  readonly signal?: AbortSignal;
}

interface WriteOptions extends ScanOptions {
  /** False refuses a tag that already holds NDEF data, so nothing is replaced unseen. */
  readonly overwrite?: boolean;
}

/** The slice of `NDEFReader` this app uses. */
export interface NdefReaderLike extends EventTarget {
  scan: (options?: ScanOptions) => Promise<void>;
  write: (message: NdefMessageInit, options?: WriteOptions) => Promise<void>;
  /** Permanent: Chrome 100 and later only. */
  makeReadOnly?: (options?: ScanOptions) => Promise<void>;
}

type NdefReaderConstructor = new () => NdefReaderLike;

/** A value that can be called with `new` to make a reader; Web NFC's class is one. */
function isReaderClass(value: unknown): value is NdefReaderConstructor {
  return typeof value === 'function';
}

/**
 * The DOM library does not describe Web NFC, because only one engine ships
 * it, so the class is looked for by name on `window`: asked for, not assumed.
 */
function readerClass(): NdefReaderConstructor | undefined {
  if (!('NDEFReader' in window)) {
    return undefined;
  }
  const found: unknown = window.NDEFReader;
  return isReaderClass(found) ? found : undefined;
}

/** Whether this browser can read and write NFC tags at all. */
export function nfcSupported(): boolean {
  return readerClass() !== undefined;
}

/** A reader, or null where the browser has none. */
export function createNfcReader(): NdefReaderLike | null {
  const Reader = readerClass();
  return Reader === undefined ? null : new Reader();
}

/** Whether a tag can be locked for good from this browser (Chrome 100 and later). */
export function lockSupported(reader: NdefReaderLike): boolean {
  return typeof reader.makeReadOnly === 'function';
}

/**
 * The message a node's tag carries: its page URL first, because an iPhone
 * opens the first URI record it finds, then the short ID as text when the
 * node has one.
 */
export function nodeTagMessage(url: string, shortId: string): NdefMessageInit {
  const text = shortId.trim();
  return {
    records: [
      { recordType: 'url', data: url },
      ...(text === '' ? [] : [{ recordType: 'text' as const, data: text }]),
    ],
  };
}

/** What a tag held when it was read. */
export interface TagReading {
  /** The tag's own serial number (its UID), hex pairs joined by colons; '' when none was given. */
  readonly serialNumber: string;
  /** The first URL record, or null when the tag holds none. */
  readonly url: string | null;
  /** The first text record, or null. */
  readonly text: string | null;
  /** How many records the tag held: zero for a blank tag. */
  readonly records: number;
}

function recordText(record: NdefRecordLike): string | null {
  if (record.data === null || record.data === undefined) {
    return null;
  }
  try {
    return new TextDecoder(record.encoding ?? 'utf8').decode(record.data);
  } catch {
    // An encoding the decoder does not know: the record is not readable text.
    return null;
  }
}

function isRecordList(value: unknown): value is readonly NdefRecordLike[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        'recordType' in entry &&
        typeof entry.recordType === 'string',
    )
  );
}

/** The tag a `reading` event describes, or null for an event that is not one. */
export function tagReading(event: Event): TagReading | null {
  if (!('serialNumber' in event) || !('message' in event)) {
    return null;
  }
  const { serialNumber, message } = event;
  const records: unknown =
    typeof message === 'object' && message !== null && 'records' in message
      ? message.records
      : null;
  if (!isRecordList(records)) {
    return null;
  }
  const first = (type: string) => {
    const record = records.find((entry) => entry.recordType === type);
    return record === undefined ? null : recordText(record);
  };
  return {
    serialNumber: typeof serialNumber === 'string' ? serialNumber : '',
    url: first('url') ?? first('absolute-url'),
    text: first('text'),
    records: records.length,
  };
}

/**
 * Start listening (call from a tap) and answer with the first tag held to the
 * phone. Listening goes on until `signal` aborts, so a write that follows can
 * still learn the tag's serial from the readings it makes; `onEach` sees
 * every reading, the first included.
 */
export async function nextTag(
  reader: NdefReaderLike,
  signal: AbortSignal,
  onEach: (tag: TagReading) => void,
): Promise<TagReading> {
  const first = new Promise<TagReading>((resolve, reject) => {
    const onReading = (event: Event) => {
      const tag = tagReading(event);
      if (tag !== null) {
        onEach(tag);
        resolve(tag);
      }
    };
    const onUnreadable = () => {
      reject(new DOMException('The tag could not be read', 'NotReadableError'));
    };
    reader.addEventListener('reading', onReading);
    reader.addEventListener('readingerror', onUnreadable);
    signal.addEventListener(
      'abort',
      () => {
        reader.removeEventListener('reading', onReading);
        reader.removeEventListener('readingerror', onUnreadable);
        reject(new DOMException('Stopped', 'AbortError'));
      },
      { once: true },
    );
  });
  first.catch(() => {
    // A scan refused outright leaves this waiting until the abort, whose
    // rejection then has nobody to hear it; the await below hears it otherwise.
  });
  await reader.scan({ signal });
  return await first;
}

/** The words for a failed tag action, by the error Web NFC gives. */
export function nfcProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  switch (name) {
    case 'NotAllowedError': {
      return 'This app was not allowed to use NFC, or the tag would not take the write; allow NFC in the site settings and try again.';
    }
    case 'NotSupportedError': {
      return 'This phone has no NFC, or it is turned off; turn NFC on in the phone’s settings.';
    }
    case 'NotReadableError': {
      return 'The tag could not be read; hold it still against the back of the phone and try again.';
    }
    case 'NetworkError': {
      return 'The tag moved away before the write finished; hold it still and try again.';
    }
    case 'InvalidStateError': {
      return 'NFC works only while this app is open in front; come back to it and try again.';
    }
    default: {
      return 'The tag could not be written; try again, or use a fresh tag.';
    }
  }
}
