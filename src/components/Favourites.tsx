// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect } from 'react';
import { Link } from 'wouter';
import { type Place, usePlaces } from '../favourites.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import styles from './Favourites.module.css';
import { Icon } from './Icon.tsx';
import { NODE_KINDS } from './node-kinds.ts';
import { Section } from './Section.tsx';

// Starred and recently viewed places, kept per account on this device
// (src/favourites.ts): the star in a node's header, the visit that header
// records, and the "Pinned" strip on the home page — the starred places, then
// the recently viewed, each with its way to be taken off.

/** The star beside a node's name; pressed while the place is starred. */
export function StarToggle({ place }: { readonly place: Place }) {
  const places = usePlaces();
  const starred = places.isStarred(place.type, place.id);
  // A page shown is a page visited: it joins the recents, its name refreshed.
  const { recordVisit } = places;
  const { type, id, name, where } = place;
  useEffect(() => {
    recordVisit({ type, id, name, where });
  }, [recordVisit, type, id, name, where]);
  return (
    <button
      className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${styles['star'] ?? ''}`}
      type="button"
      aria-pressed={starred}
      aria-label={`Star ${place.name}`}
      data-tooltip={
        starred ? 'Starred: on the home page and first in Go to' : 'Star: pin to the home page'
      }
      onClick={() => {
        places.toggleStar(place);
      }}
    >
      <Icon name="star" />
    </button>
  );
}

function PlaceLink({ place, onRemove }: { readonly place: Place; readonly onRemove: () => void }) {
  return (
    <li className={styles['place']}>
      <Link className={styles['link']} href={nodeHref(place.type, place.id)}>
        <Icon name={NODE_KINDS[place.type].icon} size="1rem" />
        <span className={styles['name']}>{place.name}</span>
        {place.where === '' ? null : <span className={styles['where']}>{place.where}</span>}
      </Link>
      <button
        className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        aria-label={`Unstar ${place.name}`}
        data-tooltip="Take it off the strip"
        onClick={onRemove}
      >
        <Icon name="x" />
      </button>
    </li>
  );
}

/** The home page's strip: what is starred, then what was viewed lately. */
export function PinnedStrip() {
  const places = usePlaces();
  // Nothing starred and nothing viewed: no strip to put above the clients.
  if (places.starred.length === 0 && places.recent.length === 0) {
    return null;
  }
  return (
    <Section title={t('favourites.pinned')} count={places.starred.length}>
      {places.starred.length === 0 ? (
        <p className={styles['empty']}>{t('favourites.nothing_pinned_yet_star_a')}</p>
      ) : (
        <ul className={styles['places']} aria-label={t('favourites.starred')}>
          {places.starred.map((place) => (
            <PlaceLink
              key={`${place.type}:${place.id}`}
              place={place}
              onRemove={() => {
                places.unstar(place);
              }}
            />
          ))}
        </ul>
      )}
      {places.recent.length === 0 ? null : (
        <div className={styles['recent']}>
          <div className={styles['recent-head']}>
            <h3 className={styles['recent-title']}>{t('favourites.recently_viewed')}</h3>
            <button
              className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={t('favourites.clear_recently_viewed')}
              onClick={places.clearRecent}
            >
              {t('client_table.clear')}
            </button>
          </div>
          <ul className={styles['recents']} aria-label={t('favourites.recently_viewed')}>
            {places.recent.map((place) => (
              <li key={`${place.type}:${place.id}`}>
                <Link className={styles['chip']} href={nodeHref(place.type, place.id)}>
                  <Icon name={NODE_KINDS[place.type].icon} size="1rem" />
                  <span>{place.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
