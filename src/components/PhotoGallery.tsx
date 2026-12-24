// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { formatClock } from '../../shared/date-format.ts';
import {
  formatPhotoPoint,
  formatTakenAt,
  type Photo,
  type PhotoNodeType,
  type PhotoPoint,
} from '../../shared/schemas/photo.ts';
import { useCounts } from '../api/hooks.ts';
import { ApiError } from '../api/http.ts';
import { usePhotoSource, usePhotos, useUploadPhoto } from '../api/photos.ts';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { t } from '../i18n/index.ts';
import { photoTimelineHref } from '../navigation.ts';
import { burnIn } from '../photos/annotate.ts';
import { readTakenAtFrom } from '../photos/exif.ts';
import { sessionPoint } from '../photos/geolocate.ts';
import { preparePhoto, UnreadableImageError } from '../photos/prepare.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ArchivedPhotoList } from './ArchivedPhotos.tsx';
import { Help } from './Help.tsx';
import { Icon } from './Icon.tsx';
import styles from './PhotoGallery.module.css';
import { type CaptionedFile, PhotoUploadSheet, type PickedPhoto } from './PhotoUploadSheet.tsx';
import { ArchiveToggle, PhotoViewer } from './PhotoViewer.tsx';
import { SectionAction, SectionHelp } from './Section.tsx';
import { StatusMessage } from './StatusMessage.tsx';

interface PhotoGalleryProps {
  readonly nodeType: PhotoNodeType;
  readonly nodeId: string;
}

interface Progress {
  readonly done: number;
  readonly total: number;
}

function describeFailure(error: unknown): string {
  if (error instanceof ApiError || error instanceof UnreadableImageError) {
    return error.message;
  }
  return 'The photo could not be uploaded. Check your connection and try again.';
}

/**
 * One thumbnail. Its own component because where the bytes come from is a
 * hook's answer — the server for a filed photo, the queue for one taken
 * with no signal — and a hook cannot be called from inside the grid's map.
 */
function Thumbnail({ photo }: { readonly photo: Photo }) {
  const source = usePhotoSource(photo);
  return (
    <img className={styles['image']} src={source.thumb} alt="" loading="lazy" decoding="async" />
  );
}

/**
 * The line a gallery shows when its node has no photos of its own. A
 * property's photos mostly hang off its rooms, racks, devices, and runs, so a
 * property with none of its own but some beneath it says how many and links
 * to its photo timeline, rather than claiming there are none at all. Until the
 * count is known (or if it cannot be read) it says what the list itself shows.
 */
function EmptyGallery({ nodeType, nodeId }: PhotoGalleryProps) {
  const isProperty = nodeType === 'property';
  const counts = useCounts('properties', nodeId, isProperty);
  const beneath = isProperty ? (counts.data?.photos ?? 0) : 0;
  return (
    <div className={surfaces['empty']}>
      <Icon name="camera" size="1.5rem" />
      {beneath === 0 ? (
        <p>{t('photo_gallery.no_photos_yet')}</p>
      ) : (
        <p>
          {`No photos on the property itself — ${String(beneath)} across its rooms and devices: `}
          <Link href={photoTimelineHref(nodeId)}>{t('photo_gallery.open_the_photo_timeline')}</Link>
        </p>
      )}
    </div>
  );
}

/**
 * Thumbnails of a node's current photos, its archived ones behind a toggle
 * beneath, and the section's own "Add photo" in the heading row with the
 * accepted formats behind its help icon — the same shape every other section
 * has. Picked files get an optional caption each in a panel, are resized in the
 * browser (see photos/prepare.ts), and are sent one at a time; a thumbnail
 * opens the viewer, where the caption is edited and the photo archived or
 * restored.
 */
export function PhotoGallery({ nodeType, nodeId }: PhotoGalleryProps) {
  const photos = usePhotos(nodeType, nodeId);
  const archived = usePhotos(nodeType, nodeId, true);
  const upload = useUploadPhoto(nodeType, nodeId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [picked, setPicked] = useState<readonly PickedPhoto[]>([]);
  const [point, setPoint] = useState<PhotoPoint | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const clearPick = () => {
    setPicked([]);
    setPoint(null);
    if (inputRef.current !== null) {
      inputRef.current.value = '';
    }
  };

  /**
   * Read each file's EXIF date before anything re-encodes it away, and ask the
   * browser where this device is. The ask is bounded and never rejects, so a
   * refused or unavailable position costs the pick nothing.
   */
  const pick = async (files: readonly File[]) => {
    const [picks, where] = await Promise.all([
      Promise.all(files.map(async (file) => ({ file, takenAt: await readTakenAtFrom(file) }))),
      sessionPoint(),
    ]);
    setPicked(picks);
    setPoint(where);
  };

  const addFiles = async (entries: readonly CaptionedFile[], where: PhotoPoint | null) => {
    clearPick();
    setUploadError(null);
    setProgress({ done: 0, total: entries.length });
    try {
      for (const [index, entry] of entries.entries()) {
        const annotated = entry.shapes.length > 0;
        const prepared = await preparePhoto(
          entry.file,
          annotated ? burnIn(entry.shapes) : undefined,
        );
        await upload.mutateAsync({
          prepared,
          caption: entry.caption,
          tags: entry.tags,
          takenAt: entry.takenAt,
          point: where,
          annotated,
        });
        setProgress({ done: index + 1, total: entries.length });
      }
    } catch (error: unknown) {
      setUploadError(describeFailure(error));
    } finally {
      setProgress(null);
    }
  };

  const open = photos.data?.photos.find((photo) => photo.id === openId);
  const list = photos.data?.photos ?? [];
  const archivedList = archived.data?.photos ?? [];

  return (
    <div>
      <input
        ref={inputRef}
        className={styles['input']}
        type="file"
        accept="image/*"
        multiple
        aria-label={t('photo_gallery.choose_photos')}
        disabled={progress !== null}
        onChange={(event) => {
          void pick(event.target.files === null ? [] : [...event.target.files]);
        }}
      />
      <SectionAction>
        <button
          className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={progress !== null}
          onClick={() => {
            inputRef.current?.click();
          }}
        >
          <Icon name="camera" />
          <span>
            {progress === null
              ? 'Add photo'
              : `Uploading ${String(progress.done + 1)} of ${String(progress.total)}…`}
          </span>
        </button>
      </SectionAction>
      <SectionHelp>
        <Help label={t('photo_gallery.photos')} guide={GUIDE_SECTIONS.photos}>
          <p>{t('photo_gallery.jpeg_png_or_webp_resized')}</p>
          <p>{t('photo_gallery.the_first_time_you_add')}</p>
        </Help>
      </SectionHelp>
      {uploadError === null ? null : <StatusMessage tone="error">{uploadError}</StatusMessage>}
      {photos.isPending ? (
        <StatusMessage landing>{t('photo_gallery.loading_photos')}</StatusMessage>
      ) : null}
      {photos.isError ? (
        <StatusMessage tone="error">{t('photo_gallery.the_photos_could_not_be')}</StatusMessage>
      ) : null}
      <ul className={styles['grid']} aria-label={t('photo_gallery.photos_2')}>
        {list.map((photo) => (
          <li key={photo.id} className={styles['tile']}>
            {/* The strip sits under the button but is not inside it: a name
                built from the date, place, and tags would read as noise, and an
                aria-label that left them out would not contain the words on the
                tile (WCAG 2.5.3). The button is named; the strip follows it. */}
            <button
              className={styles['thumb']}
              type="button"
              aria-label={photo.caption === '' ? 'Open photo' : `Open photo: ${photo.caption}`}
              onClick={() => {
                setOpenId(photo.id);
              }}
            >
              <Thumbnail photo={photo} />
            </button>
            <span className={styles['strip']}>
              {photo.tags.length === 0 ? null : (
                <span className={styles['tags']}>{photo.tags.join(' · ')}</span>
              )}
              {photo.caption === '' ? null : (
                <span className={styles['caption']} title={photo.caption}>
                  {photo.caption}
                </span>
              )}
              <span className={styles['taken']}>{formatTakenAt(photo.takenAt, formatClock)}</span>
              {photo.point === null ? null : (
                <span className={styles['where']}>{formatPhotoPoint(photo.point)}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {photos.data !== undefined && list.length === 0 ? (
        <EmptyGallery nodeType={nodeType} nodeId={nodeId} />
      ) : null}
      {archived.isError ? (
        <StatusMessage tone="error">
          {t('photo_gallery.the_archived_photos_could_not')}
        </StatusMessage>
      ) : null}
      {archivedList.length === 0 ? null : (
        <div className={styles['archive']}>
          <ArchiveToggle
            label={t('photo_gallery.archived')}
            count={archivedList.length}
            shown={showArchived}
            onToggle={() => {
              setShowArchived((shown) => !shown);
            }}
          />
          {showArchived ? (
            <ArchivedPhotoList
              label={t('archived_photos.archived_photos')}
              showPlace={false}
              entries={archivedList.map((photo) => ({ photo, restorable: true }))}
            />
          ) : null}
        </div>
      )}
      {picked.length === 0 ? null : (
        <PhotoUploadSheet
          picks={picked}
          point={point}
          onUpload={(entries) => {
            void addFiles(entries, point);
          }}
          onCancel={clearPick}
        />
      )}
      {open === undefined ? null : (
        <PhotoViewer
          photo={open}
          onClose={() => {
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}
