// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import {
  type ClientIndex,
  type ConnectionView,
  describeLinkCable,
  viewConnection,
} from '../../shared/connections.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import { Icon } from './Icon.tsx';
import { RowText } from './NodeList.tsx';
import { Section } from './Section.tsx';
import { Toolbar, ToolbarSelect } from './Toolbar.tsx';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { Item } from '../../shared/schemas/item.ts';

// Every link to or from a rack's devices, a row each, read from the rack's own
// end: which device and port, what it reaches and where that is, and the cable
// it is made of.

interface RackConnectionsProps {
  /** The rack's devices, in the order they are mounted. */
  readonly items: readonly Item[];
  readonly index: ClientIndex;
  readonly connections: readonly Connection[];
}

interface Row {
  readonly item: Item;
  readonly view: ConnectionView;
}

/** The cable a link is made of; the medium's name when no cable is recorded. */
function cableText(view: ConnectionView): string {
  const cable = describeLinkCable(view);
  return [
    view.label,
    cable === '' ? view.mediumLabel : cable,
    view.statusLabel,
    view.dropLabel === null ? '' : `via ${view.dropLabel}`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * The links seen from the devices listed, in rack order, then by port. A link
 * between two of them is one row, from the device that comes first.
 */
function rowsFrom(
  items: readonly Item[],
  index: ClientIndex,
  connections: readonly Connection[],
): Row[] {
  const taken = new Set<string>();
  const rows: Row[] = [];
  for (const item of items) {
    const views = connections
      .filter(({ id, a, b }) => !taken.has(id) && (a.itemId === item.id || b.itemId === item.id))
      .map((connection) => viewConnection(index, connection, item.id))
      .toSorted((one, other) => (one.localPort ?? 0) - (other.localPort ?? 0));
    for (const view of views) {
      taken.add(view.id);
      rows.push({ item, view });
    }
  }
  return rows;
}

export function RackConnections({ items, index, connections }: RackConnectionsProps) {
  const [device, setDevice] = useState('');
  const all = rowsFrom(items, index, connections);
  const rows =
    device === ''
      ? all
      : rowsFrom(
          items.filter((item) => item.id === device),
          index,
          connections,
        );
  return (
    <Section title={t('devices_connections_panel.connections')} count={all.length}>
      {all.length === 0 ? null : (
        <Toolbar label={t('rack_connections.filters')}>
          <ToolbarSelect
            label={t('devices_connections_panel.device')}
            value={device}
            onChange={setDevice}
          >
            <option value="">{t('devices_connections_panel.all_in_the_rack')}</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </ToolbarSelect>
        </Toolbar>
      )}
      {rows.length === 0 ? (
        <div className={surfaces['empty']}>
          <Icon name="link" size="1.5rem" />
          <p>{t('devices_connections_panel.no_connections_to_or_from')}</p>
        </div>
      ) : (
        <div className={surfaces['scroll']}>
          <table
            className={`${surfaces['table'] ?? ''} ${surfaces['stack'] ?? ''}`}
            aria-label={t('devices_connections_panel.connections')}
          >
            <thead>
              <tr>
                <th scope="col">{t('devices_connections_panel.device')}</th>
                <th scope="col">{t('ports_table.port')}</th>
                <th scope="col">{t('ports_table.connected_to')}</th>
                <th scope="col">{t('rack_page.where')}</th>
                <th scope="col">{t('panel_schedule.cable')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ item, view }) => (
                <tr key={view.id}>
                  <td data-label={t('devices_connections_panel.device')}>
                    <Link href={nodeHref('item', item.id)}>{item.name}</Link>
                  </td>
                  <td data-label={t('ports_table.port')}>{view.localPort}</td>
                  <td data-label={t('ports_table.connected_to')}>
                    <span>
                      <Link href={nodeHref('item', view.otherId)}>{view.otherName}</Link>
                      {view.otherPort === null
                        ? null
                        : ` ${t('port_list.port')} ${String(view.otherPort)}`}
                    </span>
                  </td>
                  <td data-label={t('rack_page.where')}>{view.otherPlace}</td>
                  <td data-label={t('panel_schedule.cable')}>
                    {/* One piece, so a phone's card keeps a test's date beside
                        the cable rather than under the column's word. */}
                    <span>
                      <RowText text={cableText(view)} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
