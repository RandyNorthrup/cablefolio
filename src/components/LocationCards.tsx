// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { nodeHref } from '../../shared/navigation.ts';
import { plural } from '../../shared/plural.ts';
import { useLocationCards } from '../api/annotations.ts';
import { LOCATION_PAGE_ROWS } from '../constants.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import { AnnotationFacts, AnnotationFilter, useAnnotationFilter } from './AnnotationFilter.tsx';
import { Icon } from './Icon.tsx';
import styles from './LocationCards.module.css';
import { NODE_KINDS } from './node-kinds.ts';
import { ShowMore, usePagedRows } from './ShowMore.tsx';
import type { LocationCard } from '../../shared/schemas/annotations.ts';
import type { ReactNode } from 'react';

/** "2 floors · 1 room · 9 devices · has notes": what is recorded at a place, in one line. */
function holds(entry: LocationCard): string {
  return [
    plural(entry.floors, 'floor', 'floors'),
    plural(entry.rooms, 'room', 'rooms'),
    plural(entry.devices, 'device', 'devices'),
    ...(entry.hasNotes ? ['has notes'] : []),
  ].join(' · ');
}

/** Optional location view; the existing table and property list remain the default. */
export function LocationCards({
  type,
  ids,
  tools,
  emptyText,
}: {
  readonly type: 'client' | 'property';
  readonly ids: readonly string[];
  /** Controls that lead the toolbar: the page's view picker. */
  readonly tools?: ReactNode;
  /** Said when there is none to draw, as the list drawn the other way says it. */
  readonly emptyText: string;
}) {
  const icon = NODE_KINDS[type].icon;
  const cards = useLocationCards();
  const filter = useAnnotationFilter();
  // The cards that pass every filter, and the page of them drawn now: an
  // estate of a thousand clients is as many cards, which is why the same
  // `LOCATION_PAGE_ROWS` paging the table uses is here too. Both are worked
  // out here rather than inside the render below, because that callback only
  // runs once the read has landed and a hook cannot be called conditionally.
  const shown = (cards.data?.locations ?? []).filter(
    (entry) =>
      entry.type === type && ids.includes(entry.id) && filter.accepts(entry.id, entry.name),
  );
  const paged = usePagedRows(shown, LOCATION_PAGE_ROWS);
  return (
    <>
      <AnnotationFilter
        filter={filter}
        tools={tools}
        label={type === 'client' ? 'Client cards toolbar' : 'Property cards toolbar'}
        // The box finds what it does over the list seen the other way, and says the same.
        find={type === 'client' ? t('client_table.find_a_client') : undefined}
      />
      <QueryState
        query={cards}
        what="location cards"
        render={() => {
          return shown.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name={icon} size="1.5rem" />
              <p>
                {ids.length === 0
                  ? emptyText
                  : t('location_cards.no_locations_match_these_filters')}
              </p>
            </div>
          ) : (
            <>
              <ul
                className={styles['cards']}
                aria-label={type === 'client' ? 'Client cards' : 'Property cards'}
              >
                {paged.drawn.map((entry) => (
                  <li
                    key={entry.id}
                    className={`${surfaces['tile'] ?? ''} ${styles['card'] ?? ''}`}
                  >
                    <span className={surfaces['badge']} aria-hidden="true">
                      <Icon name={icon} />
                    </span>
                    <div className={styles['words']}>
                      <h3 className={styles['name']}>
                        <Link className={styles['link']} href={nodeHref(type, entry.id)}>
                          {entry.name}
                        </Link>
                      </h3>
                      <p>{entry.address === '' ? 'No address recorded' : entry.address}</p>
                      <p>{holds(entry)}</p>
                      <AnnotationFacts node={filter.nodes.get(entry.id)} />
                    </div>
                  </li>
                ))}
              </ul>
              <ShowMore more={paged.more} onShowMore={paged.showMore} />
            </>
          );
        }}
      />
    </>
  );
}
