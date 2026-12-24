// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { type Photo, photoThumbHref } from '../../shared/schemas/photo.ts';
import { useArchivedPhotos, useRestorePhoto } from '../api/photos.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { sectionHref } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ArchivedPhotos.module.css';
import { Icon } from './Icon.tsx';
import { NODE_KINDS } from './node-kinds.ts';
import { ArchiveBadge, PhotoViewer } from './PhotoViewer.tsx';

// The archive: photos kept for the record after the thing they showed
// changed or was deleted. A node's gallery lists its own archived photos
// beneath the current ones; a client's page lists every archived photo
// that ever hung beneath it, each with the node's name and path as they
// were when it was archived, so the record reads after the node is gone.

/** One archived photo and whether its node is still there to restore it to. */
export interface ArchivedEntry {
  readonly photo: Photo;
  readonly restorable: boolean;
}

function RestoreButton({ photo }: { readonly photo: Photo }) {
  const restore = useRestorePhoto(photo.id);
  return (
    <button
      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
      type="button"
      aria-label={`Restore photo${photo.caption === '' ? '' : `: ${photo.caption}`}`}
      disabled={restore.isPending}
      onClick={() => {
        restore.mutate();
      }}
    >
      {restore.isPending ? 'Restoring…' : 'Restore'}
    </button>
  );
}

/** "device Core switch · Acme › Clinic › Closet": where the photo hung, linked while the node exists. */
function Place({ photo, restorable }: ArchivedEntry) {
  const kind = NODE_KINDS[photo.nodeType];
  const above = photo.path
    .slice(0, -1)
    .map((entry) => entry.name)
    .join(' › ');
  return (
    <p className={styles['place']}>
      <Icon name={kind.icon} size="1rem" />
      <span>
        {restorable ? (
          <Link
            className={styles['node']}
            href={sectionHref(photo.nodeType, photo.nodeId, 'files')}
          >
            {photo.nodeName}
          </Link>
        ) : (
          <span className={styles['node']}>{photo.nodeName}</span>
        )}
        {restorable ? null : (
          <span className={styles['gone']}> {t('archived_photos.deleted')}</span>
        )}
        {above === '' ? null : <span className={styles['above']}> · {above}</span>}
      </span>
    </p>
  );
}

interface ArchivedPhotoListProps {
  readonly entries: readonly ArchivedEntry[];
  readonly label: string;
  /** Say which node each photo belonged to; a node's own gallery leaves this out. */
  readonly showPlace: boolean;
}

/** Rows of archived photos: the thumbnail opens the viewer; Restore is offered while the node exists. */
export function ArchivedPhotoList({ entries, label, showPlace }: ArchivedPhotoListProps) {
  const mayWrite = useMayWrite();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = entries.find((entry) => entry.photo.id === openId);
  return (
    <>
      <ul className={surfaces['rows']} aria-label={label}>
        {entries.map(({ photo, restorable }) => (
          <li key={photo.id} className={surfaces['row']}>
            <div className={surfaces['row-body']}>
              <button
                className={styles['thumb']}
                type="button"
                aria-label={
                  photo.caption === ''
                    ? 'Open archived photo'
                    : `Open archived photo: ${photo.caption}`
                }
                onClick={() => {
                  setOpenId(photo.id);
                }}
              >
                <img
                  className={styles['image']}
                  src={photoThumbHref(photo.id)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
              </button>
              <div className={styles['body']}>
                {photo.caption === '' ? null : <p className={styles['caption']}>{photo.caption}</p>}
                {showPlace ? <Place photo={photo} restorable={restorable} /> : null}
                <ArchiveBadge record={photo} />
              </div>
            </div>
            {/* A field seat restores nothing. */}
            {restorable && mayWrite({ method: 'POST', path: `/api/photos/${photo.id}/restore` }) ? (
              <RestoreButton photo={photo} />
            ) : null}
          </li>
        ))}
      </ul>
      {open === undefined ? null : (
        <PhotoViewer
          photo={open.photo}
          restorable={open.restorable}
          onClose={() => {
            setOpenId(null);
          }}
        />
      )}
    </>
  );
}

interface ArchivedPhotosProps {
  readonly clientId: string;
}

/** A client's archive behind a disclosure, fetched when opened. */
export function ArchivedPhotos({ clientId }: ArchivedPhotosProps) {
  const [open, setOpen] = useState(false);
  const archive = useArchivedPhotos(clientId, open);
  return (
    <details
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>{t('archived_photos.archived_from_every_property')}</summary>
      {open ? (
        <QueryState
          query={archive}
          what="archived photos"
          render={({ photos }) =>
            photos.length === 0 ? (
              <p className={styles['empty']}>{t('archived_photos.no_archived_photos')}</p>
            ) : (
              <ArchivedPhotoList
                label={t('archived_photos.archived_photos')}
                showPlace
                entries={photos.map((photo) => ({ photo, restorable: photo.nodeExists }))}
              />
            )
          }
        />
      ) : null}
    </details>
  );
}
