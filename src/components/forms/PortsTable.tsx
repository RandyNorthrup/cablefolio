// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import {
  PORT_CONNECTORS,
  PORT_MODES,
  PORT_POE_MODE_LABELS,
  PORT_POE_MODES,
  PORT_DUPLEXES,
  PORT_SPEEDS,
} from '../../../shared/constants.ts';
import { connectorFamily, hasTransceiver, transceiverText } from '../../../shared/item-types.ts';
import { vlanNamesByTag } from '../../../shared/vlan.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import surfaces from '../../styles/surfaces.module.css';
import fields from '../form/fields.module.css';
import { LinkAndTrace } from '../ports/LinkAndTrace.tsx';
import { PortModuleForm } from '../ports/PortModuleForm.tsx';
import { Sheet } from '../Sheet.tsx';
import styles from './PortsTable.module.css';
import { VlanDatalist } from './VlanDatalist.tsx';
import type { Vlan } from '../../../shared/schemas/vlan.ts';
import type { PortHolder } from '../ports/holders.ts';
import type { PortRow } from './item-form-state.ts';

// The port map of a switch or patch panel: one row per numbered port with
// its label, VLAN, and PoE editable in place, and what holds the port (a
// link to another device, or a cable run landing there). A free port
// offers "Link"; a linked one offers "Unlink". The VLAN cell suggests the
// property's own tags and names the one it recognizes, without refusing a
// tag the table has not been told about yet.

interface PortsTableProps {
  readonly rows: readonly PortRow[];
  readonly holders: ReadonlyMap<number, PortHolder>;
  /** The property's VLAN table, for the tag suggestions and their names. */
  readonly vlans?: readonly Vlan[] | undefined;
  readonly onChange: (row: PortRow) => void;
  /**
   * Link a free port, and unlink a held one. Left out for an account that links
   * nothing (a field seat), and their buttons with them; Trace stays.
   */
  readonly onLink?: ((port: number) => void) | undefined;
  readonly onUnlink?: ((linkId: string) => void) | undefined;
  readonly onTrace: (port: number) => void;
}

const CELL = `${fields['input'] ?? ''} ${styles['cell'] ?? ''}`;

/**
 * Whether a port can hold a module: its connector is a cage (SFP and its kin),
 * or it already records one. A copper jack or a fiber coupler takes none, so
 * its cell offers nothing.
 */
function takesModule(row: PortRow): boolean {
  const connector = PORT_CONNECTORS.find((entry) => entry === row.connector);
  return (
    hasTransceiver(row.module) || (connector !== undefined && connectorFamily(connector) === 'cage')
  );
}
// A select is a field box too: `select` alone draws only the chevron, no box.
const SELECT_CELL = `${CELL} ${fields['select'] ?? ''}`;

export function PortsTable({
  rows,
  holders,
  vlans = [],
  onChange,
  onLink,
  onUnlink,
  onTrace,
}: PortsTableProps) {
  const listId = useId();
  const vlanNames = vlanNamesByTag(vlans);
  // The port whose module is being recorded, by its number.
  const [moduleOf, setModuleOf] = useState<string | null>(null);
  const editingModule = rows.find((row) => row.number === moduleOf);
  if (rows.length === 0) {
    return <p className={styles['empty']}>{t('ports_table.no_ports_match_the_filter')}</p>;
  }
  return (
    <div className={surfaces['scroll']}>
      {editingModule === undefined ? null : (
        <Sheet
          title={`Module in port ${editingModule.number}`}
          onClose={() => {
            setModuleOf(null);
          }}
          initialFocus="first-field"
        >
          <PortModuleForm
            module={editingModule.module}
            onKeep={(module) => {
              onChange({ ...editingModule, module });
              setModuleOf(null);
            }}
            onCancel={() => {
              setModuleOf(null);
            }}
          />
        </Sheet>
      )}
      {vlans.length === 0 ? null : <VlanDatalist id={listId} vlans={vlans} />}
      <table
        className={`${surfaces['table'] ?? ''} ${styles['table'] ?? ''}`}
        aria-label={t('ports_table.port_map')}
      >
        <thead>
          <tr>
            <th scope="col">{t('ports_table.port')}</th>
            <th scope="col">{t('item_links.label')}</th>
            <th scope="col">{t('ports_table.connector')}</th>
            <th scope="col">{t('ports_table.module')}</th>
            <th scope="col">{t('ports_table.positions')}</th>
            <th scope="col">{t('ports_table.speed')}</th>
            <th scope="col">{t('ports_table.duplex')}</th>
            <th scope="col">{t('ports_table.mode')}</th>
            <th scope="col">{t('devices_connections_panel.vlan')}</th>
            <th scope="col">{t('ports_table.tagged')}</th>
            <th scope="col">{t('item_links.poe')}</th>
            <th scope="col">{t('item_links.poe_w')}</th>
            <th scope="col">{t('ports_table.on')}</th>
            <th scope="col">{t('ports_table.connected_to')}</th>
            <th scope="col">
              <span className={surfaces['visually-hidden']}>{t('connect_form.link')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const number = Number(row.number);
            const holder = holders.get(number);
            return (
              <tr key={row.number}>
                <td className={styles['number']}>{row.number}</td>
                <td>
                  <input
                    className={`${CELL} ${styles['words'] ?? ''}`}
                    aria-label={`Port ${row.number} label`}
                    value={row.label}
                    onChange={(event) => {
                      onChange({ ...row, label: event.target.value });
                    }}
                  />
                </td>
                <td>
                  <select
                    className={SELECT_CELL}
                    aria-label={`Port ${row.number} connector`}
                    value={row.connector}
                    onChange={(event) => {
                      onChange({ ...row, connector: event.target.value });
                    }}
                  >
                    <option value="">—</option>
                    {PORT_CONNECTORS.map((connector) => (
                      <option key={connector} value={connector}>
                        {connector}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {takesModule(row) ? (
                    <button
                      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''} ${styles['module'] ?? ''}`}
                      type="button"
                      data-tooltip={transceiverText(row.module) || undefined}
                      onClick={() => {
                        setModuleOf(row.number);
                      }}
                    >
                      {/* Named from what it shows, then which port (WCAG 2.5.3):
                          "Add module in port 24", "10GBASE-LR module in port 24". */}
                      {hasTransceiver(row.module)
                        ? row.module.standard.trim() || transceiverText(row.module)
                        : 'Add'}{' '}
                      <span className={surfaces['visually-hidden']}>
                        {t('ports_table.module_in_port')} {row.number}
                      </span>
                    </button>
                  ) : (
                    <span className={styles['none']}>—</span>
                  )}
                </td>
                <td>
                  <input
                    className={`${CELL} ${styles['watts'] ?? ''}`}
                    inputMode="numeric"
                    aria-label={`Port ${row.number} positions`}
                    placeholder="1"
                    value={row.positions}
                    onChange={(event) => {
                      onChange({ ...row, positions: event.target.value });
                    }}
                  />
                </td>
                <td>
                  <select
                    className={SELECT_CELL}
                    aria-label={`Port ${row.number} speed`}
                    value={row.speed}
                    onChange={(event) => {
                      onChange({ ...row, speed: event.target.value });
                    }}
                  >
                    <option value="">—</option>
                    {PORT_SPEEDS.map((speed) => (
                      <option key={speed} value={speed}>
                        {speed}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select
                    className={SELECT_CELL}
                    aria-label={`Port ${row.number} duplex`}
                    value={row.duplex}
                    onChange={(event) => {
                      onChange({ ...row, duplex: event.target.value });
                    }}
                  >
                    <option value="">—</option>
                    {PORT_DUPLEXES.map((duplex) => (
                      <option key={duplex} value={duplex}>
                        {duplex}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select
                    className={SELECT_CELL}
                    aria-label={`Port ${row.number} mode`}
                    value={row.mode}
                    onChange={(event) => {
                      onChange({ ...row, mode: event.target.value });
                    }}
                  >
                    {PORT_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode === 'trunk' ? 'Trunk' : 'Access'}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={styles['vlan']}>
                  <input
                    className={CELL}
                    aria-label={`Port ${row.number} VLAN`}
                    value={row.vlan}
                    list={vlans.length === 0 ? undefined : listId}
                    onChange={(event) => {
                      onChange({ ...row, vlan: event.target.value });
                    }}
                  />
                  {vlanNames.has(row.vlan) ? (
                    <span className={styles['vlan-name']}>{vlanNames.get(row.vlan)}</span>
                  ) : null}
                </td>
                <td>
                  {row.mode === 'trunk' ? (
                    <input
                      className={CELL}
                      aria-label={`Port ${row.number} tagged VLANs`}
                      placeholder="20, 30"
                      value={row.taggedVlans}
                      onChange={(event) => {
                        onChange({ ...row, taggedVlans: event.target.value });
                      }}
                    />
                  ) : (
                    <span className={styles['none']}>—</span>
                  )}
                </td>
                <td>
                  <select
                    className={SELECT_CELL}
                    aria-label={`Port ${row.number} PoE mode`}
                    value={row.poeMode}
                    onChange={(event) => {
                      // Keep the backward-compatible `poe` flag in step with the mode.
                      onChange({
                        ...row,
                        poeMode: event.target.value,
                        poe: event.target.value !== 'off',
                      });
                    }}
                  >
                    {PORT_POE_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {PORT_POE_MODE_LABELS[mode]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    className={`${CELL} ${styles['watts'] ?? ''}`}
                    inputMode="decimal"
                    aria-label={`Port ${row.number} PoE W`}
                    value={row.poeWatts}
                    onChange={(event) => {
                      onChange({ ...row, poeWatts: event.target.value });
                    }}
                  />
                </td>
                <td className={styles['center']}>
                  <input
                    type="checkbox"
                    aria-label={`Port ${row.number} enabled`}
                    checked={row.enabled}
                    onChange={(event) => {
                      onChange({ ...row, enabled: event.target.checked });
                    }}
                  />
                </td>
                <td>
                  {holder === undefined ? (
                    <input
                      className={`${CELL} ${styles['words'] ?? ''}`}
                      aria-label={`Port ${row.number} connected to`}
                      value={row.connectedTo}
                      onChange={(event) => {
                        onChange({ ...row, connectedTo: event.target.value });
                      }}
                    />
                  ) : (
                    <span className={styles['holder']}>{holder.text}</span>
                  )}
                </td>
                <td className={styles['actions']}>
                  <LinkAndTrace port={number} holder={holder} onLink={onLink} onTrace={onTrace} />
                  {onUnlink === undefined
                    ? null
                    : holder?.links.map((link) => (
                        <button
                          key={link.id}
                          className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
                          type="button"
                          aria-label={`Unlink${link.side === '' ? '' : ` ${link.side} of`} port ${row.number}`}
                          onClick={() => {
                            onUnlink(link.id);
                          }}
                        >
                          {t('item_links.unlink')}
                          {link.side === '' ? '' : ` ${link.side}`}
                        </button>
                      ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
