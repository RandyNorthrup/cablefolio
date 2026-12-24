// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { timelineRoomSuffix } from '../../shared/photo-timeline.ts';
import { type ContactNodeType } from '../../shared/schemas/contact.ts';
import {
  type Photo,
  type PhotoNodeType,
  photoFileHref,
  photoThumbHref,
} from '../../shared/schemas/photo.ts';
import { useContacts } from '../api/contacts.ts';
import { usePhotos, usePhotoTimeline } from '../api/photos.ts';
import { ContactFacts } from '../components/Contacts.tsx';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import styles from './Portal.module.css';

// The portal's read-only pieces: a list of links, the contacts of a node, its
// photos, and a property's whole photo timeline. Each reads through the same
// hooks the staff pages use and offers nothing to change.

export interface PortalEntry {
  readonly id: string;
  readonly href: string;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly meta?: string | undefined;
}

interface PortalListProps {
  readonly label: string;
  readonly entries: readonly PortalEntry[];
  readonly emptyText: string;
}

/** Tappable rows, one link each; the staff NodeList without its tag filter. */
export function PortalList({ label, entries, emptyText }: PortalListProps) {
  if (entries.length === 0) {
    return <p className={styles['muted']}>{emptyText}</p>;
  }
  return (
    <ul className={surfaces['rows']} aria-label={label}>
      {entries.map((entry) => (
        <li key={entry.id} className={styles['entry']}>
          <Link className={styles['entry-link']} href={entry.href}>
            <span className={styles['entry-text']}>
              <span>{entry.title}</span>
              {entry.subtitle === undefined || entry.subtitle === '' ? null : (
                <span className={styles['entry-subtitle']}>{entry.subtitle}</span>
              )}
            </span>
            {entry.meta === undefined ? null : <span className={styles['meta']}>{entry.meta}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

interface NodeProps<T> {
  readonly nodeType: T;
  readonly nodeId: string;
}

export function PortalContacts({ nodeType, nodeId }: NodeProps<ContactNodeType>) {
  const contacts = useContacts(nodeType, nodeId);
  return (
    <QueryState
      query={contacts}
      what="contacts"
      render={({ contacts: list }) =>
        list.length === 0 ? (
          <p className={styles['muted']}>{t('portal_parts.no_contacts_recorded')}</p>
        ) : (
          <ul className={surfaces['rows']} aria-label={t('contacts.contacts')}>
            {list.map((contact) => (
              <li key={contact.id} className={surfaces['row']}>
                <ContactFacts contact={contact} />
              </li>
            ))}
          </ul>
        )
      }
    />
  );
}

/** One thumbnail on the portal: the photo, and where it hangs when that is worth saying. */
interface PortalThumb {
  readonly photo: Photo;
  /** "Core switch · Riser"; '' when the list is of one node's photos. */
  readonly place: string;
}

/** Thumbnails, each opening the full picture in a new tab, with its caption and place beneath. */
function PhotoThumbs({ thumbs }: { readonly thumbs: readonly PortalThumb[] }) {
  return (
    <ul className={styles['photos']} aria-label={t('photo_gallery.photos_2')}>
      {thumbs.map(({ photo, place }) => (
        <li key={photo.id}>
          <a href={photoFileHref(photo.id)} target="_blank" rel="noopener noreferrer">
            <img
              src={photoThumbHref(photo.id)}
              alt={
                photo.caption === '' ? (place === '' ? 'Photo' : `Photo: ${place}`) : photo.caption
              }
              loading="lazy"
            />
          </a>
          {photo.caption === '' ? null : <span className={styles['caption']}>{photo.caption}</span>}
          {place === '' ? null : <span className={styles['place']}>{place}</span>}
        </li>
      ))}
    </ul>
  );
}

/** A node's photos as thumbnails, each opening the full picture in a new tab. */
export function PortalPhotos({ nodeType, nodeId }: NodeProps<PhotoNodeType>) {
  const photos = usePhotos(nodeType, nodeId);
  return (
    <QueryState
      query={photos}
      what="photos"
      render={({ photos: list }) =>
        list.length === 0 ? (
          <p className={styles['muted']}>{t('photo_gallery.no_photos_yet')}</p>
        ) : (
          <PhotoThumbs thumbs={list.map((photo) => ({ photo, place: '' }))} />
        )
      }
    />
  );
}

/**
 * Every photo under a property — its own and its rooms', racks', devices', and
 * runs' — in the order they were taken, each saying where it hangs. The staff
 * timeline's read, without its filters and pairing.
 */
export function PortalPhotoTimeline({ propertyId }: { readonly propertyId: string }) {
  const timeline = usePhotoTimeline(propertyId);
  return (
    <QueryState
      query={timeline}
      what="photos"
      render={({ entries, omitted }) =>
        entries.length === 0 ? (
          <p className={styles['muted']}>{t('photo_gallery.no_photos_yet')}</p>
        ) : (
          <>
            <PhotoThumbs
              thumbs={entries.map((entry) => ({
                photo: entry.photo,
                place: `${entry.placeName}${timelineRoomSuffix(entry)}`,
              }))}
            />
            {omitted === 0 ? null : (
              <p className={styles['muted']}>
                {`${String(omitted)} more ${omitted === 1 ? 'photo is' : 'photos are'} not shown.`}
              </p>
            )}
          </>
        )
      }
    />
  );
}
