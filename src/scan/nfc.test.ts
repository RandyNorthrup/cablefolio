// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeNdefReader, record, stubNfc, tap } from '../test-utils/nfc-stub.ts';
import {
  createNfcReader,
  nextTag,
  nfcProblem,
  nfcSupported,
  nodeTagMessage,
  tagReading,
} from './nfc.ts';

// Web NFC: a node's tag carries its page URL first, so an iPhone opens the same
// page; what a tag held is decoded from the reading event; and every failure
// has words.

afterEach(() => {
  vi.unstubAllGlobals();
});

const URL_ON_TAG = 'https://map.example/items/11111111-1111-4111-8111-111111111111';

describe('nodeTagMessage', () => {
  it('writes the URL first, then the short ID as text when there is one', () => {
    expect(nodeTagMessage(URL_ON_TAG, ' SW01 ')).toEqual({
      records: [
        { recordType: 'url', data: URL_ON_TAG },
        { recordType: 'text', data: 'SW01' },
      ],
    });
    expect(nodeTagMessage(URL_ON_TAG, '')).toEqual({
      records: [{ recordType: 'url', data: URL_ON_TAG }],
    });
  });
});

describe('tagReading', () => {
  it('decodes the serial, the first URL, and the first text of a tag', () => {
    const event = new Event('reading');
    Object.assign(event, {
      serialNumber: '04:a2:5c',
      message: { records: [record('text', 'SW01'), record('url', URL_ON_TAG)] },
    });
    expect(tagReading(event)).toEqual({
      serialNumber: '04:a2:5c',
      url: URL_ON_TAG,
      text: 'SW01',
      records: 2,
    });
    // A blank tag holds no records; an event that is no reading is nothing.
    const blank = new Event('reading');
    Object.assign(blank, { serialNumber: '04:ff', message: { records: [] } });
    expect(tagReading(blank)).toEqual({ serialNumber: '04:ff', url: null, text: null, records: 0 });
    expect(tagReading(new Event('reading'))).toBeNull();
  });
});

describe('nextTag', () => {
  it('starts scanning and answers with the first tag, telling onEach of every one', async () => {
    stubNfc();
    expect(nfcSupported()).toBe(true);
    const reader = createNfcReader();
    if (reader === null) {
      throw new Error('the stub provides a reader');
    }
    const serials: string[] = [];
    const seen = (tag: { readonly serialNumber: string }) => {
      serials.push(tag.serialNumber);
    };
    const controller = new AbortController();
    const first = nextTag(reader, controller.signal, seen);
    await Promise.resolve();
    expect(FakeNdefReader.last?.scan).toHaveBeenCalledWith({ signal: controller.signal });
    tap(reader, '04:01', [record('url', URL_ON_TAG)]);
    expect(await first).toMatchObject({ serialNumber: '04:01', url: URL_ON_TAG });
    tap(reader, '04:02', []);
    expect(serials).toEqual(['04:01', '04:02']);
    controller.abort();
  });

  it('rejects when stopped or when the tag cannot be read', async () => {
    stubNfc();
    const reader = createNfcReader();
    if (reader === null) {
      throw new Error('the stub provides a reader');
    }
    const stopped = new AbortController();
    const waiting = nextTag(reader, stopped.signal, vi.fn());
    stopped.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });

    const unreadable = nextTag(createNfcReader() ?? reader, new AbortController().signal, vi.fn());
    await Promise.resolve();
    FakeNdefReader.last?.dispatchEvent(new Event('readingerror'));
    await expect(unreadable).rejects.toMatchObject({ name: 'NotReadableError' });
  });

  it('is not offered where the browser has no Web NFC', () => {
    expect(nfcSupported()).toBe(false);
    expect(createNfcReader()).toBeNull();
  });
});

describe('nfcProblem', () => {
  it('says what went wrong in words, by the error Web NFC gives', () => {
    expect(nfcProblem(new DOMException('', 'NotAllowedError'))).toContain('not allowed to use NFC');
    expect(nfcProblem(new DOMException('', 'NotSupportedError'))).toContain('turn NFC on');
    expect(nfcProblem(new DOMException('', 'NetworkError'))).toContain('moved away');
    expect(nfcProblem(new Error('anything'))).toBe(
      'The tag could not be written; try again, or use a fresh tag.',
    );
  });
});
