// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { PHOTO_CAPTION_MAX_LENGTH } from '../../shared/constants.ts';
import { formatClock } from '../../shared/date-format.ts';
import { formatPhotoPoint, formatTakenAt, type PhotoPoint } from '../../shared/schemas/photo.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import fields from './form/fields.module.css';
import { TagsField } from './form/TagsField.tsx';
import styles from './PhotoUploadSheet.module.css';
import { Sheet } from './Sheet.tsx';
import { StatusMessage } from './StatusMessage.tsx';
import type { Annotation } from '../photos/annotate.ts';

// Picked photos before they go up: each with an optional caption, tags, and
// any marks drawn on it, so a photo is named, labeled, and pointed at as
// it is added rather than found again later. Previews come from object URLs
// where the browser offers them; the date under each is what the file's own
// EXIF said, read before the resize strips it.
//
// The drawing canvas is a separate chunk, fetched only when someone taps
// Annotate, so an upload that is only captioned costs nothing extra.

const PhotoAnnotator = lazy(async () => {
  const module = await import('../photos/PhotoAnnotator.tsx');
  return { default: module.PhotoAnnotator };
});

/** A picked file with the taken-at date read from it. */
export interface PickedPhoto {
  readonly file: File;
  readonly takenAt: string | null;
}

export interface CaptionedFile {
  readonly file: File;
  readonly caption: string;
  readonly tags: readonly string[];
  readonly takenAt: string | null;
  /** Marks to burn into the image on upload; empty when nothing was drawn. */
  readonly shapes: readonly Annotation[];
}

interface PhotoUploadSheetProps {
  readonly picks: readonly PickedPhoto[];
  /**
   * Where the device was when these were picked, or null when no position was
   * allowed or found. It is shown once for the batch, since one ask a session
   * stamps every photo of that visit with the same reading.
   */
  readonly point: PhotoPoint | null;
  readonly onUpload: (entries: readonly CaptionedFile[]) => void;
  readonly onCancel: () => void;
}

function previewUrls(files: readonly File[]): string[] {
  return typeof URL.createObjectURL === 'function'
    ? files.map((file) => URL.createObjectURL(file))
    : [];
}

/** The list with one entry replaced: the per-photo caption, tags, and marks. */
function replaceAt<T>(list: readonly T[], index: number, value: T): T[] {
  return list.map((entry, at) => (at === index ? value : entry));
}

/** "Annotate" until something is drawn, then how many marks are on it. */
function annotateLabel(shapes: readonly Annotation[]): string {
  if (shapes.length === 0) {
    return 'Annotate';
  }
  return shapes.length === 1 ? 'Annotated: 1 mark' : `Annotated: ${String(shapes.length)} marks`;
}

export function PhotoUploadSheet({ picks, point, onUpload, onCancel }: PhotoUploadSheetProps) {
  const files = useMemo(() => picks.map((pick) => pick.file), [picks]);
  const [captions, setCaptions] = useState<string[]>(() => picks.map(() => ''));
  const [tags, setTags] = useState<readonly (readonly string[])[]>(() => picks.map(() => []));
  const [shapes, setShapes] = useState<readonly (readonly Annotation[])[]>(() =>
    picks.map(() => []),
  );
  const [annotating, setAnnotating] = useState<number | null>(null);
  const previews = useMemo(() => previewUrls(files), [files]);
  useEffect(
    () => () => {
      for (const url of previews) {
        URL.revokeObjectURL(url);
      }
    },
    [previews],
  );
  const count = picks.length;
  const title = count === 1 ? 'Add photo' : `Add ${String(count)} photos`;
  const drawingOn = annotating === null ? undefined : picks[annotating];

  return (
    <Sheet title={title} onClose={onCancel} initialFocus="first-field">
      <form
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault();
          onUpload(
            picks.map((pick, index) => ({
              file: pick.file,
              takenAt: pick.takenAt,
              caption: (captions[index] ?? '').trim(),
              tags: tags[index] ?? [],
              shapes: shapes[index] ?? [],
            })),
          );
        }}
      >
        <p className={styles['lead']}>{t('photo_upload_sheet.captions_tags_and_marks_are')}</p>
        <p className={styles['where']}>
          {point === null
            ? 'Location not recorded — the upload goes ahead without one.'
            : `Taken at ${formatPhotoPoint(point)}`}
        </p>
        <ul className={styles['list']}>
          {picks.map((pick, index) => {
            const id = `photo-caption-${String(index)}`;
            const preview = previews[index];
            return (
              <li key={`${pick.file.name}-${String(index)}`} className={styles['row']}>
                {preview === undefined ? (
                  <span className={styles['placeholder']} aria-hidden="true" />
                ) : (
                  <img className={styles['preview']} src={preview} alt="" />
                )}
                <div className={styles['field']}>
                  <label className={fields['label']} htmlFor={id}>
                    {t('photo_upload_sheet.caption_for')} {pick.file.name}
                  </label>
                  <input
                    id={id}
                    className={fields['input']}
                    value={captions[index] ?? ''}
                    maxLength={PHOTO_CAPTION_MAX_LENGTH}
                    placeholder={t('photo_upload_sheet.what_this_shows_optional')}
                    onChange={(event) => {
                      setCaptions((previous) => replaceAt(previous, index, event.target.value));
                    }}
                  />
                  <p className={styles['taken']}>{formatTakenAt(pick.takenAt, formatClock)}</p>
                  <TagsField
                    label={`Tags for ${pick.file.name}`}
                    tags={tags[index] ?? []}
                    onChange={(next) => {
                      setTags((previous) => replaceAt(previous, index, next));
                    }}
                  />
                  <button
                    className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    onClick={() => {
                      setAnnotating(index);
                    }}
                  >
                    {annotateLabel(shapes[index] ?? [])}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        <div className={fields['actions']}>
          <div className={fields['buttons']}>
            <button className={fields['primary']} type="submit">
              {count === 1 ? 'Upload photo' : `Upload ${String(count)} photos`}
            </button>
            <button className={buttons['secondary']} type="button" onClick={onCancel}>
              {t('checklist_steps.cancel')}
            </button>
          </div>
        </div>
      </form>
      {drawingOn === undefined || annotating === null ? null : (
        <Suspense
          fallback={
            <StatusMessage>{t('photo_upload_sheet.loading_the_drawing_tools')}</StatusMessage>
          }
        >
          <PhotoAnnotator
            title={`Annotate ${drawingOn.file.name}`}
            source={drawingOn.file}
            onDone={(drawn) => {
              setShapes((previous) => replaceAt(previous, annotating, [...drawn]));
              setAnnotating(null);
            }}
            onCancel={() => {
              setAnnotating(null);
            }}
          />
        </Suspense>
      )}
    </Sheet>
  );
}
