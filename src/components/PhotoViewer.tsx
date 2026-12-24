// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, Suspense, useState } from 'react';
import { PHOTO_ANNOTATED_REASON } from '../../shared/constants.ts';
import { formatClock, formatWhen } from '../../shared/date-format.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  type ArchiveInput,
  archiveInputSchema,
  formatPhotoPoint,
  formatTakenAt,
  type Photo,
  photoPatchSchema,
  photoPointLinks,
} from '../../shared/schemas/photo.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  fetchPhotoImage,
  useArchivePhoto,
  useDeletePhoto,
  usePhotoSource,
  useRestorePhoto,
  useUpdatePhoto,
  useUploadPhoto,
} from '../api/photos.ts';
import { useMayWrite, useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { nodeSegment } from '../navigation.ts';
import { type Annotation, burnIn } from '../photos/annotate.ts';
import { preparePhoto } from '../photos/prepare.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import { DeleteForGoodSheet } from './ConfirmSheet.tsx';
import { TextField } from './form/fields.tsx';
import { type FormMutation, useSubmit } from './form/use-submit.ts';
import { errorsFromApi } from './form/validation.ts';
import { Icon } from './Icon.tsx';
import { NODE_KINDS } from './node-kinds.ts';
import styles from './PhotoViewer.module.css';
import { Sheet } from './Sheet.tsx';
import { StatusMessage } from './StatusMessage.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

// A photo is archived rather than deleted: the person, the time, and a
// reason are recorded, and the photo moves to the node's archived list. An
// archived photo can be restored while its node exists; only a manager can
// delete one for good, and only once it is archived. Files (Attachments)
// are archived the same way and share the badge, the actions, and the
// archived-list toggle.

interface ArchiveBadgeProps {
  /** A photo or a file: what the archive wrote on it. */
  readonly record: Pick<
    Photo,
    'archivedAt' | 'archivedByUsername' | 'archivedByDisplayName' | 'archiveReason'
  >;
}

/** "Archived <date> by <name>: <reason>"; nothing for a current photo or file. */
export function ArchiveBadge({ record }: ArchiveBadgeProps) {
  if (record.archivedAt === null) {
    return null;
  }
  return (
    <p className={styles['archived']}>
      <span className={styles['pill']}>{t('custom_types.archived')}</span>{' '}
      <time dateTime={record.archivedAt}>{formatWhen(record.archivedAt)}</time>{' '}
      {t('credential_exchange.by')}{' '}
      <strong>
        {shownName({
          username: record.archivedByUsername,
          displayName: record.archivedByDisplayName,
        })}
      </strong>
      : {record.archiveReason}
    </p>
  );
}

/** Whether the signed-in account may delete an archived photo or file for good (the Worker refuses too). */
function useIsManager(): boolean {
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  return role !== undefined && canManageUsers(role);
}

interface ArchiveReasonFormProps {
  /** What is being archived, in the person's words: "photo", "file". */
  readonly what: string;
  readonly mutation: FormMutation<ArchiveInput>;
  readonly onArchived: () => void;
  readonly onCancel: () => void;
}

/** The reason is required: an archive without one is refused here and by the Worker. */
function ArchiveReasonForm({ what, mutation, onArchived, onCancel }: ArchiveReasonFormProps) {
  const form = useSubmit(archiveInputSchema, mutation);
  const [reason, setReason] = useState('');
  return (
    <form
      className={confirm['confirm']}
      aria-label={`Archive ${what}`}
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ reason }, onArchived);
      }}
    >
      <p className={confirm['text']}>
        {t('expiring_records.the')} {what} {t('photo_viewer.leaves_this_page_and_is')}
      </p>
      <TextField
        label={t('organization_platform_sections.reason')}
        value={reason}
        onChange={setReason}
        multiline
        required
        error={form.errors['reason']}
      />
      {form.errors['_form'] === undefined ? null : (
        <p className={confirm['error']} role="alert">
          {form.errors['_form']}
        </p>
      )}
      <div className={confirm['buttons']}>
        <button className={buttons['primary']} type="submit" disabled={form.pending}>
          {form.pending ? 'Archiving…' : `Archive ${what}`}
        </button>
        <button className={buttons['secondary']} type="button" onClick={onCancel}>
          {t('checklist_steps.cancel')}
        </button>
      </div>
    </form>
  );
}

interface ArchiveActionsProps {
  /** What is being archived, in the person's words: "photo", "file". */
  readonly what: string;
  /** The record's own route (`/api/photos/:id`); its archive and restore hang off it. */
  readonly path: string;
  /** The kind of node it hangs off, for the sentence when that node is gone. */
  readonly nodeType: NodeType;
  readonly archived: boolean;
  /** False when the node is gone, so there is nothing to restore to. */
  readonly restorable?: boolean;
  readonly restore: FormMutation<undefined>;
  readonly archive: FormMutation<ArchiveInput>;
  /** After an archive or a restore has landed: the sheet closes. */
  readonly onDone: () => void;
  /** A manager asked to delete for good; the caller shows the confirm. */
  readonly onDelete: () => void;
}

/**
 * The bottom of a photo's or a file's sheet: "Archive…" and the reason form for
 * a current one; Restore (while the node exists) and, for a manager, "Delete
 * permanently" for an archived one. A field seat archives and restores nothing,
 * so it is offered neither.
 */
export function ArchiveActions({
  what,
  path,
  nodeType,
  archived,
  restorable = true,
  restore,
  archive,
  onDone,
  onDelete,
}: ArchiveActionsProps) {
  const manager = useIsManager();
  const mayWrite = useMayWrite();
  const [archiving, setArchiving] = useState(false);
  if (archived) {
    const restores = mayWrite({ method: 'POST', path: `${path}/restore` });
    if (restorable && !restores && !manager) {
      return null;
    }
    return (
      <div className={styles['row']}>
        {restorable && restores ? (
          <button
            className={buttons['secondary']}
            type="button"
            disabled={restore.isPending}
            onClick={() => {
              restore.mutate(undefined, { onSuccess: onDone });
            }}
          >
            {restore.isPending ? 'Restoring…' : 'Restore'}
          </button>
        ) : null}
        {restorable ? null : (
          <p className={styles['gone']}>
            {t('expiring_records.the')} {NODE_KINDS[nodeType].label} {t('history.this')} {what}{' '}
            {t('photo_viewer.belonged_to_is_gone_so')}
          </p>
        )}
        {manager ? (
          <button className={buttons['danger']} type="button" onClick={onDelete}>
            <Icon name="trash" />
            {t('photo_viewer.delete_permanently')}
          </button>
        ) : null}
      </div>
    );
  }
  if (!mayWrite({ method: 'POST', path: `${path}/archive` })) {
    return null;
  }
  if (archiving) {
    return (
      <ArchiveReasonForm
        what={what}
        mutation={archive}
        onArchived={onDone}
        onCancel={() => {
          setArchiving(false);
        }}
      />
    );
  }
  return (
    <button
      className={buttons['danger']}
      type="button"
      onClick={() => {
        setArchiving(true);
      }}
    >
      <Icon name="box" />
      {t('photo_viewer.archive')}
    </button>
  );
}

interface ArchiveToggleProps {
  /** What the archived list holds: "archived", "archived files". */
  readonly label: string;
  readonly count: number;
  readonly shown: boolean;
  readonly onToggle: () => void;
}

/** "Show archived photos (3)" / "Hide archived photos (3)": the disclosure above a node's archived list. */
export function ArchiveToggle({ label, count, shown, onToggle }: ArchiveToggleProps) {
  return (
    <button
      className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
      type="button"
      aria-expanded={shown}
      onClick={onToggle}
    >
      <Icon name="box" />
      {shown ? 'Hide' : 'Show'} {label} ({count})
    </button>
  );
}

interface DeleteConfirmProps {
  readonly photo: Photo;
  readonly onDeleted: () => void;
  readonly onBack: () => void;
}

/** Takes the viewer's place while a manager confirms; Cancel brings the viewer back. */
function PhotoDeleteConfirm({ photo, onDeleted, onBack }: DeleteConfirmProps) {
  const remove = useDeletePhoto(photo.id, onDeleted);
  const error = remove.isError ? errorsFromApi(remove.error)['_form'] : undefined;
  return (
    <DeleteForGoodSheet
      title={t('photo_viewer.delete_photo_for_good')}
      groupLabel="Confirm deleting photo for good"
      pending={remove.isPending}
      error={error}
      onConfirm={() => {
        remove.mutate();
      }}
      onClose={onBack}
    >
      {t('photo_viewer.this_removes_the_photo')}
      {photo.caption === '' ? '' : ` "${photo.caption}"`}{' '}
      {t('attachments.and_its_archive_record_this')}
    </DeleteForGoodSheet>
  );
}

const PhotoAnnotator = lazy(async () => {
  const module = await import('../photos/PhotoAnnotator.tsx');
  return { default: module.PhotoAnnotator };
});

interface AnnotateActionProps {
  readonly photo: Photo;
  readonly onReplaced: () => void;
}

function describeAnnotateFailure(error: unknown): string {
  return error instanceof Error ? error.message : 'The annotated copy could not be saved.';
}

/**
 * Marking up a photo that is already filed. The original is never drawn
 * over: the marked-up image is uploaded as a new photo of the same node,
 * carrying the same caption, tags, and taken-at date, and the original is
 * archived with the reason saying what replaced it — so the picture as it
 * came off the camera is still there to read.
 */
function AnnotateAction({ photo, onReplaced }: AnnotateActionProps) {
  const upload = useUploadPhoto(photo.nodeType, photo.nodeId);
  const archive = useArchivePhoto(photo.id);
  const [source, setSource] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const load = async () => {
    setFailure(null);
    setBusy(true);
    try {
      setSource(await fetchPhotoImage(photo.id));
    } catch (error: unknown) {
      setFailure(describeAnnotateFailure(error));
    } finally {
      setBusy(false);
    }
  };

  const save = async (image: Blob, shapes: readonly Annotation[]) => {
    setBusy(true);
    try {
      const prepared = await preparePhoto(image, burnIn(shapes));
      await upload.mutateAsync({
        prepared,
        caption: photo.caption,
        tags: photo.tags,
        takenAt: photo.takenAt,
        // The marked-up copy stands for the same picture, so it keeps where
        // the original was taken rather than where the marking was done.
        point: photo.point,
        annotated: true,
      });
      await archive.mutateAsync({ reason: PHOTO_ANNOTATED_REASON });
      onReplaced();
    } catch (error: unknown) {
      setFailure(describeAnnotateFailure(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        className={buttons['secondary']}
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        <Icon name="pencil" />
        {busy ? 'Working…' : 'Annotate…'}
      </button>
      {failure === null ? null : (
        <p className={confirm['error']} role="alert">
          {failure}
        </p>
      )}
      {source === null ? null : (
        <Suspense
          fallback={
            <StatusMessage>{t('photo_upload_sheet.loading_the_drawing_tools')}</StatusMessage>
          }
        >
          <PhotoAnnotator
            title={t('photo_viewer.annotate_photo')}
            source={source}
            onDone={(shapes) => {
              const image = source;
              setSource(null);
              if (shapes.length > 0) {
                void save(image, shapes);
              }
            }}
            onCancel={() => {
              setSource(null);
            }}
          />
        </Suspense>
      )}
    </>
  );
}

/**
 * Where the photo was taken: the reading exactly as the browser gave it, with
 * its accuracy, and links that open it in the phone's own maps app. A photo
 * with no position says so rather than showing an empty line, so "nothing was
 * recorded" is never confused with "it was taken here".
 */
export function PhotoPlace({ photo }: { readonly photo: Pick<Photo, 'point'> }) {
  const { point } = photo;
  if (point === null) {
    return <p className={styles['where']}>{formatPhotoPoint(null)}</p>;
  }
  return (
    <p className={styles['where']}>
      <Icon name="map-pin" />
      <span>{formatPhotoPoint(point)}</span>
      {photoPointLinks(point).map((link) => (
        <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer">
          {link.label}
        </a>
      ))}
    </p>
  );
}

interface PhotoViewerProps {
  readonly photo: Photo;
  readonly onClose: () => void;
  /** False when the node the photo belonged to is gone, so there is nothing to restore it to. */
  readonly restorable?: boolean;
}

/**
 * Full-size view of one photo in a sheet: caption editing, and archiving
 * with a reason for a current photo; the archive record, restore, and (for
 * managers) delete for good for an archived one.
 */
export function PhotoViewer({ photo, onClose, restorable = true }: PhotoViewerProps) {
  const update = useUpdatePhoto(photo.id);
  const restore = useRestorePhoto(photo.id);
  const archive = useArchivePhoto(photo.id);
  const source = usePhotoSource(photo);
  const [caption, setCaption] = useState(photo.caption);
  const [deleting, setDeleting] = useState(false);
  const [saved, setSaved] = useState(false);
  const captionForm = useSubmit(photoPatchSchema, update);
  const mayWrite = useMayWrite();
  // Marking up a filed photo files a marked-up copy and archives the original,
  // and a field seat archives nothing: it marks a photo up as it takes it
  // (PhotoUploadSheet) instead.
  const annotates =
    photo.archivedAt === null &&
    mayWrite({
      method: 'POST',
      path: `/api/${nodeSegment(photo.nodeType)}/${photo.nodeId}/photos`,
    }) &&
    mayWrite({ method: 'POST', path: `/api/photos/${photo.id}/archive` });

  if (deleting) {
    return (
      <PhotoDeleteConfirm
        photo={photo}
        onDeleted={onClose}
        onBack={() => {
          setDeleting(false);
        }}
      />
    );
  }

  return (
    <Sheet title={t('photo_viewer.photo')} onClose={onClose} wide>
      <img
        className={styles['image']}
        src={source.file}
        alt={photo.caption}
        width={photo.width}
        height={photo.height}
      />
      <p className={styles['meta']}>
        {String(photo.width)} × {String(photo.height)} {t('photo_viewer.px')}{' '}
        {formatTakenAt(photo.takenAt, formatClock)}
      </p>
      <PhotoPlace photo={photo} />
      {photo.tags.length === 0 ? null : (
        <ul className={styles['tags']} aria-label={t('node_tags.tags')}>
          {photo.tags.map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </ul>
      )}
      <ArchiveBadge record={photo} />
      <form
        className={styles['caption']}
        aria-label={t('photo_viewer.edit_caption')}
        onSubmit={(event) => {
          event.preventDefault();
          captionForm.submit({ caption }, () => {
            setSaved(true);
          });
        }}
      >
        <TextField
          label={t('photo_viewer.caption')}
          value={caption}
          onChange={(value) => {
            setCaption(value);
            setSaved(false);
          }}
          error={captionForm.errors['caption']}
        />
        <div className={styles['row']}>
          <button className={buttons['primary']} type="submit" disabled={captionForm.pending}>
            {captionForm.pending ? 'Saving…' : 'Save caption'}
          </button>
          {saved ? (
            <p className={styles['saved']} role="status">
              <Icon name="check" />
              {t('photo_viewer.caption_saved')}
            </p>
          ) : null}
          {captionForm.errors['_form'] === undefined ? null : (
            <p className={confirm['error']} role="alert">
              {captionForm.errors['_form']}
            </p>
          )}
        </div>
      </form>
      {annotates ? (
        <div className={styles['row']}>
          <AnnotateAction photo={photo} onReplaced={onClose} />
        </div>
      ) : null}
      <ArchiveActions
        what="photo"
        path={`/api/photos/${photo.id}`}
        nodeType={photo.nodeType}
        archived={photo.archivedAt !== null}
        restorable={restorable}
        restore={restore}
        archive={archive}
        onDone={onClose}
        onDelete={() => {
          setDeleting(true);
        }}
      />
    </Sheet>
  );
}
