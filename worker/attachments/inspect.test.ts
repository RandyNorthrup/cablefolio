// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_FILENAME_MAX_LENGTH,
  ATTACHMENT_MAX_BYTES,
  HTTP_STATUS,
} from '../../shared/constants.ts';
import { mediaKindOf } from '../../shared/schemas/attachment.ts';
import {
  isoMediaHeader,
  jpegHeader,
  mp3TaggedHeader,
  pngHeader,
  wavHeader,
  webmHeader,
  webpLossyHeader,
} from '../../test/images.ts';
import { AppError } from '../http/errors.ts';
import {
  assertKindMatchesBytes,
  classifyAttachment,
  contentDisposition,
  extensionOf,
  inspectAttachment,
  safeFilename,
} from './inspect.ts';

const PDF = new TextEncoder().encode('%PDF-1.7\n%âãÏÓ\n1 0 obj');
const TEXT = new TextEncoder().encode('port 1: uplink\nport 2: AP\n');
/** A lone continuation byte: not UTF-8 under any name. */
const NOT_UTF8 = Uint8Array.from([0x80, 0x81, 0x82]);
const HTML = new TextEncoder().encode('<!doctype html><script>alert(1)</script>');

async function refused(part: Blob, filename: string): Promise<AppError> {
  try {
    await inspectAttachment(part, filename, ATTACHMENT_MAX_BYTES);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return error;
    }
    throw error;
  }
  throw new Error('accepted');
}

describe('classifyAttachment', () => {
  it('knows a PDF and an image by their bytes, whatever the file is called', () => {
    expect(classifyAttachment(PDF, 'report.txt')).toEqual({
      contentType: 'application/pdf',
      extension: 'pdf',
    });
    expect(classifyAttachment(jpegHeader(4, 4), 'photo.exe')).toEqual({
      contentType: 'image/jpeg',
      extension: 'jpg',
    });
    expect(classifyAttachment(pngHeader(4, 4), 'jack')).toEqual({
      contentType: 'image/png',
      extension: 'png',
    });
    expect(classifyAttachment(webpLossyHeader(4, 4), 'x.webp')).toEqual({
      contentType: 'image/webp',
      extension: 'webp',
    });
  });

  it('accepts UTF-8 text by its extension and refuses the same bytes under another', () => {
    expect(classifyAttachment(TEXT, 'ports.txt')?.contentType).toBe('text/plain');
    expect(classifyAttachment(TEXT, 'switch.LOG')).toEqual({
      contentType: 'text/plain',
      extension: 'log',
    });
    expect(classifyAttachment(TEXT, 'ports.csv')?.contentType).toBe('text/csv');
    expect(classifyAttachment(TEXT, 'backup.json')?.contentType).toBe('application/json');
    expect(classifyAttachment(TEXT, 'ports.html')).toBeNull();
    expect(classifyAttachment(TEXT, 'ports')).toBeNull();
    expect(classifyAttachment(NOT_UTF8, 'ports.txt')).toBeNull();
    // A page is refused however it is named, and a `.pdf` without the signature is not a PDF.
    expect(classifyAttachment(HTML, 'page.html')).toBeNull();
    expect(classifyAttachment(HTML, 'page.svg')).toBeNull();
    expect(classifyAttachment(HTML, 'page.pdf')).toBeNull();
  });

  it('accepts tester and config exports by extension alone, as plain bytes', () => {
    expect(classifyAttachment(NOT_UTF8, 'D-01.flw')).toEqual({
      contentType: 'application/octet-stream',
      extension: 'flw',
    });
    expect(classifyAttachment(TEXT, 'switch.cfg')?.contentType).toBe('application/octet-stream');
    expect(classifyAttachment(NOT_UTF8, 'router.CONF')?.extension).toBe('conf');
    expect(classifyAttachment(NOT_UTF8, 'firmware.bin')).toBeNull();
  });
});

describe('inspectAttachment', () => {
  it('refuses an empty file (400), an oversized one (413), and an unknown kind (415)', async () => {
    const empty = await refused(new Blob([]), 'empty.txt');
    expect(empty.status).toBe(400);
    const huge = await refused(new Blob([new Uint8Array(ATTACHMENT_MAX_BYTES + 1)]), 'big.txt');
    expect(huge.status).toBe(413);
    const unknown = await refused(new Blob([HTML]), 'page.html');
    expect(unknown.status).toBe(415);
    expect(unknown.message).toContain('.flw');
  });

  it('returns the bytes with what they are', async () => {
    const found = await inspectAttachment(new Blob([PDF]), 'manual.pdf', ATTACHMENT_MAX_BYTES);
    expect(found.contentType).toBe('application/pdf');
    expect(found.extension).toBe('pdf');
    expect(found.bytes).toEqual(PDF);
  });
});

describe('memos', () => {
  it('knows each memo format by its bytes, whatever the file is called', () => {
    expect(classifyAttachment(isoMediaHeader('isom'), 'riser.txt')).toEqual({
      contentType: 'video/mp4',
      extension: 'mp4',
    });
    expect(classifyAttachment(isoMediaHeader('qt  '), 'IMG_0042.MOV')).toEqual({
      contentType: 'video/quicktime',
      extension: 'mov',
    });
    expect(classifyAttachment(webmHeader(), 'clip')).toEqual({
      contentType: 'video/webm',
      extension: 'webm',
    });
    expect(classifyAttachment(mp3TaggedHeader(), 'note.bin')).toEqual({
      contentType: 'audio/mpeg',
      extension: 'mp3',
    });
    expect(classifyAttachment(isoMediaHeader('M4A '), 'note')).toEqual({
      contentType: 'audio/mp4',
      extension: 'm4a',
    });
    expect(classifyAttachment(wavHeader(), 'note.wav')).toEqual({
      contentType: 'audio/wav',
      extension: 'wav',
    });
  });

  it('refuses a file named like a memo that is not one', async () => {
    const error = await refused(new Blob([HTML]), 'clip.mp4');
    expect(error.status).toBe(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE);
  });

  it('refuses a kind that its bytes do not support, both ways round', () => {
    // A recording filed as anything but a memo kind.
    expect(() => {
      assertKindMatchesBytes('manual', 'video/mp4');
    }).toThrow(/video memo/iu);
    // A memo kind carrying bytes that are not a recording at all.
    expect(() => {
      assertKindMatchesBytes('video', 'application/pdf');
    }).toThrow(/not a recording/iu);
    // The right family is required, not merely a recording.
    expect(() => {
      assertKindMatchesBytes('audio', 'video/mp4');
    }).toThrow(/video memo/iu);
    expect(() => {
      assertKindMatchesBytes('video', 'audio/wav');
    }).toThrow(/audio memo/iu);
    // The matching pairs pass, and a plain file with plain bytes passes.
    assertKindMatchesBytes('video', 'video/quicktime');
    assertKindMatchesBytes('audio', 'audio/mpeg');
    assertKindMatchesBytes('manual', 'application/pdf');
    expect(mediaKindOf('video/webm')).toBe('video');
  });
});

describe('safeFilename and extensionOf', () => {
  it('keeps the last path segment, drops control characters, bounds the length, and never returns nothing', () => {
    expect(safeFilename(String.raw`C:\Users\randy\Desktop\Switch manual.pdf`)).toBe(
      'Switch manual.pdf',
    );
    expect(safeFilename('/tmp/exports/run.flw')).toBe('run.flw');
    expect(safeFilename('  bad\u0000name\u001F.txt ')).toBe('badname.txt');
    expect(safeFilename('')).toBe('file');
    expect(safeFilename('..')).toBe('file');
    expect(safeFilename(`${'a'.repeat(ATTACHMENT_FILENAME_MAX_LENGTH + 5)}.pdf`)).toHaveLength(
      ATTACHMENT_FILENAME_MAX_LENGTH,
    );
    expect(extensionOf('Switch.Manual.PDF')).toBe('pdf');
    expect(extensionOf('.hidden')).toBe('');
    expect(extensionOf('README')).toBe('');
  });
});

describe('contentDisposition', () => {
  it('quotes a plain name, and adds the encoded form when the name needs it', () => {
    expect(contentDisposition('attachment', 'D-01 cert.flw')).toBe(
      'attachment; filename="D-01 cert.flw"',
    );
    expect(contentDisposition('inline', 'manual.pdf')).toBe('inline; filename="manual.pdf"');
    expect(contentDisposition('attachment', 'Schéma "réseau".pdf')).toBe(
      `attachment; filename="Sch_ma _r_seau_.pdf"; filename*=UTF-8''Sch%C3%A9ma%20%22r%C3%A9seau%22.pdf`,
    );
    expect(contentDisposition('attachment', String.raw`back\slash.txt`)).toContain(
      'filename="back_slash.txt"',
    );
  });
});
