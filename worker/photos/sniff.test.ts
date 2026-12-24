// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  isoMediaHeader,
  jpegHeader,
  mp3FrameHeader,
  mp3TaggedHeader,
  pngHeader,
  wavHeader,
  webmHeader,
  webpExtendedHeader,
  webpLosslessHeader,
  webpLossyHeader,
} from '../../test/images.ts';
import { sniffImageType, sniffMediaType } from './sniff.ts';

describe('sniffImageType', () => {
  it('recognizes the three accepted formats by their leading bytes', () => {
    expect(sniffImageType(jpegHeader(4, 3))).toBe('image/jpeg');
    expect(sniffImageType(pngHeader(4, 3))).toBe('image/png');
    expect(sniffImageType(webpLossyHeader(4, 3))).toBe('image/webp');
    expect(sniffImageType(webpLosslessHeader(4, 3))).toBe('image/webp');
    expect(sniffImageType(webpExtendedHeader(4, 3))).toBe('image/webp');
  });

  it('rejects text, HTML, and anything else regardless of its name or declared type', () => {
    expect(sniffImageType(new TextEncoder().encode('<script>alert(1)</script>'))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });

  it('needs the whole signature, not just its first byte', () => {
    expect(sniffImageType(Uint8Array.from([0xff, 0xd8]))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode('RIFF....WAVE'))).toBeNull();
  });

  it('is not fooled by a memo: a WAV shares the RIFF container with WebP', () => {
    expect(sniffImageType(wavHeader())).toBeNull();
    expect(sniffImageType(webmHeader())).toBeNull();
    expect(sniffImageType(isoMediaHeader('isom'))).toBeNull();
  });
});

describe('sniffMediaType', () => {
  it('recognizes each accepted memo format by its leading bytes', () => {
    expect(sniffMediaType(wavHeader())).toBe('audio/wav');
    expect(sniffMediaType(mp3TaggedHeader())).toBe('audio/mpeg');
    expect(sniffMediaType(mp3FrameHeader())).toBe('audio/mpeg');
    expect(sniffMediaType(webmHeader())).toBe('video/webm');
  });

  it('reads an ISO base-media file’s brand to tell audio, QuickTime, and MP4 apart', () => {
    expect(sniffMediaType(isoMediaHeader('M4A '))).toBe('audio/mp4');
    expect(sniffMediaType(isoMediaHeader('M4B '))).toBe('audio/mp4');
    // What an iPhone's camera writes.
    expect(sniffMediaType(isoMediaHeader('qt  '))).toBe('video/quicktime');
    expect(sniffMediaType(isoMediaHeader('isom'))).toBe('video/mp4');
    expect(sniffMediaType(isoMediaHeader('mp42'))).toBe('video/mp4');
  });

  it('rejects an image, a PDF, text, and anything else whatever it is called', () => {
    expect(sniffMediaType(jpegHeader(4, 3))).toBeNull();
    expect(sniffMediaType(pngHeader(4, 3))).toBeNull();
    expect(sniffMediaType(webpLossyHeader(4, 3))).toBeNull();
    expect(sniffMediaType(new TextEncoder().encode('%PDF-1.7'))).toBeNull();
    expect(sniffMediaType(new TextEncoder().encode('<script>alert(1)</script>'))).toBeNull();
    expect(sniffMediaType(new Uint8Array())).toBeNull();
  });

  it('needs the whole signature: a stray 0xFF is not an MPEG frame', () => {
    expect(sniffMediaType(Uint8Array.from([0xff, 0x00]))).toBeNull();
    expect(sniffMediaType(Uint8Array.from([0xff]))).toBeNull();
    expect(sniffMediaType(new TextEncoder().encode('ID'))).toBeNull();
    expect(sniffMediaType(Uint8Array.from([0x1a, 0x45, 0xdf]))).toBeNull();
  });
});
