// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useState } from 'react';
import { Link } from 'wouter';
import { formatDay } from '../../shared/date-format.ts';
import { formatFigure } from '../../shared/number-format.ts';
import { isArchived } from '../../shared/schemas/client.ts';
import { ARCHIVED_MARK } from '../../shared/status-marks.ts';
import { LOCATION_PAGE_ROWS } from '../constants.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import {
  AnnotationFilter,
  AnnotationResponsible,
  AnnotationTags,
  useAnnotationFilter,
} from './AnnotationFilter.tsx';
import styles from './ClientTable.module.css';
import { ActiveFilters } from './form/ActiveFilters.tsx';
import fields from './form/fields.module.css';
import { Icon } from './Icon.tsx';
import { clientIconFromSummary } from './place-icons.ts';
import { PopoverButton } from './PopoverButton.tsx';
import { ShowMore, usePagedRows } from './ShowMore.tsx';
import { StatusMark } from './StatusMark.tsx';
import { Toolbar } from './Toolbar.tsx';
import type { NodeAnnotation } from '../../shared/schemas/annotations.ts';
import type { ClientListEntry } from '../../shared/schemas/responses.ts';

// The client list as a table: what each client holds at a glance, one row
// per client with the name as the link. Rooms and runs step aside on a
// phone so the columns that matter most stay readable; every column is
// there on a wider screen. Any column sorts, either way; until one is
// chosen the rows keep the order the API gave them. The toolbar above narrows
// the list: a box that finds a client by name, tag, or person, and behind
// Filters a pick, per count, from the values the list actually holds. An estate of
// a thousand clients is drawn `LOCATION_PAGE_ROWS` at a time, the rest
// behind "Show N more", because a table nobody scrolls to the end of still
// costs the browser every row of layout and an accessibility scan every
// row of walking.

interface ClientTableProps {
  readonly clients: readonly ClientListEntry[];
  readonly emptyText: string;
  /** How the clients are seen, at the toolbar's end: the page's view picker. */
  readonly tools?: ReactNode;
}

type SortKey = 'name' | 'properties' | 'rooms' | 'items' | 'drops' | 'updated';
type Direction = 'ascending' | 'descending';
type CountKey = 'properties' | 'rooms' | 'items' | 'drops';

/** How many of each a client has to have to be listed; '' for any number. */
type ClientCounts = Readonly<Record<CountKey, string>>;

export const ANY_COUNT: ClientCounts = { properties: '', rooms: '', items: '', drops: '' };

/** The columns that count, in the table's order: what the Filters menu offers. */
const COUNT_COLUMNS: readonly { readonly key: CountKey; readonly label: string }[] = [
  { key: 'properties', label: t('client_table.properties') },
  { key: 'rooms', label: t('client_table.rooms') },
  { key: 'items', label: t('client_table.devices') },
  { key: 'drops', label: t('client_table.runs') },
];

/** The clients that have every number asked for; one left at any passes everything. */
export function filterClients(
  clients: readonly ClientListEntry[],
  counts: ClientCounts,
): readonly ClientListEntry[] {
  const asked = COUNT_COLUMNS.filter(({ key }) => counts[key] !== '');
  return clients.filter((client) =>
    asked.every(({ key }) => String(client.summary[key]) === counts[key]),
  );
}

/** The distinct values a count column holds, low to high, for its filter's choices. */
function choices(clients: readonly ClientListEntry[], key: CountKey): number[] {
  return [...new Set(clients.map((client) => client.summary[key]))].toSorted((a, b) => a - b);
}

export interface ClientSort {
  readonly key: SortKey;
  readonly direction: Direction;
}

interface Column {
  readonly key: SortKey;
  readonly label: string;
  readonly numeric: boolean;
  /** Hidden on phones. */
  readonly optional: boolean;
}

const COLUMNS: readonly Column[] = [
  { key: 'name', label: 'Client', numeric: false, optional: false },
  { key: 'properties', label: 'Properties', numeric: true, optional: false },
  { key: 'rooms', label: 'Rooms', numeric: true, optional: true },
  { key: 'items', label: 'Devices', numeric: true, optional: false },
  { key: 'drops', label: 'Cable runs', numeric: true, optional: true },
  { key: 'updated', label: 'Updated', numeric: false, optional: true },
];

/**
 * The tag and responsibility columns, each drawn once a client in the list has
 * one: with none, it was a heading over an empty column. They step aside on a
 * phone with the rooms, runs, and the date, where the card view carries both.
 * They do not sort: the table ranks by what it counts.
 */
const ANNOTATION_COLUMNS: readonly {
  readonly label: string;
  readonly recorded: (node: NodeAnnotation) => boolean;
  readonly Cell: typeof AnnotationTags;
}[] = [
  {
    label: t('client_table.tags'),
    recorded: (node) => node.tags.length > 0,
    Cell: AnnotationTags,
  },
  {
    label: t('client_table.responsible'),
    recorded: (node) => node.responsible !== null,
    Cell: AnnotationResponsible,
  },
];

const BY_NAME = new Intl.Collator(undefined, { sensitivity: 'base' });

function compare(a: ClientListEntry, b: ClientListEntry, key: SortKey): number {
  switch (key) {
    case 'name': {
      return BY_NAME.compare(a.name, b.name);
    }
    case 'updated': {
      return a.updatedAt.localeCompare(b.updatedAt);
    }
    case 'properties':
    case 'rooms':
    case 'items':
    case 'drops': {
      return a.summary[key] - b.summary[key];
    }
  }
}

/** The rows in the chosen order; `null` keeps the API's order. */
export function sortClients(
  clients: readonly ClientListEntry[],
  sort: ClientSort | null,
): readonly ClientListEntry[] {
  if (sort === null) {
    return clients;
  }
  const sign = sort.direction === 'ascending' ? 1 : -1;
  return clients.toSorted((a, b) => sign * compare(a, b, sort.key));
}

/** The next sort after choosing `key`: ascending first, then reversed. */
export function nextSort(current: ClientSort | null, key: SortKey): ClientSort {
  if (current?.key === key && current.direction === 'ascending') {
    return { key, direction: 'descending' };
  }
  return { key, direction: 'ascending' };
}

function cellClass(column: Column): string {
  return [column.numeric ? styles['number'] : '', column.optional ? styles['optional'] : '']
    .filter((name) => name !== '')
    .join(' ');
}

/** The Filters button and its menu: a pick, per count, from the numbers the list holds. */
function CountFilters({
  clients,
  counts,
  onChange,
}: {
  readonly clients: readonly ClientListEntry[];
  readonly counts: ClientCounts;
  readonly onChange: (counts: ClientCounts) => void;
}) {
  return (
    <PopoverButton
      label={t('client_table.filters')}
      icon="filter"
      count={COUNT_COLUMNS.filter(({ key }) => counts[key] !== '').length}
    >
      {() =>
        COUNT_COLUMNS.map(({ key, label }) => (
          <label key={key} className={styles['count']}>
            <span>{label}</span>
            <select
              className={`${fields['input'] ?? ''} ${fields['select'] ?? ''}`}
              value={counts[key]}
              onChange={(event) => {
                onChange({ ...counts, [key]: event.target.value });
              }}
            >
              <option value="">{t('client_table.any')}</option>
              {choices(clients, key).map((value) => (
                <option key={value} value={String(value)}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        ))
      }
    </PopoverButton>
  );
}

export function ClientTable({ clients, emptyText, tools }: ClientTableProps) {
  const annotationFilter = useAnnotationFilter();
  const [sort, setSort] = useState<ClientSort | null>(null);
  const [counts, setCounts] = useState<ClientCounts>(ANY_COUNT);
  // Every filter, then the sort, then the page: the rows drawn are the first
  // page of the answer, so a search that matches three clients shows three
  // and a sort ranks the whole estate rather than whichever page is open.
  const rows = sortClients(
    filterClients(
      clients.filter((entry) => annotationFilter.accepts(entry.id, entry.name)),
      counts,
    ),
    sort,
  );
  const paged = usePagedRows(rows, LOCATION_PAGE_ROWS);
  const annotationColumns = ANNOTATION_COLUMNS.filter(({ recorded }) =>
    clients.some((client) => {
      const node = annotationFilter.nodes.get(client.id);
      return node !== undefined && recorded(node);
    }),
  );
  if (clients.length === 0) {
    // Its controls stay: Show archived may be what brings the clients back.
    return (
      <>
        {tools === undefined ? null : (
          <Toolbar label={t('client_table.clients_toolbar')} end={tools} />
        )}
        <div className={surfaces['empty']}>
          <Icon name="building" size="1.5rem" />
          <p>{emptyText}</p>
        </div>
      </>
    );
  }
  return (
    <>
      <AnnotationFilter
        filter={annotationFilter}
        tools={tools}
        label={t('client_table.clients_toolbar')}
        find={t('client_table.find_a_client')}
      >
        <CountFilters clients={clients} counts={counts} onChange={setCounts} />
      </AnnotationFilter>
      <ActiveFilters
        filters={COUNT_COLUMNS.filter(({ key }) => counts[key] !== '').map(({ key, label }) => ({
          id: key,
          label: `${label}: ${counts[key]}`,
          onRemove: () => {
            setCounts((previous) => ({ ...previous, [key]: '' }));
          },
        }))}
        onClear={() => {
          setCounts(ANY_COUNT);
        }}
      />
      <div className={`${surfaces['scroll'] ?? ''} ${styles['frame'] ?? ''}`}>
        <table
          className={`${surfaces['table'] ?? ''} ${styles['table'] ?? ''}`}
          aria-label={t('breadcrumb.clients')}
        >
          <thead>
            <tr>
              {COLUMNS.map((column) => {
                const active = sort?.key === column.key;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    className={cellClass(column)}
                    aria-sort={active ? sort.direction : undefined}
                  >
                    <button
                      className={styles['sort']}
                      type="button"
                      onClick={() => {
                        setSort(nextSort(sort, column.key));
                      }}
                    >
                      {column.label}
                      <Icon
                        name={active && sort.direction === 'descending' ? 'arrow-down' : 'arrow-up'}
                        className={active ? styles['sort-icon'] : styles['sort-icon-idle']}
                        size="0.9rem"
                      />
                    </button>
                  </th>
                );
              })}
              {annotationColumns.map(({ label }) => (
                <th key={label} scope="col" className={styles['optional']}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td className={styles['none']} colSpan={COLUMNS.length + annotationColumns.length}>
                  {t('client_table.no_clients_match_these_filters')}
                </td>
              </tr>
            ) : null}
            {paged.drawn.map((client) => (
              <tr key={client.id}>
                <th scope="row" className={styles['name']}>
                  <Link className={styles['link']} href={`/clients/${client.id}`}>
                    <span className={surfaces['badge']} aria-hidden="true">
                      <Icon name={clientIconFromSummary(client.summary)} />
                    </span>
                    <span className={styles['title']}>{client.name}</span>
                  </Link>
                  {isArchived(client) ? <StatusMark mark={ARCHIVED_MARK} as="chip" /> : null}
                </th>
                <td className={styles['number']}>{formatFigure(client.summary.properties)}</td>
                <td className={`${styles['number'] ?? ''} ${styles['optional'] ?? ''}`}>
                  {formatFigure(client.summary.rooms)}
                </td>
                <td className={styles['number']}>{formatFigure(client.summary.items)}</td>
                <td className={`${styles['number'] ?? ''} ${styles['optional'] ?? ''}`}>
                  {formatFigure(client.summary.drops)}
                </td>
                <td className={styles['optional']}>{formatDay(client.updatedAt)}</td>
                {annotationColumns.map(({ label, Cell }) => (
                  <td key={label} className={styles['optional']}>
                    <Cell node={annotationFilter.nodes.get(client.id)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <ShowMore more={paged.more} onShowMore={paged.showMore} />
      </div>
    </>
  );
}
