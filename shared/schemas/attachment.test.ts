// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TITLE_MAX_LENGTH,
  AUDIO_MAX_BYTES,
  BYTES_PER_GIBIBYTE,
  BYTES_PER_MEBIBYTE,
  MEDIA_DURATION_MAX_SECONDS,
  VIDEO_MAX_BYTES,
} from '../constants.ts';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_ANY_MAX_BYTES,
  ATTACHMENT_KIND_LABELS,
  ATTACHMENT_KINDS,
  attachmentLabel,
  attachmentMaxBytes,
  attachmentPatchSchema,
  attachmentSchema,
  durationFieldSchema,
  formatDuration,
  formatFileSize,
  isMediaKind,
  isViewableInline,
  mediaKindOf,
} from './attachment.ts';

const current = {
  id: crypto.randomUUID(),
  nodeType: 'drop',
  nodeId: crypto.randomUUID(),
  kind: 'test',
  title: 'Certification',
  filename: 'D-01.flw',
  contentType: 'application/octet-stream',
  sizeBytes: 4096,
  durationSeconds: null,
  userId: crypto.randomUUID(),
  username: 'randy',
  displayName: 'Randy N',
  createdAt: '2026-09-06T00:00:00.000Z',
  archivedAt: null,
  archivedBy: null,
  archivedByUsername: '',
  archiveReason: '',
  nodeName: '',
  path: [],
};

describe('attachmentSchema', () => {
  it('carries the file record on any node kind, current or archived', () => {
    expect(z.safeParse(attachmentSchema, current).success).toBe(true);
    expect(z.safeParse(attachmentSchema, { ...current, nodeType: 'client' }).success).toBe(true);
    const archived = {
      ...current,
      archivedAt: '2026-09-06T01:00:00.000Z',
      archivedBy: crypto.randomUUID(),
      archivedByUsername: 'randy',
      archiveReason: 'Re-terminated',
      nodeName: 'D-01',
      path: [{ type: 'client', id: crypto.randomUUID(), name: 'Acme' }],
    };
    expect(z.safeParse(attachmentSchema, archived).success).toBe(true);
    expect(z.safeParse(attachmentSchema, { ...current, kind: 'photo' }).success).toBe(false);
    expect(z.safeParse(attachmentSchema, { ...current, contentType: 'text/html' }).success).toBe(
      false,
    );
    expect(z.safeParse(attachmentSchema, { ...current, filename: '' }).success).toBe(false);
    expect(z.safeParse(attachmentSchema, { ...current, sizeBytes: 0 }).success).toBe(false);
    expect(z.safeParse(attachmentSchema, { ...current, nodeType: 'link' }).success).toBe(false);
  });

  it('labels every kind', () => {
    expect(ATTACHMENT_KINDS.map((kind) => ATTACHMENT_KIND_LABELS[kind])).toEqual([
      'Manual',
      'Config',
      'Test result',
      'Plan',
      'Invoice',
      'Video memo',
      'Audio memo',
      'Other',
    ]);
  });
});

describe('attachmentPatchSchema', () => {
  it('takes the title, the kind, or both, trimmed and bounded, and nothing else', () => {
    expect(z.parse(attachmentPatchSchema, { title: '  Manual  ' })).toEqual({ title: 'Manual' });
    expect(z.parse(attachmentPatchSchema, { kind: 'plan' })).toEqual({ kind: 'plan' });
    expect(z.parse(attachmentPatchSchema, { title: '', kind: 'other' })).toEqual({
      title: '',
      kind: 'other',
    });
    expect(
      z.safeParse(attachmentPatchSchema, { title: 'x'.repeat(ATTACHMENT_TITLE_MAX_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(z.safeParse(attachmentPatchSchema, { kind: 'photo' }).success).toBe(false);
    expect(z.safeParse(attachmentPatchSchema, { filename: 'new.pdf' }).success).toBe(false);
  });
});

describe('attachment helpers', () => {
  it('names a file by its title, else its file name', () => {
    expect(attachmentLabel({ title: 'Certification', filename: 'D-01.flw' })).toBe('Certification');
    expect(attachmentLabel({ title: '', filename: 'D-01.flw' })).toBe('D-01.flw');
  });

  it('shows PDFs, images, and memos inline and offers everything else as a download', () => {
    expect(isViewableInline('application/pdf')).toBe(true);
    expect(isViewableInline('image/webp')).toBe(true);
    // A memo plays where it is listed rather than downloading.
    expect(isViewableInline('video/mp4')).toBe(true);
    expect(isViewableInline('audio/mpeg')).toBe(true);
    expect(isViewableInline('text/plain')).toBe(false);
    expect(isViewableInline('application/octet-stream')).toBe(false);
  });

  it('offers every accepted extension to the file picker, memos included', () => {
    expect(ATTACHMENT_ACCEPT).toBe(
      '.pdf,.jpg,.jpeg,.png,.webp,.txt,.log,.csv,.json,.flw,.cfg,.conf,.mp4,.m4v,.mov,.webm,.mp3,.m4a,.wav',
    );
  });

  it('caps a memo by its own kind and everything else by the file ceiling', () => {
    expect(attachmentMaxBytes('video')).toBe(VIDEO_MAX_BYTES);
    expect(attachmentMaxBytes('audio')).toBe(AUDIO_MAX_BYTES);
    expect(attachmentMaxBytes('manual')).toBe(ATTACHMENT_MAX_BYTES);
    expect(attachmentMaxBytes('plan')).toBe(ATTACHMENT_MAX_BYTES);
    // The video ceiling is the widest, which is what the pre-read check uses.
    expect(ATTACHMENT_ANY_MAX_BYTES).toBe(VIDEO_MAX_BYTES);
    expect(VIDEO_MAX_BYTES).toBeGreaterThan(AUDIO_MAX_BYTES);
  });

  it('tells a memo kind from its bytes, and says when the bytes are not a memo', () => {
    expect(isMediaKind('video')).toBe(true);
    expect(isMediaKind('audio')).toBe(true);
    expect(isMediaKind('manual')).toBe(false);
    expect(mediaKindOf('video/quicktime')).toBe('video');
    expect(mediaKindOf('audio/mp4')).toBe('audio');
    expect(mediaKindOf('application/pdf')).toBeNull();
    expect(mediaKindOf('image/jpeg')).toBeNull();
  });

  it('writes a memo’s run time, and nothing at all when none was read', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(42)).toBe('0:42');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(725)).toBe('12:05');
    expect(formatDuration(3847)).toBe('1:04:07');
    expect(formatDuration(null)).toBe('');
  });

  it('accepts a run time in whole seconds, and refuses a negative or absurd one', () => {
    expect(z.parse(durationFieldSchema, 42)).toBe(42);
    expect(z.parse(durationFieldSchema, null)).toBeNull();
    expect(z.safeParse(durationFieldSchema, -1).success).toBe(false);
    expect(z.safeParse(durationFieldSchema, 1.5).success).toBe(false);
    expect(z.safeParse(durationFieldSchema, MEDIA_DURATION_MAX_SECONDS + 1).success).toBe(false);
    expect(z.safeParse(durationFieldSchema, '42').success).toBe(false);
  });

  it('formats a size in bytes, kilobytes, or megabytes', () => {
    expect(formatFileSize(812)).toBe('812 B');
    expect(formatFileSize(1024)).toBe('1 KB');
    expect(formatFileSize(24 * 1024 + 500)).toBe('24 KB');
    expect(formatFileSize(BYTES_PER_MEBIBYTE)).toBe('1.0 MB');
    expect(formatFileSize(1.5 * BYTES_PER_MEBIBYTE)).toBe('1.5 MB');
    expect(formatFileSize(2 * BYTES_PER_GIBIBYTE)).toBe('2.0 GB');
  });
});
