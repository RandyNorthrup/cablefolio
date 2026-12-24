// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { CABLE_TYPE_LABELS, DROP_STATUS_LABELS } from '../../shared/cable.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { plural } from '../../shared/plural.ts';
import { type Item, itemStatusTag } from '../../shared/schemas/item.ts';
import { Section } from '../components/Section.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './PortalRooms.module.css';
import type { RoomTree } from '../../shared/schemas/responses.ts';

// What is installed at a property, on the portal: one line per room saying how
// much is in it, opening to its devices, each rack's contents, and its cable
// runs. Every table of the whole building stood on the page at once, and a
// customer looking for one room scrolled past all the others.

/** Up to this many rooms are shown opened: there is nothing to look through. */
const ROOMS_SHOWN_OPEN = 2;

/** A room, and the names of the rooms it is inside, outermost first. */
interface Placed {
  readonly tree: RoomTree;
  readonly within: readonly string[];
}

/** Every room of the property on one level, a nested room straight after the one it is in. */
function flattened(rooms: readonly RoomTree[], within: readonly string[] = []): readonly Placed[] {
  return rooms.flatMap((tree) => [
    { tree, within },
    ...flattened(tree.rooms, [...within, tree.room.name]),
  ]);
}

/** A room's devices, standing in it and mounted in its racks. */
function devicesOf(tree: RoomTree): readonly Item[] {
  return [...tree.items, ...tree.racks.flatMap((rack) => rack.items)];
}

/** "1 rack · 14 devices · 6 cable runs", or that nothing is recorded. */
function contents(tree: RoomTree): string {
  const parts = [
    [tree.racks.length, 'rack', 'racks'] as const,
    [devicesOf(tree).length, 'device', 'devices'] as const,
    [tree.drops.length, 'cable run', 'cable runs'] as const,
  ].flatMap(([count, one, many]) => (count === 0 ? [] : [plural(count, one, many)]));
  return parts.length === 0
    ? t('portal_property_page.nothing_recorded_in_this_room')
    : parts.join(' · ');
}

interface ItemsTableProps {
  /** What the table is of: "Devices" in a room, "Rack: MDF-A" for a rack's contents. */
  readonly caption: string;
  readonly items: readonly Item[];
  /**
   * Whether the Status column is drawn. It is decided once for the property,
   * not per table: most devices have no status, and a column of blanks on
   * every table said nothing, but a column there on one table and not the
   * next would put the tables' columns out of line.
   */
  readonly status: boolean;
}

function ItemsTable({ caption, items, status }: ItemsTableProps) {
  if (items.length === 0) {
    return null;
  }
  return (
    <div className={`${surfaces['scroll'] ?? ''} ${styles['box'] ?? ''}`}>
      <table
        className={`${surfaces['table'] ?? ''} ${surfaces['stack'] ?? ''} ${styles['devices'] ?? ''}`}
      >
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th>{t('devices_connections_panel.device')}</th>
            <th>{t('organization_platform_sections.type')}</th>
            <th>{t('portal_property_page.make_and_model')}</th>
            {status ? <th>{t('connect_form.status')}</th> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td data-label="Device">{item.name}</td>
              <td data-label="Type">{ITEM_TYPE_DEFINITIONS[item.type].label}</td>
              <td data-label="Make and model">
                {[item.make, item.model].filter((part) => part !== '').join(' ')}
              </td>
              {status ? <td data-label="Status">{itemStatusTag(item)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface RoomRowProps {
  readonly placed: Placed;
  readonly status: boolean;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
}

/**
 * One room: its name and how much is in it, opening to its tables. A nested
 * room is told by its title, the room it is in, muted, before its own name, so
 * every table on the page keeps the same left edge and the same column widths.
 */
function RoomRow({ placed: { tree, within }, status, open, onToggle }: RoomRowProps) {
  const empty = devicesOf(tree).length === 0 && tree.racks.length === 0 && tree.drops.length === 0;
  const title = (
    <span className={styles['line']}>
      <h3 className={styles['name']}>
        {within.length === 0 ? null : (
          <span className={styles['within']}>{`${within.join(' › ')} › `}</span>
        )}
        {tree.room.name}
      </h3>
      <span className={styles['contents']}>{contents(tree)}</span>
    </span>
  );
  // A room with nothing in it has nothing to open.
  if (empty) {
    return <div className={`${surfaces['fold'] ?? ''} ${styles['bare'] ?? ''}`}>{title}</div>;
  }
  return (
    <details
      open={open}
      onToggle={(event) => {
        onToggle(event.currentTarget.open);
      }}
    >
      <summary className={surfaces['fold']}>{title}</summary>
      <div className={styles['installed']}>
        <ItemsTable caption="Devices" items={tree.items} status={status} />
        {tree.racks.map((rack) =>
          rack.items.length === 0 ? (
            <p key={rack.rack.id} className={styles['bare-rack']}>
              {t('portal_property_page.rack')} {rack.rack.name}{' '}
              {t('portal_property_page.nothing_mounted')}
            </p>
          ) : (
            <ItemsTable
              key={rack.rack.id}
              caption={`Rack: ${rack.rack.name}`}
              items={rack.items}
              status={status}
            />
          ),
        )}
        {tree.drops.length === 0 ? null : (
          <div className={`${surfaces['scroll'] ?? ''} ${styles['box'] ?? ''}`}>
            <table
              className={`${surfaces['table'] ?? ''} ${surfaces['stack'] ?? ''} ${styles['runs'] ?? ''}`}
            >
              <caption>{t('portal_property_page.cable_runs')}</caption>
              <thead>
                <tr>
                  <th>{t('drop_form.cable_id')}</th>
                  <th>{t('item_links.label')}</th>
                  <th>{t('panel_schedule.cable')}</th>
                  <th>{t('connect_form.status')}</th>
                </tr>
              </thead>
              <tbody>
                {tree.drops.map((drop) => (
                  <tr key={drop.id}>
                    <td data-label="Cable ID">{drop.cableId}</td>
                    <td data-label="Label">{drop.label}</td>
                    <td data-label="Cable">{CABLE_TYPE_LABELS[drop.cableType]}</td>
                    <td data-label="Status">{DROP_STATUS_LABELS[drop.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}

/** The rooms of a property as rows that open; absent while the tree is loading. */
export function PortalRooms({ rooms }: { readonly rooms: readonly RoomTree[] | undefined }) {
  const placed = flattened(rooms ?? []);
  // Which rooms the person has opened or closed; the rest stand as they came.
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const startOpen = placed.length <= ROOMS_SHOWN_OPEN;
  const isOpen = ({ tree }: Placed): boolean => chosen.get(tree.room.id) ?? startOpen;
  const status = placed.some(({ tree }) =>
    devicesOf(tree).some((item) => itemStatusTag(item) !== ''),
  );
  const allOpen = placed.every((entry) => isOpen(entry));
  return (
    <Section
      title={t('portal_property_page.what_is_installed')}
      actions={
        placed.length <= ROOMS_SHOWN_OPEN ? undefined : (
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              setChosen(new Map(placed.map(({ tree }) => [tree.room.id, !allOpen])));
            }}
          >
            {allOpen
              ? t('portal_property_page.close_every_room')
              : t('portal_property_page.open_every_room')}
          </button>
        )
      }
    >
      {rooms === undefined ? (
        <StatusMessage landing>{t('portal_property_page.loading_the_rooms')}</StatusMessage>
      ) : placed.length === 0 ? (
        <p className={styles['none']}>{t('portal_property_page.no_rooms_recorded_yet')}</p>
      ) : (
        <ul className={surfaces['rows']} aria-label={t('portal_property_page.what_is_installed')}>
          {placed.map((entry) => (
            <li key={entry.tree.room.id} className={styles['room']}>
              <RoomRow
                placed={entry}
                status={status}
                open={isOpen(entry)}
                onToggle={(open) => {
                  setChosen((before) => new Map(before).set(entry.tree.room.id, open));
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
