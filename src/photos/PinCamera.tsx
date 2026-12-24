// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef, useState } from 'react';
import { ApiError } from '../api/http.ts';
import { useUploadPhoto } from '../api/photos.ts';
import { Icon } from '../components/Icon.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import buttons from '../styles/buttons.module.css';
import { readTakenAtFrom } from './exif.ts';
import { sessionPoint } from './geolocate.ts';
import styles from './PinCamera.module.css';
import { preparePhoto, UnreadableImageError } from './prepare.ts';
import type { Photo, PhotoNodeType } from '../../shared/schemas/photo.ts';

// A camera on a pin on the floor plan. Standing in front of a device, a
// technician taps its marker and then "Photo", and the picture is filed on that
// device — not on the room, not on the plan — without walking back through the
// tree to find its page.
//
// It is the gallery's own path, not a second one: the same `preparePhoto`
// resize, the same EXIF date read before the re-encode strips it, the same
// once-a-session position, and the same upload hook, so a photo taken here is
// indistinguishable from one added on the device's own page and is queued the
// same way when there is no signal. What it leaves out is the panel: on a plan
// the point is one tap, so the photo goes up uncaptioned and untagged. The
// caption can be added afterwards in the viewer, and marks drawn there on an
// annotated copy; tags are given only at upload, in the panel.
//
// A checklist step that needs a photo uses the same camera: the picture is
// filed on the list's property, captioned with the step, and handed back
// through `onFiled` so the step can name it as its evidence.

interface PinCameraProps {
  readonly nodeType: PhotoNodeType;
  readonly nodeId: string;
  /** The pinned node's name (or the step's words), for the spoken label and the result line. */
  readonly name: string;
  /** The caption the photo is filed with; none by default. */
  readonly caption?: string | undefined;
  /** Called with the filed photo, for a caller that names it somewhere else too. */
  readonly onFiled?: ((photo: Photo) => void) | undefined;
  /** Nothing can be filed: what the photo is for is locked. */
  readonly disabled?: boolean | undefined;
}

function describeFailure(error: unknown): string {
  if (error instanceof ApiError || error instanceof UnreadableImageError) {
    return error.message;
  }
  return 'The photo could not be filed. Check your connection and try again.';
}

export function PinCamera({
  nodeType,
  nodeId,
  name,
  caption = '',
  onFiled,
  disabled = false,
}: PinCameraProps) {
  const upload = useUploadPhoto(nodeType, nodeId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [filed, setFiled] = useState(0);

  const file = async (picked: File) => {
    setFailure(null);
    setBusy(true);
    try {
      const [takenAt, point] = await Promise.all([readTakenAtFrom(picked), sessionPoint()]);
      const prepared = await preparePhoto(picked);
      const { photo } = await upload.mutateAsync({
        prepared,
        caption,
        tags: [],
        takenAt,
        point,
        annotated: false,
      });
      setFiled((count) => count + 1);
      onFiled?.(photo);
    } catch (error: unknown) {
      setFailure(describeFailure(error));
    } finally {
      setBusy(false);
      if (inputRef.current !== null) {
        inputRef.current.value = '';
      }
    }
  };

  return (
    <span className={styles['camera']}>
      <input
        ref={inputRef}
        className={styles['input']}
        type="file"
        accept="image/*"
        // The phone opens its own camera; a desktop shows the file picker,
        // which is what a browser with no camera does with this anyway.
        capture="environment"
        aria-label={`Take a photo of ${name}`}
        disabled={busy || disabled}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          if (picked !== undefined) {
            void file(picked);
          }
        }}
      />
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        disabled={busy || disabled}
        onClick={() => {
          inputRef.current?.click();
        }}
      >
        <Icon name="camera" />
        <span>{busy ? 'Filing…' : 'Photo'}</span>
      </button>
      {failure === null ? null : <StatusMessage tone="error">{failure}</StatusMessage>}
      {filed === 0 || failure !== null ? null : (
        <span className={styles['filed']} role="status">
          {filed === 1 ? `Photo filed on ${name}.` : `${String(filed)} photos filed on ${name}.`}
        </span>
      )}
    </span>
  );
}
