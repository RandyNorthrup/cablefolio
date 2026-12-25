// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { PORT_SIDE_LABELS } from '../../../shared/connections.ts';
import { PORT_POE_MODE_LABELS, PORT_POE_MODES } from '../../../shared/constants.ts';
import { nodeHref } from '../../../shared/navigation.ts';
import { t } from '../../i18n/index.ts';
import surfaces from '../../styles/surfaces.module.css';
import { LinkAndTrace } from './LinkAndTrace.tsx';
import styles from './PortList.module.css';
import type { PortRow } from '../forms/item-form-state.ts';
import type { PortEnd, PortHolder } from './holders.ts';

// What is on each port, to read: the ports screen's list until Edit ports is
// pressed, when the editable table (forms/PortsTable) takes its place. The
// faceplate above it says which ports are taken; this says by what, on which
// VLAN, and at what speed, without opening sixteen ports to find out.

/** The front and the rear: the columns a panel's list has for its two sides. */
const PANEL_SIDES = 2;

interface PortListProps {
  readonly rows: readonly PortRow[];
  readonly holders: ReadonlyMap<number, PortHolder>;
  /** A patch panel: what is on the front and what is on the rear, not VLANs and speeds. */
  readonly panel: boolean;
  /** The property's own names for its tags. */
  readonly vlanNames: ReadonlyMap<string, string>;
  /** Left out for an account that links nothing (a field seat). */
  readonly onLink?: ((port: number) => void) | undefined;
  readonly onTrace: (port: number) => void;
}

/** "10 Staff", and on a trunk "99 Management, tagged 10, 40"; '' for a port with no tag. */
function vlanText(row: PortRow, names: ReadonlyMap<string, string>): string {
  const name = names.get(row.vlan);
  const native = name === undefined ? row.vlan : `${row.vlan} ${name}`;
  const tagged = row.mode === 'trunk' ? row.taggedVlans.trim() : '';
  return [native, tagged === '' ? '' : `${t('port_list.tagged')} ${tagged}`]
    .filter((part) => part !== '')
    .join(', ');
}

/** "Auto, 13.5 W"; '' while the port feeds nothing. */
function poeText(row: PortRow): string {
  const mode = PORT_POE_MODES.find((entry) => entry === row.poeMode);
  if (mode === undefined || mode === 'off') {
    return '';
  }
  const watts = row.poeWatts.trim();
  return watts === '' ? PORT_POE_MODE_LABELS[mode] : `${PORT_POE_MODE_LABELS[mode]}, ${watts} W`;
}

/** The devices and runs at the far end, each device a link to its page. */
function Ends({ ends }: { readonly ends: readonly PortEnd[] }) {
  return ends.map((end) => (
    <span key={end.linkId ?? end.name} className={styles['end']}>
      {end.itemId === null ? end.name : <Link href={nodeHref('item', end.itemId)}>{end.name}</Link>}
      {typeof end.port === 'number' ? ` ${t('port_list.port')} ${String(end.port)}` : null}
      {end.itemId === null || end.dropLabel === null ? null : ` via ${end.dropLabel}`}
    </span>
  ));
}

export function PortList({ rows, holders, panel, vlanNames, onLink, onTrace }: PortListProps) {
  if (rows.length === 0) {
    return <p className={surfaces['empty']}>{t('ports_table.no_ports_match_the_filter')}</p>;
  }
  return (
    <div className={surfaces['scroll']}>
      <table
        className={`${surfaces['table'] ?? ''} ${surfaces['stack'] ?? ''}`}
        aria-label={t('ports_table.port_map')}
      >
        <thead>
          <tr>
            <th scope="col">{t('ports_table.port')}</th>
            <th scope="col">{t('item_links.label')}</th>
            {panel ? (
              <>
                <th scope="col">{PORT_SIDE_LABELS.front}</th>
                <th scope="col">{PORT_SIDE_LABELS.rear}</th>
              </>
            ) : (
              <>
                <th scope="col">{t('ports_table.connected_to')}</th>
                <th scope="col">{t('devices_connections_panel.vlan')}</th>
                <th scope="col">{t('ports_table.speed')}</th>
                <th scope="col">{t('item_links.poe')}</th>
              </>
            )}
            <th scope="col">
              <span className={surfaces['visually-hidden']}>{t('vlans.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const number = Number(row.number);
            const holder = holders.get(number);
            const ends = holder?.ends ?? [];
            return (
              <tr key={row.number}>
                <td data-label={t('ports_table.port')} className={styles['number']}>
                  {row.number}
                </td>
                <td data-label={t('item_links.label')}>
                  {row.enabled ? (
                    row.label
                  ) : (
                    // One piece, so a phone's card keeps the two on one line.
                    <span>
                      {row.label}{' '}
                      <span className={surfaces['chip']}>{t('port_list.disabled')}</span>
                    </span>
                  )}
                </td>
                {panel && holder === undefined && row.connectedTo !== '' ? (
                  // Typed in words, which say no side of the panel.
                  <td data-label={t('ports_table.connected_to')} colSpan={PANEL_SIDES}>
                    {row.connectedTo}
                  </td>
                ) : panel ? (
                  <>
                    <td data-label={PORT_SIDE_LABELS.front}>
                      <Ends ends={ends.filter((end) => end.side === 'front')} />
                    </td>
                    <td data-label={PORT_SIDE_LABELS.rear}>
                      <Ends ends={ends.filter((end) => end.side === 'rear')} />
                    </td>
                  </>
                ) : (
                  <>
                    <td data-label={t('ports_table.connected_to')}>
                      {holder === undefined ? row.connectedTo : <Ends ends={ends} />}
                    </td>
                    <td data-label={t('devices_connections_panel.vlan')}>
                      {vlanText(row, vlanNames)}
                    </td>
                    <td data-label={t('ports_table.speed')}>{row.speed}</td>
                    <td data-label={t('item_links.poe')} className={styles['figure']}>
                      {poeText(row)}
                    </td>
                  </>
                )}
                <td className={styles['actions']}>
                  <LinkAndTrace port={number} holder={holder} onLink={onLink} onTrace={onTrace} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
