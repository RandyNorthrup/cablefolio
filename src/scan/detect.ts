// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Reading a barcode off the camera, and nothing more.
//
// The browser's own Barcode Detection API does the decoding: no library, no
// WASM blob, no second copy of the camera pipeline. Where it is missing
// (Firefox, and Safari outside an installed site) the sheet says so and
// offers typing instead — there is no silent fallback, because a scanner
// that quietly reads nothing is worse than one that says it cannot.
//
// Nothing here writes a value anywhere: a detection is shown to the person,
// who confirms it. A misread digit in a serial number is a wrong record
// that nobody notices, so the confirmation is the feature.

/**
 * The symbologies asked for. Code 128 and Code 39 are what asset and serial
 * labels are printed in, Data Matrix is what fits on a small device label,
 * EAN-13 is the retail barcode on a box, and QR is what this app's own
 * labels carry.
 */
export const SCAN_FORMATS = ['code_128', 'code_39', 'qr_code', 'data_matrix', 'ean_13'] as const;

/** Why scanning is not on offer, for the message the sheet shows. */
export type ScanBlocker = 'unsupported' | 'denied' | 'unavailable';

/**
 * The DOM library types `navigator.mediaDevices` as always present. It is
 * not: an insecure origin has none, and neither does jsdom. Reading it
 * through a shape that says so is how the code can ask without pretending.
 */
interface MaybeCamera {
  readonly mediaDevices?: MediaDevices;
}

function cameraApi(): MediaDevices | undefined {
  const scope: MaybeCamera = navigator;
  return scope.mediaDevices;
}

/** The browser has both halves of what a scan needs: a camera and a decoder. */
export function scanningSupported(): boolean {
  return cameraApi() !== undefined && window.BarcodeDetector !== undefined;
}

/**
 * A detector for the formats above, or null where the browser has none.
 * Kept separate from the sheet so a test can drive the frame loop with a
 * fake one.
 */
export function createDetector(): BarcodeDetectorLike | null {
  const Detector = window.BarcodeDetector;
  return Detector === undefined ? null : new Detector({ formats: SCAN_FORMATS });
}

/**
 * The first value in one frame, or null when the frame held no code. A
 * detector that throws on a frame (a video not yet playing, a format the
 * engine refuses) is reported to the caller rather than swallowed.
 */
export async function scanFrame(
  detector: BarcodeDetectorLike,
  source: CanvasImageSource,
): Promise<string | null> {
  const codes = await detector.detect(source);
  for (const code of codes) {
    const value = code.rawValue.trim();
    if (value !== '') {
      return value;
    }
  }
  return null;
}

/** A refused camera reads as a denial; anything else is a camera that would not start. */
export function cameraRefusal(error: unknown): ScanBlocker {
  return error instanceof DOMException && error.name === 'NotAllowedError'
    ? 'denied'
    : 'unavailable';
}

/** The camera stream the sheet shows: the rear camera where a device has one. */
export async function openCamera(): Promise<MediaStream> {
  const media = cameraApi();
  if (media === undefined) {
    throw new Error('This browser has no camera API');
  }
  return await media.getUserMedia({ video: { facingMode: 'environment' } });
}

/** Stop every track, so the camera light goes out when the sheet closes. */
export function closeCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}
