// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { MEDIA_DURATION_MAX_SECONDS } from '../../shared/constants.ts';

// How long a video or audio memo runs, read in the browser before the file is
// uploaded, so a list can say "Video memo · 0:42" without fetching the bytes.
// The Worker never decodes media — it reads magic bytes and nothing else — so
// this is the only place the length can come from.
//
// It never throws and never blocks an upload: a browser that will not decode
// the file, a stream whose header carries no duration, and a length that is
// not a real number all answer null, and the list then says the length is
// unknown rather than claiming one.

/** A duration the browser reported, rounded to whole seconds, or null. */
export function wholeSeconds(duration: number): number | null {
  if (!Number.isFinite(duration) || duration < 0 || duration > MEDIA_DURATION_MAX_SECONDS) {
    return null;
  }
  return Math.round(duration);
}

/**
 * What a browser reports as the type of a file it has not recognized. The
 * bytes may still be a recording (the Worker decides by them), so such a
 * file is handed to a media element like a declared one.
 */
const UNDECLARED_FILE_TYPES = new Set(['', 'application/octet-stream']);

/** Whether a picked file could be a recording, going by what the browser says it is. */
function mayBeRecording(file: Blob): boolean {
  return (
    UNDECLARED_FILE_TYPES.has(file.type) ||
    file.type.startsWith('audio/') ||
    file.type.startsWith('video/')
  );
}

/**
 * The run time of a picked memo, in whole seconds, or null when the browser
 * cannot say. `element` is the media element to decode with — `video` for a
 * clip, `audio` for a note — which the caller picks from the chosen kind.
 *
 * A file the browser already calls something else (a PDF, an image) is never
 * loaded into a media element: no browser reads a length from it, and
 * WebKit on Linux has been seen to stop painting while it tries.
 */
export async function readDuration(file: Blob, element: 'video' | 'audio'): Promise<number | null> {
  if (typeof URL.createObjectURL !== 'function' || !mayBeRecording(file)) {
    return null;
  }
  const url = URL.createObjectURL(file);
  const media = document.createElement(element);
  return await new Promise<number | null>((resolve) => {
    const finish = (seconds: number | null) => {
      media.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(seconds);
    };
    media.addEventListener('loadedmetadata', () => {
      finish(wholeSeconds(media.duration));
    });
    // A format the browser will not decode is not a failure of the upload:
    // the memo goes up with no length rather than not at all.
    media.addEventListener('error', () => {
      finish(null);
    });
    media.preload = 'metadata';
    media.src = url;
  });
}
