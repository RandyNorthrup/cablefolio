// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ATTACHMENT_BINARY_EXTENSIONS,
  ATTACHMENT_FILENAME_MAX_LENGTH,
  BYTES_PER_MEBIBYTE,
  PDF_SIGNATURE,
} from '../../shared/constants.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import {
  type AttachmentContentType,
  ATTACHMENT_KIND_LABELS,
  type AttachmentKind,
  isMediaKind,
  mediaKindOf,
} from '../../shared/schemas/attachment.ts';
import { invalid, tooLarge, unsupportedMedia } from '../http/errors.ts';
import { sniffImageType, sniffMediaType } from '../photos/sniff.ts';

// What an uploaded file is, decided from its bytes and its name, never from
// the browser's declared type. A PDF or an image is known by its signature
// whatever it is called; a text file must be valid UTF-8 and carry a text
// extension; a tester or config export is accepted by extension alone and
// stored as plain bytes. Everything else is refused, so nothing that a
// browser would run (HTML, SVG, scripts) is ever stored under a type it
// would run it as, and every non-image, non-PDF file is served as a
// download.

export interface InspectedAttachment {
  readonly bytes: Uint8Array;
  readonly contentType: AttachmentContentType;
  /** The extension the stored object key ends in. */
  readonly extension: string;
}

/** The stored type of each accepted text extension. */
const TEXT_TYPES: Readonly<Record<string, AttachmentContentType>> = {
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
};

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** The key extension of each memo type, by the type its bytes said. */
const MEDIA_EXTENSIONS: Readonly<Record<string, string>> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
};

const PDF_EXTENSION = 'pdf';
const BINARY_EXTENSIONS: ReadonlySet<string> = new Set(ATTACHMENT_BINARY_EXTENSIONS);
/** Control characters, which no file name needs and a header must not carry. */
const CONTROL_CHARACTERS = /\p{Cc}/gu;
/** Anything outside printable ASCII, or that a quoted header value cannot hold. */
const NOT_HEADER_SAFE = /[^ -~]|["\\]/gu;
const HEADER_STAND_IN = '_';
/** What a file is called when nothing usable is left of its name. */
const NAMELESS = 'file';

function mebibytes(bytes: number): string {
  return `${String(Math.round(bytes / BYTES_PER_MEBIBYTE))} MB`;
}

/** The lower-case extension of a file name, '' when it has none. */
export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot <= 0 ? '' : filename.slice(dot + 1).toLowerCase();
}

/**
 * The name a file is kept under: the last path segment of what the browser
 * sent, without control characters, cut to the column's limit; `file` when
 * nothing usable is left.
 */
export function safeFilename(name: string): string {
  const last = name.split(/[/\\]/u).at(-1) ?? '';
  const cleaned = last.replaceAll(CONTROL_CHARACTERS, '').trim();
  const bounded = cleaned.slice(0, ATTACHMENT_FILENAME_MAX_LENGTH).trim();
  return ['', '.', '..'].includes(bounded) ? NAMELESS : bounded;
}

function isPdf(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, PDF_SIGNATURE.length));
  return head === PDF_SIGNATURE;
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * The type and key extension of a file's bytes given its name, or null when
 * it is nothing the app stores. Pure, so a test can hand it any bytes.
 */
export function classifyAttachment(
  bytes: Uint8Array,
  filename: string,
): { readonly contentType: AttachmentContentType; readonly extension: string } | null {
  if (isPdf(bytes)) {
    return { contentType: 'application/pdf', extension: PDF_EXTENSION };
  }
  const image = sniffImageType(bytes);
  if (image !== null) {
    return { contentType: image, extension: IMAGE_EXTENSIONS[image] ?? image };
  }
  // A video or audio memo, told by its own magic bytes exactly as an image is,
  // before any extension is looked at.
  const media = sniffMediaType(bytes);
  if (media !== null) {
    return { contentType: media, extension: MEDIA_EXTENSIONS[media] ?? media };
  }
  const extension = extensionOf(filename);
  const text = TEXT_TYPES[extension];
  if (text !== undefined) {
    return isUtf8(bytes) ? { contentType: text, extension } : null;
  }
  if (BINARY_EXTENSIONS.has(extension)) {
    return { contentType: 'application/octet-stream', extension };
  }
  return null;
}

/**
 * Validate an uploaded file by its bytes and name: size ceiling, then what
 * it is. `filename` is the cleaned name (see safeFilename).
 */
export async function inspectAttachment(
  part: Blob,
  filename: string,
  maxBytes: number,
): Promise<InspectedAttachment> {
  if (part.size === 0) {
    throw invalid('The file is empty');
  }
  if (part.size > maxBytes) {
    throw tooLarge(`The file is larger than ${mebibytes(maxBytes)}`);
  }
  const bytes = new Uint8Array(await part.arrayBuffer());
  const found = classifyAttachment(bytes, filename);
  if (found === null) {
    throw unsupportedMedia(
      'The file must be a PDF, a JPEG, PNG, or WebP image, an MP4, MOV, or WebM video, an MP3, M4A, or WAV recording, a text, CSV, JSON, or log file, or a tester or config export (.flw, .cfg, .conf)',
    );
  }
  return { bytes, ...found };
}

/**
 * The kind the person chose against what the bytes turned out to be. A memo
 * kind must carry memo bytes of that family, and memo bytes must be filed under
 * a memo kind — otherwise a video would be capped at the file ceiling, listed
 * as a manual, and offered as a download. Both ways round are refused with the
 * reason, never corrected silently.
 */
export function assertKindMatchesBytes(kind: AttachmentKind, contentType: AttachmentContentType) {
  const found = mediaKindOf(contentType);
  if (isMediaKind(kind) && found !== kind) {
    throw invalid(
      found === null
        ? `That file is not a recording, so it cannot be filed as a ${midSentence(ATTACHMENT_KIND_LABELS[kind])}`
        : `That file is a ${midSentence(ATTACHMENT_KIND_LABELS[found])}, not a ${midSentence(ATTACHMENT_KIND_LABELS[kind])}`,
    );
  }
  if (!isMediaKind(kind) && found !== null) {
    throw invalid(
      `A recording is filed as a ${midSentence(ATTACHMENT_KIND_LABELS[found])}, not as ${midSentence(ATTACHMENT_KIND_LABELS[kind])}`,
    );
  }
}

/**
 * A Content-Disposition header value naming the file: the plain ASCII form
 * every browser reads, and the RFC 8187 form beside it when the name has
 * characters that form cannot carry.
 */
export function contentDisposition(kind: 'inline' | 'attachment', filename: string): string {
  const ascii = filename.replaceAll(NOT_HEADER_SAFE, HEADER_STAND_IN);
  const plain = `${kind}; filename="${ascii}"`;
  return ascii === filename ? plain : `${plain}; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
