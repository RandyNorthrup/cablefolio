// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState } from 'react';
import { ATTACHMENT_TITLE_MAX_LENGTH } from '../../shared/constants.ts';
import { formatWhen } from '../../shared/date-format.ts';
import {
  type Attachment,
  ATTACHMENT_ACCEPT,
  ATTACHMENT_KIND_LABELS,
  ATTACHMENT_KINDS,
  attachmentFileHref,
  type AttachmentKind,
  attachmentLabel,
  type AttachmentNodeType,
  attachmentPatchSchema,
  formatDuration,
  formatFileSize,
  isMediaKind,
  mediaKindOf,
} from '../../shared/schemas/attachment.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  useArchiveAttachment,
  useAttachments,
  useDeleteAttachment,
  useRestoreAttachment,
  useUpdateAttachment,
  useUploadAttachment,
} from '../api/attachments.ts';
import { ApiError } from '../api/http.ts';
import { useMayWrite } from '../auth/session.ts';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { t } from '../i18n/index.ts';
import { nodeSegment } from '../navigation.ts';
import { readDuration } from '../photos/duration.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './Attachments.module.css';
import { DeleteForGoodSheet } from './ConfirmSheet.tsx';
import { FormActions, SelectField, TextField } from './form/fields.tsx';
import { useSubmit } from './form/use-submit.ts';
import { errorsFromApi } from './form/validation.ts';
import { Help } from './Help.tsx';
import { Icon } from './Icon.tsx';
import { ArchiveActions, ArchiveBadge, ArchiveToggle } from './PhotoViewer.tsx';
import { RelationshipButton } from './Relationships.tsx';
import { RowAction } from './RowAction.tsx';
import { SectionAction, SectionHelp } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusMessage } from './StatusMessage.tsx';

// The files on a node: a list (what kind, its title or name, its size, who
// added it and when), each opening in a new tab through the file route,
// which needs the session. A picked file waits in a panel for its kind and
// an optional title before it goes up. A file is archived with a reason
// rather than deleted, the way a photo is, and sits behind a toggle
// beneath the current ones; a manager alone deletes an archived file for
// good.

interface AttachmentsProps {
  readonly nodeType: AttachmentNodeType;
  readonly nodeId: string;
}

const KIND_OPTIONS = ATTACHMENT_KINDS.map((kind) => ({
  value: kind,
  label: ATTACHMENT_KIND_LABELS[kind],
}));
const DEFAULT_KIND: AttachmentKind = 'other';

function describeFailure(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  return 'The file could not be uploaded. Check your connection and try again.';
}

/** The chosen kind from a select's value; the list is the schema's, so any other value is a bug. */
function asKind(value: string): AttachmentKind {
  const kind = ATTACHMENT_KINDS.find((entry) => entry === value);
  if (kind === undefined) {
    throw new Error(`Unknown attachment kind: ${value}`);
  }
  return kind;
}

/**
 * A memo's run time, read from the picked file the moment a memo kind is
 * chosen. It never blocks the upload: a browser that will not decode the file
 * answers null and the row says the length is unknown.
 */
function usePickedDuration(file: File, kind: AttachmentKind): number | null {
  // The reading is kept beside the element it was read with, so switching the
  // kind from video to audio never shows the previous file's length while the
  // new reading is still in flight.
  const [read, setRead] = useState<{ element: string; seconds: number | null } | null>(null);
  const element = isMediaKind(kind) ? kind : null;
  useEffect(() => {
    let live = true;
    if (element !== null) {
      readDuration(file, element)
        .then((seconds) => {
          if (live) {
            setRead({ element, seconds });
          }
        })
        .catch((error: unknown) => {
          console.warn('The length of this recording could not be read', error);
        });
    }
    return () => {
      live = false;
    };
  }, [file, element]);
  return element !== null && read?.element === element ? read.seconds : null;
}

interface UploadSheetProps {
  readonly file: File;
  /** The kind the sheet opens on; the floor-plan section opens it on `plan`. */
  readonly initialKind?: AttachmentKind;
  readonly onUpload: (kind: AttachmentKind, title: string, durationSeconds: number | null) => void;
  readonly onCancel: () => void;
}

/** A picked file before it goes up: what kind it is, and a title if the name alone will not do. */
export function UploadSheet({
  file,
  initialKind = DEFAULT_KIND,
  onUpload,
  onCancel,
}: UploadSheetProps) {
  const [kind, setKind] = useState<string>(initialKind);
  const [title, setTitle] = useState('');
  const chosen = asKind(kind);
  const durationSeconds = usePickedDuration(file, chosen);
  const length = formatDuration(durationSeconds);
  return (
    <Sheet title={t('attachments.add_file')} onClose={onCancel} initialFocus="first-field">
      <form
        aria-label={t('attachments.add_file')}
        onSubmit={(event) => {
          event.preventDefault();
          onUpload(chosen, title.trim(), durationSeconds);
        }}
      >
        <p className={styles['picked']}>
          <Icon name="file-text" />
          <span>
            {file.name} · {formatFileSize(file.size)}
            {isMediaKind(chosen) ? ` · ${length === '' ? 'length unknown' : length}` : ''}
          </span>
        </p>
        <SelectField
          label={t('attachments.kind')}
          value={kind}
          onChange={setKind}
          options={KIND_OPTIONS}
        />
        <TextField
          label={t('attachments.title')}
          value={title}
          onChange={setTitle}
          placeholder={t('attachments.shown_instead_of_the_file')}
          hint={`Up to ${String(ATTACHMENT_TITLE_MAX_LENGTH)} characters`}
        />
        {/* Every form sheet's footer, in its order: in reach at the foot of
            the sheet, Upload first on a phone and last on a desktop. */}
        <FormActions
          submitLabel={t('attachments.upload_file')}
          pending={false}
          onCancel={onCancel}
        />
      </form>
    </Sheet>
  );
}

interface DeleteConfirmProps {
  readonly attachment: Attachment;
  readonly onDeleted: () => void;
  readonly onBack: () => void;
}

/** Takes the file sheet's place while a manager confirms; Cancel brings the sheet back. */
function DeleteConfirm({ attachment, onDeleted, onBack }: DeleteConfirmProps) {
  const remove = useDeleteAttachment(attachment.id, onDeleted);
  const error = remove.isError ? errorsFromApi(remove.error)['_form'] : undefined;
  return (
    <DeleteForGoodSheet
      title={t('attachments.delete_file_for_good')}
      groupLabel="Confirm deleting file for good"
      pending={remove.isPending}
      error={error}
      onConfirm={() => {
        remove.mutate();
      }}
      onClose={onBack}
    >
      {t('attachments.this_removes')} {attachmentLabel(attachment)}{' '}
      {t('attachments.and_its_archive_record_this')}
    </DeleteForGoodSheet>
  );
}

interface FileSheetProps {
  readonly attachment: Attachment;
  readonly onClose: () => void;
}

/**
 * One file in a sheet: its facts, the title and kind to edit, and archiving
 * with a reason for a current file; the archive record, restore, and (for
 * managers) delete for good for an archived one.
 */
function FileSheet({ attachment, onClose }: FileSheetProps) {
  const update = useUpdateAttachment(attachment.id);
  const archive = useArchiveAttachment(attachment.id);
  const restore = useRestoreAttachment(attachment.id);
  const [title, setTitle] = useState(attachment.title);
  const [kind, setKind] = useState<string>(attachment.kind);
  const [deleting, setDeleting] = useState(false);
  const [saved, setSaved] = useState(false);
  const form = useSubmit(attachmentPatchSchema, update);

  if (deleting) {
    return (
      <DeleteConfirm
        attachment={attachment}
        onDeleted={onClose}
        onBack={() => {
          setDeleting(false);
        }}
      />
    );
  }

  return (
    <Sheet title={t('attachments.file')} onClose={onClose}>
      <p className={styles['facts']}>
        <a href={attachmentFileHref(attachment.id)} target="_blank" rel="noopener noreferrer">
          {attachment.filename}
        </a>
        {' · '}
        {formatFileSize(attachment.sizeBytes)}
        {isMediaKind(attachment.kind)
          ? ` · ${formatDuration(attachment.durationSeconds) === '' ? 'length unknown' : formatDuration(attachment.durationSeconds)}`
          : ''}
        {' · added by '}
        {shownName(attachment)}{' '}
        <time dateTime={attachment.createdAt}>{formatWhen(attachment.createdAt)}</time>
      </p>
      <MediaPlayer attachment={attachment} />
      <ArchiveBadge record={attachment} />
      <form
        className={styles['edit']}
        aria-label={t('attachments.edit_file')}
        onSubmit={(event) => {
          event.preventDefault();
          form.submit({ title, kind }, () => {
            setSaved(true);
          });
        }}
      >
        <SelectField
          label={t('attachments.kind')}
          value={kind}
          onChange={(value) => {
            setKind(value);
            setSaved(false);
          }}
          options={KIND_OPTIONS}
          error={form.errors['kind']}
        />
        <TextField
          label={t('attachments.title')}
          value={title}
          onChange={(value) => {
            setTitle(value);
            setSaved(false);
          }}
          error={form.errors['title']}
        />
        <div className={styles['row']}>
          <button className={buttons['primary']} type="submit" disabled={form.pending}>
            {form.pending ? 'Saving…' : 'Save file'}
          </button>
          {saved ? (
            <p className={styles['saved']} role="status">
              <Icon name="check" />
              {t('attachments.file_saved')}
            </p>
          ) : null}
          {form.errors['_form'] === undefined ? null : (
            <p className={confirm['error']} role="alert">
              {form.errors['_form']}
            </p>
          )}
        </div>
      </form>
      <ArchiveActions
        what="file"
        path={`/api/attachments/${attachment.id}`}
        nodeType={attachment.nodeType}
        archived={attachment.archivedAt !== null}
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

interface RowProps {
  readonly attachment: Attachment;
  readonly onOpen: () => void;
}

/**
 * A memo played where it is listed: the browser's own controls, over the same
 * session-only file route the download uses. Nothing is preloaded — a Files
 * section may hold several memos and a phone on mobile data should fetch a clip
 * only when someone presses play.
 */
function MediaPlayer({ attachment }: { readonly attachment: Attachment }) {
  // The kind the bytes are is also the element that plays them.
  const element = mediaKindOf(attachment.contentType);
  if (element === null) {
    return null;
  }
  const label = `${ATTACHMENT_KIND_LABELS[attachment.kind]}: ${attachmentLabel(attachment)}`;
  const source = attachmentFileHref(attachment.id);
  /* eslint-disable jsx-a11y/media-has-caption -- a memo is a recording a technician
     made on site seconds ago; there is no caption file to point a <track> at and
     inventing an empty one would announce captions that do not exist. The title
     and the person's own words in it are the record. */
  if (element === 'video') {
    return (
      <video
        className={`${styles['player'] ?? ''} ${styles['video-player'] ?? ''}`}
        controls
        preload="none"
        aria-label={label}
      >
        <source src={source} type={attachment.contentType} />
      </video>
    );
  }
  return (
    <audio className={styles['player']} controls preload="none" aria-label={label}>
      <source src={source} type={attachment.contentType} />
    </audio>
  );
  /* eslint-enable jsx-a11y/media-has-caption */
}

/**
 * One file: the kind chip, its name (a link to the bytes), its size, who and
 * when, and a way to its sheet for an account that may change the file — the
 * sheet edits it, archives it, or restores it, none of which a field seat does;
 * the row itself says all the sheet would show it.
 */
function Row({ attachment, onOpen }: RowProps) {
  const mayWrite = useMayWrite();
  const label = attachmentLabel(attachment);
  const length = formatDuration(attachment.durationSeconds);
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-body']}>
        <span className={surfaces['chip']}>{ATTACHMENT_KIND_LABELS[attachment.kind]}</span>
        <div className={styles['body']}>
          <a
            className={styles['name']}
            href={attachmentFileHref(attachment.id)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {label}
          </a>
          <p className={styles['meta']}>
            {attachment.title === '' ? '' : `${attachment.filename} · `}
            {formatFileSize(attachment.sizeBytes)}
            {isMediaKind(attachment.kind)
              ? ` · ${length === '' ? 'length unknown' : length}`
              : ''}{' '}
            · {shownName(attachment)} ·{' '}
            <time dateTime={attachment.createdAt}>{formatWhen(attachment.createdAt)}</time>
          </p>
          <MediaPlayer attachment={attachment} />
          <ArchiveBadge record={attachment} />
        </div>
      </div>
      {/* One strip, so the pair moves under the words together when the row
          is narrow, rather than squeezing the name to a column a word wide
          ("Runnin" over "g config" on a phone). */}
      <div className={surfaces['row-actions']}>
        {attachment.archivedAt === null ? (
          <RelationshipButton type="attachment" id={attachment.id} name={label} />
        ) : null}
        {mayWrite({
          method: 'PATCH',
          path: `/api/attachments/${attachment.id}`,
        }) ? (
          attachment.archivedAt === null ? (
            <RowAction kind="edit" label={`Edit file: ${label}`} onClick={onOpen} />
          ) : (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Open archived file: ${label}`}
              onClick={onOpen}
            >
              {t('attachments.open')}
            </button>
          )
        ) : null}
      </div>
    </li>
  );
}

export function Attachments({ nodeType, nodeId }: AttachmentsProps) {
  const attachments = useAttachments(nodeType, nodeId);
  const archived = useAttachments(nodeType, nodeId, true);
  const upload = useUploadAttachment(nodeType, nodeId);
  // A field seat files a run's tester files and nothing else.
  const mayWrite = useMayWrite();
  const adds = mayWrite({
    method: 'POST',
    path: `/api/${nodeSegment(nodeType)}/${nodeId}/attachments`,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const clearPick = () => {
    setPicked(null);
    if (inputRef.current !== null) {
      inputRef.current.value = '';
    }
  };

  const list = attachments.data?.attachments ?? [];
  const archivedList = archived.data?.attachments ?? [];
  const open = [...list, ...archivedList].find((attachment) => attachment.id === openId);

  return (
    <div className={styles['files']}>
      {adds ? (
        <>
          <input
            ref={inputRef}
            className={surfaces['file-input']}
            type="file"
            accept={ATTACHMENT_ACCEPT}
            aria-label={t('attachments.choose_file')}
            disabled={upload.isPending}
            onChange={(event) => {
              setPicked(event.target.files?.[0] ?? null);
            }}
          />
          <SectionAction>
            <button
              className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={upload.isPending}
              onClick={() => {
                inputRef.current?.click();
              }}
            >
              <Icon name="plus" />
              <span>{upload.isPending ? 'Uploading…' : 'Add file'}</span>
            </button>
          </SectionAction>
        </>
      ) : null}
      <SectionHelp>
        <Help label={t('attachments.files')} guide={GUIDE_SECTIONS.files}>
          <p>{t('attachments.pdf_image_text_csv_json')}</p>
        </Help>
      </SectionHelp>
      {uploadError === null ? null : <StatusMessage tone="error">{uploadError}</StatusMessage>}
      {attachments.isPending ? (
        <StatusMessage landing>{t('attachments.loading_files')}</StatusMessage>
      ) : null}
      {attachments.isError ? (
        <StatusMessage tone="error">{t('attachments.the_files_could_not_be')}</StatusMessage>
      ) : null}
      {attachments.data !== undefined && list.length === 0 ? (
        <div className={surfaces['empty']}>
          <Icon name="file-text" size="1.5rem" />
          <p>{t('attachments.no_files_yet')}</p>
        </div>
      ) : null}
      {list.length === 0 ? null : (
        <ul className={surfaces['rows']} aria-label={t('attachments.files_2')}>
          {list.map((attachment) => (
            <Row
              key={attachment.id}
              attachment={attachment}
              onOpen={() => {
                setOpenId(attachment.id);
              }}
            />
          ))}
        </ul>
      )}
      {archived.isError ? (
        <StatusMessage tone="error">{t('attachments.the_archived_files_could_not')}</StatusMessage>
      ) : null}
      {archivedList.length === 0 ? null : (
        <div className={styles['archive']}>
          <ArchiveToggle
            label={t('attachments.archived_files')}
            count={archivedList.length}
            shown={showArchived}
            onToggle={() => {
              setShowArchived((shown) => !shown);
            }}
          />
          {showArchived ? (
            <ul className={surfaces['rows']} aria-label={t('attachments.archived_files_2')}>
              {archivedList.map((attachment) => (
                <Row
                  key={attachment.id}
                  attachment={attachment}
                  onOpen={() => {
                    setOpenId(attachment.id);
                  }}
                />
              ))}
            </ul>
          ) : null}
        </div>
      )}
      {picked === null ? null : (
        <UploadSheet
          file={picked}
          onUpload={(kind, title, durationSeconds) => {
            const file = picked;
            clearPick();
            setUploadError(null);
            upload.mutate(
              { file, kind, title, durationSeconds },
              {
                onError: (error: unknown) => {
                  setUploadError(describeFailure(error));
                },
              },
            );
          }}
          onCancel={clearPick}
        />
      )}
      {open === undefined ? null : (
        <FileSheet
          attachment={open}
          onClose={() => {
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}
