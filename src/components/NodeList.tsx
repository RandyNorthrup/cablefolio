// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useState } from 'react';
import { Link } from 'wouter';
import { formatDay, isCalendarDay } from '../../shared/date-format.ts';
import { nodeHref } from '../../shared/navigation.ts';
import { NODE_TYPES } from '../../shared/schemas/common.ts';
import { DESKTOP_WIDTH_QUERY } from '../constants.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { t } from '../i18n/index.ts';
import { pageAt } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import { AnnotationFacts, AnnotationFilter, useAnnotationFilter } from './AnnotationFilter.tsx';
import { DeviceIcon } from './DeviceIcon.tsx';
import { Icon, type IconName } from './Icon.tsx';
import styles from './NodeList.module.css';
import { StatusMark } from './StatusMark.tsx';
import { Toolbar } from './Toolbar.tsx';
import { PeekCard, peekAt, type PeekPlace, peekPlaceAt, type PeekTarget } from './TopologyPeek.tsx';
import type { ClientIndex } from '../../shared/connections.ts';
import type { ItemType } from '../../shared/item-types.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { StatusMark as Mark } from '../../shared/status-marks.ts';
import type { Fact } from './Facts.tsx';

/** What a table cell says for a fact this row does not record. */
const NO_VALUE = '—';

/** Where a row's facts part: between phrases (" · ") and down a path (" › "). */
const PHRASE_BREAK = /( · | › )/u;

/** From this many rows, a list of nodes has a filter above it. */
const FILTERED_ROWS = 8;

/** What counts as a node on a row list for the shared hover card. */
const ROW_NODE = '[data-node-id], [data-drop-id]';

/** A 'YYYY-MM-DD' day standing alone in a row's text, not inside a longer word or a timestamp. */
const DAY_IN_TEXT = /\b(\d{4}-\d{2}-\d{2})\b/u;

export interface NodeListEntry {
  readonly id: string;
  /**
   * What tells this row from the others when two of them stand for one node —
   * two expiring records of the same client, say, each linking to that client.
   * The node's id otherwise.
   */
  readonly key?: string | undefined;
  readonly href: string;
  readonly title: string;
  /** The row's state beside its title, as a mark; null for none. */
  readonly mark?: Mark | null | undefined;
  readonly subtitle?: string | undefined;
  readonly icon?: IconName | undefined;
  /**
   * A device, so the row can wear its model's product picture where `pictures`
   * holds one. Without it the row draws `icon`, as it always did; a row that is
   * not a device (a rack, a room) has no `device`.
   */
  readonly device?: { readonly type: ItemType; readonly make: string; readonly model: string };
  /** Short trailing text, such as a count or a size. */
  readonly meta?: string | undefined;
  /**
   * The row's facts, one per column on a desktop. A list whose rows carry facts
   * is drawn as a table on a wide screen and as the 44px rows on a phone; a
   * list without them keeps the rows at every width. The phone line under the
   * name is `subtitle`, or these values joined when it has none.
   */
  readonly facts?: readonly Fact[] | undefined;
  /** What this row asks for beyond being opened (a device to assign), at its end. */
  readonly action?: ReactNode;
}

interface NodeListProps {
  readonly label: string;
  readonly entries: readonly NodeListEntry[];
  readonly emptyText: string;
  readonly emptyIcon?: IconName | undefined;
  /** Product pictures by model key, from `usePresetPictures`; none draws the icons. */
  readonly pictures?: ReadonlyMap<string, string> | undefined;
  /** The heading of the table's first column, naming what a row is ("Device"). */
  readonly nameLabel?: string | undefined;
  /**
   * The client index and its links: with them, a row that stands for a device
   * or a run shows the same hover card the map, the rack, the plan, and the
   * ports faceplate show. A room or rack row shows nothing new, because the
   * card has nothing to say about one.
   */
  readonly index?: ClientIndex | undefined;
  readonly connections?: readonly Connection[] | undefined;
  /**
   * Offer a filter by name, tag, and person above the list once it is long
   * enough to want one. A list of one node's children does; a list gathered
   * from across the estate — the "Needs attention" lists, twenty of them on one
   * page — does not, since a filter above each would be twenty fields filtering
   * nothing the page is for.
   */
  readonly filterable?: boolean | undefined;
  /**
   * How the list is seen: the page's view picker, at the end of the filter's
   * row rather than in a field above it.
   */
  readonly tools?: ReactNode;
}

/**
 * The node a row stands for, when the card can describe it: a device or a run,
 * whether the row opens its page or one part of it.
 */
function peekTargetOf(entry: NodeListEntry): PeekTarget | null {
  const page = pageAt(entry.href);
  if (page === nodeHref('item', entry.id)) {
    return { kind: 'item', id: entry.id };
  }
  return page === nodeHref('drop', entry.id) ? { kind: 'drop', id: entry.id } : null;
}

/** The data attribute a row carries so `targetOf` can read the node back off it. */
function nodeData(entry: NodeListEntry): Record<string, string> {
  const target = peekTargetOf(entry);
  if (target === null || target.kind === 'port') {
    return {};
  }
  return target.kind === 'item' ? { 'data-node-id': target.id } : { 'data-drop-id': target.id };
}

interface Column {
  readonly label: string;
  readonly numeric: boolean;
}

/**
 * A column for every fact some row records, in the order they are first seen.
 * One that no row records is left out: a Floor column of nothing but dashes told
 * a one-story house's reader nothing.
 */
function columnsOf(entries: readonly NodeListEntry[]): readonly Column[] {
  const facts = entries.flatMap((entry) => entry.facts ?? []);
  const recorded = new Set(facts.filter((fact) => fact.value !== '').map((fact) => fact.label));
  const columns = new Map<string, Column>();
  for (const { label, numeric } of facts) {
    if (recorded.has(label) && !columns.has(label)) {
      columns.set(label, { label, numeric: numeric === true });
    }
  }
  return [...columns.values()];
}

/** The line under a row's name: what the caller wrote, else its facts joined. */
function subtitleOf(entry: NodeListEntry): string {
  return (
    entry.subtitle ??
    (entry.facts ?? [])
      .map((fact) => fact.value)
      .filter((value) => value !== '')
      .join(' · ')
  );
}

/**
 * A row's text with each day in it as the reader's locale writes it, and kept
 * on one line. The Worker writes a day as stored ("warranty ends 2026-12-03"),
 * which a narrow column broke at its hyphen, and a work order's subtitle
 * printed its day that way where every other page writes the locale's. Text
 * with no day in it is drawn as it is. A table that draws a line shared code
 * wrote with the stored day in it (the patch schedule's test verdict) uses it
 * too.
 */
export function RowText({ text }: { readonly text: string }) {
  // Split with a capturing group: the days are every other piece, from the second.
  const pieces = text.split(DAY_IN_TEXT);
  if (pieces.length === 1) {
    return text;
  }
  // Each day is keyed by where it starts in the text, which is unique to it.
  let offset = 0;
  return pieces.map((piece, index) => {
    const at = offset;
    offset += piece.length;
    return index % 2 === 1 && isCalendarDay(piece) ? (
      <time key={at} className={styles['day']} dateTime={piece}>
        {formatDay(piece)}
      </time>
    ) : (
      piece
    );
  });
}

/**
 * A cell's or a row's text with each phrase held whole where the width allows — a
 * place's name, "6 of 8 ports free" — so the line breaks between phrases, not
 * inside one: a path broke at a place's hyphen ("MDF-" above "A"), and kept to
 * one line instead it took a list's width from what the device is. A phrase
 * wider than its column still wraps within itself rather than running out of
 * the cell.
 */
function CellText({ text }: { readonly text: string }) {
  const pieces = text.split(PHRASE_BREAK);
  if (pieces.length === 1) {
    return <RowText text={text} />;
  }
  // The separators are every other piece; each phrase is keyed by where it starts.
  const placed: { readonly piece: string; readonly at: number }[] = [];
  let at = 0;
  for (const piece of pieces) {
    placed.push({ piece, at });
    at += piece.length;
  }
  return placed.map(({ piece, at: start }, index) =>
    index % 2 === 1 ? (
      piece
    ) : (
      <span key={start} className={styles['phrase']}>
        <RowText text={piece} />
      </span>
    ),
  );
}

interface RowBadgeProps {
  readonly entry: NodeListEntry;
  readonly pictures: ReadonlyMap<string, string> | undefined;
}

/** Whether a row wears a tile at its head (RowBadge draws one). */
function hasBadge(entry: NodeListEntry): boolean {
  return entry.device !== undefined || entry.icon !== undefined;
}

/**
 * The tile at the head of a row: a device's product picture where its model has
 * one, else the row's line icon, else nothing. Always decorative — the row's
 * title is the name.
 */
function RowBadge({ entry, pictures }: RowBadgeProps) {
  if (entry.device !== undefined) {
    return (
      <span className={surfaces['badge']} aria-hidden="true">
        <DeviceIcon
          type={entry.device.type}
          make={entry.device.make}
          model={entry.device.model}
          pictures={pictures}
        />
      </span>
    );
  }
  if (entry.icon === undefined) {
    return null;
  }
  return (
    <span className={surfaces['badge']} aria-hidden="true">
      <Icon name={entry.icon} />
    </span>
  );
}

/**
 * A card of tappable rows, one link per child node, each at least 44px tall —
 * and, on a desktop, a table instead when the rows carry facts: a row per node,
 * a column per fact, the same link on the name. The phone keeps the rows, which
 * are 44px targets and read down a narrow screen.
 */
export function NodeList({
  label,
  entries,
  emptyText,
  emptyIcon = 'layers',
  pictures,
  nameLabel = 'Name',
  index,
  connections = [],
  filterable = true,
  tools,
}: NodeListProps) {
  const filter = useAnnotationFilter();
  const wide = useMediaQuery(DESKTOP_WIDTH_QUERY);
  /** The row the pointer or the focus is on, and where it sits. */
  const [peekedPlace, setPeekedPlace] = useState<PeekPlace | null>(null);
  const annotated =
    filterable &&
    entries.some((entry) => NODE_TYPES.some((type) => entry.href === nodeHref(type, entry.id)));
  if (entries.length === 0) {
    // Its controls stay: one of them may be what brings the rows back.
    return (
      <>
        {tools === undefined ? null : <Toolbar label={`${label} toolbar`} end={tools} />}
        <div className={surfaces['empty']}>
          <Icon name={emptyIcon} size="1.5rem" />
          <p>{emptyText}</p>
        </div>
      </>
    );
  }
  // A short list is read faster than it is narrowed, so its filter is left off
  // unless there is a row of controls to stand on already.
  const narrows = annotated && (tools !== undefined || entries.length >= FILTERED_ROWS);
  const shown = narrows
    ? entries.filter((entry) => filter.accepts(entry.id, entry.title))
    : entries;
  const columns = columnsOf(entries);
  const acts = entries.some((entry) => entry.action !== undefined);
  const peeked =
    peekedPlace === null || index === undefined
      ? null
      : peekAt(index, connections, peekedPlace.target);
  const showPeek = (event: { target: EventTarget; currentTarget: HTMLElement }) => {
    setPeekedPlace(index === undefined ? null : peekPlaceAt(event, ROW_NODE));
  };
  const hidePeek = () => {
    setPeekedPlace(null);
  };
  return (
    // The rows are the links the card describes; this wrapper only delegates
    // hover and focus for them, so the card can be placed against the list's
    // own box. It is not actionable in itself.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- hover/focus delegation for the native <a> rows inside
    <div
      className={styles['peekable']}
      onMouseOver={showPeek}
      onMouseOut={hidePeek}
      onFocus={showPeek}
      onBlur={hidePeek}
    >
      {/* The list in a box of its own: the card beside it must not become the first
          or the last thing in the section, which is what the list's margins go by. */}
      <div className={styles['lists']}>
        {narrows ? (
          <AnnotationFilter filter={filter} tools={tools} label={`${label} toolbar`} />
        ) : tools === undefined ? null : (
          <Toolbar label={`${label} toolbar`} end={tools} />
        )}
        {shown.length === 0 ? <p>{t('node_list.no_nodes_match_these_filters')}</p> : null}
        {wide && columns.length > 0 ? (
          <div className={surfaces['scroll']}>
            <table
              className={`${surfaces['table'] ?? ''} ${styles['table'] ?? ''}`}
              aria-label={label}
            >
              <thead>
                <tr>
                  <th scope="col">{nameLabel}</th>
                  {columns.map(({ label: column, numeric }) => (
                    <th
                      key={column}
                      className={numeric ? surfaces['cell-figure'] : undefined}
                      scope="col"
                    >
                      {column}
                    </th>
                  ))}
                  {acts ? (
                    <th scope="col">
                      <span className={surfaces['visually-hidden']}>{t('vlans.actions')}</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) => (
                  <tr key={entry.key ?? entry.id} data-badge={hasBadge(entry) ? '' : undefined}>
                    <td>
                      <Link
                        className={surfaces['cell-link']}
                        href={entry.href}
                        {...nodeData(entry)}
                      >
                        <RowBadge entry={entry} pictures={pictures} />
                        {entry.title}
                        {entry.mark === undefined || entry.mark === null ? null : (
                          <StatusMark mark={entry.mark} as="chip" />
                        )}
                      </Link>
                      {/* Under the name, past the badge, rather than under the badge. */}
                      <div className={hasBadge(entry) ? styles['under-name'] : undefined}>
                        <AnnotationFacts node={filter.nodes.get(entry.id)} />
                      </div>
                    </td>
                    {columns.map(({ label: column, numeric }) => {
                      const value = entry.facts?.find((fact) => fact.label === column)?.value ?? '';
                      return (
                        <td key={column} className={numeric ? surfaces['cell-figure'] : undefined}>
                          {value === '' ? NO_VALUE : <CellText text={value} />}
                        </td>
                      );
                    })}
                    {acts ? (
                      <td className={`${surfaces['cell-actions'] ?? ''} ${styles['act'] ?? ''}`}>
                        {entry.action}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className={`${surfaces['panel'] ?? ''} ${styles['list'] ?? ''}`} aria-label={label}>
            {shown.map((entry) => {
              const subtitle = subtitleOf(entry);
              return (
                <li key={entry.key ?? entry.id} className={styles['item']}>
                  <Link className={styles['row']} href={entry.href} {...nodeData(entry)}>
                    <RowBadge entry={entry} pictures={pictures} />
                    <span className={styles['text']}>
                      <span className={styles['title']}>
                        {entry.title}
                        {entry.mark === undefined || entry.mark === null ? null : (
                          <StatusMark mark={entry.mark} as="chip" />
                        )}
                      </span>
                      <AnnotationFacts node={filter.nodes.get(entry.id)} />
                      {subtitle === '' ? null : (
                        <span className={styles['subtitle']}>
                          <CellText text={subtitle} />
                        </span>
                      )}
                    </span>
                    {entry.meta === undefined || entry.meta === '' ? null : (
                      <span className={styles['meta']}>{entry.meta}</span>
                    )}
                    {entry.action === undefined ? (
                      <Icon name="chevron-right" className={styles['chevron']} />
                    ) : null}
                  </Link>
                  {entry.action === undefined ? null : (
                    <span className={styles['action']}>{entry.action}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {peeked === null || peekedPlace === null ? null : (
        <PeekCard peek={peeked} place={peekedPlace} />
      )}
    </div>
  );
}
