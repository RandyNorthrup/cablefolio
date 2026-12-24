// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  MAP_ATTRIBUTION,
  MAP_OVERVIEW_HEIGHT_PX,
  MAP_OVERVIEW_MAX_PINS,
  MAP_OVERVIEW_WIDTH_PX,
} from '../../shared/constants.ts';
import { addressText, directionsLinks, hasLocation } from '../../shared/directions.ts';
import { propertyIcon } from '../../shared/place-icons.ts';
import { useMapProperties } from '../api/hooks.ts';
import { useIsOperator, useSession } from '../auth/session.ts';
import { Icon } from '../components/Icon.tsx';
import { NodeList, type NodeListEntry } from '../components/NodeList.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { Toolbar, ToolbarSelect } from '../components/Toolbar.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { useDarkPage } from '../theme/theme.ts';
import styles from './MapPage.module.css';
import { QueryState } from './query-state.tsx';
import type { MapProperty } from '../../shared/schemas/map.ts';

// Every property on one map: a picture from the Worker with a pin per
// placed address (Mapbox, when the token is set; the session says), and
// beneath it the table of every property with its client, address, whether
// the map could place it, and directions, narrowed to one client at will.

const EVERY_CLIENT = '';

function Pins({ placed }: { readonly placed: readonly MapProperty[] }) {
  const session = useSession();
  const operator = useIsOperator();
  const dark = useDarkPage();
  const [failed, setFailed] = useState(false);
  if (session.data?.addressLookup !== true) {
    // Whoever runs the server can set the lookup up; nobody else is told of it.
    return operator ? (
      <p className={surfaces['page-note']}>{t('map_page.no_map_picture_address_lookup')}</p>
    ) : null;
  }
  if (placed.length === 0) {
    return <p className={surfaces['page-note']}>{t('map_page.no_map_picture_yet_no')}</p>;
  }
  if (failed) {
    return <p className={surfaces['page-note']}>{t('map_page.the_map_could_not_be')}</p>;
  }
  // How many are placed and when the last was: a newly placed or moved
  // property changes the address, so the browser fetches a fresh picture.
  const latest =
    placed
      .map((property) => property.placedAt ?? '')
      .toSorted()
      .at(-1) ?? '';
  const stamp = `${String(placed.length)}-${latest}`;
  // Drawn at the picture's own size, the width and height it is asked for at —
  // the Worker fetches it at twice that for a sharp screen — and narrower where
  // the column is: a 3440px screen stretched it across three thousand pixels.
  // The license's attribution is the caption alone; the Worker asks Mapbox not
  // to print it in the picture as well.
  return (
    <figure className={styles['map']}>
      <img
        className={surfaces['map-picture']}
        src={`/api/map?v=${encodeURIComponent(stamp)}${dark ? '&theme=dark' : ''}`}
        width={MAP_OVERVIEW_WIDTH_PX}
        height={MAP_OVERVIEW_HEIGHT_PX}
        alt={`Map of ${String(placed.length)} placed ${placed.length === 1 ? 'property' : 'properties'}`}
        onError={() => {
          setFailed(true);
        }}
      />
      <figcaption className={styles['attribution']}>
        {MAP_ATTRIBUTION}
        {placed.length > MAP_OVERVIEW_MAX_PINS
          ? ` · the first ${String(MAP_OVERVIEW_MAX_PINS)} of ${String(placed.length)} placed properties are drawn`
          : ''}
      </figcaption>
    </figure>
  );
}

/** The way there, in whichever maps app the reader uses. */
function Directions({ property }: { readonly property: MapProperty }) {
  return (
    <span className={styles['directions']} role="group" aria-label={t('place_card.directions')}>
      {directionsLinks(property).map((link) => (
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
  );
}

/** One phrase, kept on one line of its narrow column. */
const NOT_PLACED = 'Not\u00A0placed';

/** A property's row; whether it is on the map only where there is a map to be on. */
function entryOf(property: MapProperty, mapped: boolean): NodeListEntry {
  return {
    id: property.id,
    href: nodeHref('property', property.id),
    title: property.name,
    icon: propertyIcon(property.kind),
    facts: [
      { label: 'Client', value: property.clientName },
      { label: 'Address', value: addressText(property) },
      ...(mapped
        ? [{ label: 'On the map', value: hasLocation(property) ? 'Placed' : NOT_PLACED }]
        : []),
    ],
    action: directionsLinks(property).length === 0 ? undefined : <Directions property={property} />,
  };
}

export function MapPage() {
  useReportCurrentClient(null);
  useDocumentTitle('Property map');
  const properties = useMapProperties();
  const mapped = useSession().data?.addressLookup === true;
  const [clientName, setClientName] = useState(EVERY_CLIENT);

  return (
    <QueryState
      query={properties}
      what="property map"
      render={({ properties: every }) => {
        const clients = [...new Set(every.map((property) => property.clientName))];
        const shown =
          clientName === EVERY_CLIENT
            ? every
            : every.filter((property) => property.clientName === clientName);
        const placed = every.filter((property) => hasLocation(property));
        return (
          <>
            <PageHeader
              title={t('sidebar_nav.property_map')}
              lead={t('map_page.every_property_across_every_client')}
            />
            <Pins placed={placed} />
            <Section title={t('client_page.properties')} count={shown.length}>
              {clients.length < 2 ? null : (
                <Toolbar label={t('map_page.properties_toolbar')}>
                  <ToolbarSelect
                    label={t('map_page.client')}
                    value={clientName}
                    onChange={(value) => {
                      setClientName(value);
                    }}
                  >
                    <option value={EVERY_CLIENT}>{t('map_page.every_client')}</option>
                    {clients.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </ToolbarSelect>
                </Toolbar>
              )}
              <NodeList
                label={t('client_page.properties')}
                nameLabel="Property"
                entries={shown.map((property) => entryOf(property, mapped))}
                emptyText={t('sidebar_nav.no_properties_yet')}
                emptyIcon="map-pin"
                filterable={false}
              />
            </Section>
          </>
        );
      }}
    />
  );
}
