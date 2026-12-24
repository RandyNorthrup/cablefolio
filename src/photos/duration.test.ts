// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import { MEDIA_DURATION_MAX_SECONDS } from '../../shared/constants.ts';
import { readDuration, wholeSeconds } from './duration.ts';

// A memo's run time as the browser reports it. Every reading the browser cannot
// make is "unknown" rather than a number nobody measured, so the list says so
// instead of claiming a length.

describe('readDuration', () => {
  // jsdom has no object URLs; the reader gives up before it makes an element
  // without them, so the test lends it a pair.
  const objectUrls = {
    createObjectURL: vi.fn(() => 'blob:memo'),
    revokeObjectURL: vi.fn(),
  };
  vi.stubGlobal('URL', Object.assign(URL, objectUrls));
  const created = vi.spyOn(document, 'createElement');

  afterEach(() => {
    created.mockClear();
    objectUrls.createObjectURL.mockClear();
  });

  it('never hands a file the browser calls a document to a media element', async () => {
    // Checked before the reading is awaited: an element that was made would
    // wait on a load jsdom never performs, and the timeout would say less.
    const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    const reading = readDuration(pdf, 'video');
    expect(created).not.toHaveBeenCalled();
    await expect(reading).resolves.toBeNull();
    const picture = new Blob(['png'], { type: 'image/png' });
    const pictureReading = readDuration(picture, 'audio');
    expect(created).not.toHaveBeenCalled();
    await expect(pictureReading).resolves.toBeNull();
    expect(objectUrls.createObjectURL).not.toHaveBeenCalled();
  });

  it('asks the browser about a file it calls a recording, or one it has not recognized', async () => {
    // Undeclared: a RIFF/WAVE file the picker called octet-stream still goes
    // to the element, since its bytes decide. The element is jsdom's, which
    // decodes nothing, so the reading ends the way an undecodable file does.
    const unnamed = new Blob(['RIFF'], { type: 'application/octet-stream' });
    const reading = readDuration(unnamed, 'audio');
    const media = created.mock.results[0]?.value;
    expect(media).toBeInstanceOf(HTMLAudioElement);
    (media as HTMLAudioElement).dispatchEvent(new Event('error'));
    await expect(reading).resolves.toBeNull();
    expect(objectUrls.revokeObjectURL).toHaveBeenCalledWith('blob:memo');

    const clip = new Blob(['ftyp'], { type: 'video/mp4' });
    const clipReading = readDuration(clip, 'video');
    const video = created.mock.results[1]?.value;
    expect(video).toBeInstanceOf(HTMLVideoElement);
    (video as HTMLVideoElement).dispatchEvent(new Event('error'));
    await expect(clipReading).resolves.toBeNull();
  });
});

describe('wholeSeconds', () => {
  it('rounds a real reading to whole seconds', () => {
    expect(wholeSeconds(42)).toBe(42);
    expect(wholeSeconds(41.4)).toBe(41);
    expect(wholeSeconds(41.6)).toBe(42);
    expect(wholeSeconds(0)).toBe(0);
    expect(wholeSeconds(MEDIA_DURATION_MAX_SECONDS)).toBe(MEDIA_DURATION_MAX_SECONDS);
  });

  it('reads what the browser could not measure as unknown, never as a length', () => {
    // A stream with no duration in its header reports Infinity; a file it
    // would not decode reports NaN. Neither is a run time.
    expect(wholeSeconds(Number.POSITIVE_INFINITY)).toBeNull();
    expect(wholeSeconds(Number.NaN)).toBeNull();
    expect(wholeSeconds(-1)).toBeNull();
    expect(wholeSeconds(MEDIA_DURATION_MAX_SECONDS + 1)).toBeNull();
  });
});
