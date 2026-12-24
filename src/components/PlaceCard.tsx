// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { MAP_ATTRIBUTION } from '../../shared/constants.ts';
import { addressText, directionsLinks, hasLocation } from '../../shared/directions.ts';
import { useFloors } from '../api/plan-floors.ts';
import { useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { useDarkPage } from '../theme/theme.ts';
import { Icon } from './Icon.tsx';
import styles from './PlaceCard.module.css';
import type { Property } from '../../shared/schemas/property.ts';

interface PlaceCardProps {
  readonly property: Property;
}

/**
 * The map beside a property's address: a picture around the point when the
 * Worker could place the address (it needs a Mapbox token; the session says
 * whether one is set), and buttons that open the phone's maps app with
 * directions. The map is an image from the API, so the token stays on the
 * Worker and the Content-Security-Policy stays self-only. Renders nothing
 * without an address.
 */
export function PlaceCard({ property }: PlaceCardProps) {
  const session = useSession();
  // The picture in Mapbox's dark style on a dark page, as the property map asks
  // for it, following the theme as it changes.
  const dark = useDarkPage();
  const [mapFailed, setMapFailed] = useState(false);
  // The devices pinned on an aligned floor. The toggle only appears once a
  // floor has been placed on the map: without one there is nothing to draw, and
  // offering it would promise something it cannot do.
  const [showDevices, setShowDevices] = useState(false);
  const floors = useFloors(property.id);
  const aligned = (floors.data?.floors ?? []).some((floor) => floor.alignment !== null);
  const address = addressText(property);
  const links = directionsLinks(property);
  const located = hasLocation(property);
  const lookups = session.data?.addressLookup === true;
  const first = links[0];
  if (first === undefined) {
    return null;
  }
  const mapSrc = `/api/properties/${property.id}/map?v=${encodeURIComponent(
    `${String(property.latitude)},${String(property.longitude)}`,
  )}${showDevices && aligned ? '&devices=1' : ''}${dark ? '&theme=dark' : ''}`;
  return (
    <div className={styles['place']}>
      {located && !mapFailed ? (
        <figure className={styles['map']}>
          <a
            className={styles['frame']}
            href={first.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            <img
              className={surfaces['map-picture']}
              src={mapSrc}
              alt={`Map around ${address === '' ? property.name : address}`}
              onError={() => {
                setMapFailed(true);
              }}
            />
          </a>
          <figcaption className={styles['attribution']}>{MAP_ATTRIBUTION}</figcaption>
        </figure>
      ) : (
        // An address the Worker could not place is anyone's to correct. With no
        // lookups at all there is nothing here to put right, so nothing is said:
        // the Property map tells the administrator.
        lookups && <p className={styles['note']}>{t('place_card.address_not_placed')}</p>
      )}
      <div className={styles['actions']}>
        {aligned ? (
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            aria-pressed={showDevices}
            onClick={() => {
              setShowDevices((was) => !was);
              setMapFailed(false);
            }}
          >
            <Icon name="device" />
            <span>{t('place_card.devices_on_the_map')}</span>
          </button>
        ) : null}
        {/* The two directions links are one pair: beside the devices
            switch while they fit, and beneath it together when they do not,
            never one of them left on a line of its own. */}
        <span className={styles['directions']} role="group" aria-label={t('place_card.directions')}>
          {links.map((link) => (
            <a
              key={link.label}
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="map-pin" />
              {link.label}
            </a>
          ))}
        </span>
      </div>
    </div>
  );
}
