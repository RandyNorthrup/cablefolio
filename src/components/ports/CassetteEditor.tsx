// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { DEFAULT_CASSETTE_PORTS, PORT_CONNECTORS } from '../../../shared/constants.ts';
import { type Cassette, cassettePortCount } from '../../../shared/item-types.ts';
import { plural } from '../../../shared/plural.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import surfaces from '../../styles/surfaces.module.css';
import fields from '../form/fields.module.css';
import { RowAction } from '../RowAction.tsx';
import styles from './CassetteEditor.module.css';

// The cassettes a modular patch panel is built of: each a swappable block with
// its own name, port count, and connector. The panel's ports are the cassettes'
// ports together, so the count here drives the faceplate and the schedule.
// Editing happens on the ports screen, beside the port map, because a preset
// carries whatever cassettes it was saved with and the item form has no control
// for them.

interface CassetteRow {
  readonly id: string;
  readonly name: string;
  readonly portCount: string;
  readonly connector: string;
}

interface CassetteEditorProps {
  readonly cassettes: readonly Cassette[];
  readonly onSave: (cassettes: readonly Cassette[]) => void;
  readonly pending: boolean;
}

const DEFAULT_PORTS = DEFAULT_CASSETTE_PORTS;

function toRow(cassette: Cassette): CassetteRow {
  return {
    id: cassette.id,
    name: cassette.name,
    portCount: String(cassette.portCount),
    connector: cassette.connector ?? '',
  };
}

/** A new blank cassette, its ports at the common preset, with a stable id. */
function blankRow(): CassetteRow {
  return { id: crypto.randomUUID(), name: '', portCount: String(DEFAULT_PORTS), connector: '' };
}

/** A row back to a stored cassette; a blank or zero port count falls to one port. */
function toCassette(row: CassetteRow): Cassette {
  const count = Number(row.portCount);
  return {
    id: row.id,
    name: row.name.trim(),
    portCount: Number.isFinite(count) && count >= 1 ? Math.floor(count) : 1,
    ...(row.connector === '' ? {} : { connector: row.connector as Cassette['connector'] }),
  };
}

export function CassetteEditor({ cassettes, onSave, pending }: CassetteEditorProps) {
  const [rows, setRows] = useState<readonly CassetteRow[]>(() =>
    cassettes.map((cassette) => toRow(cassette)),
  );
  const total = cassettePortCount(rows.map((row) => toCassette(row)));
  const dirty =
    JSON.stringify(cassettes.map((cassette) => toRow(cassette))) !== JSON.stringify(rows);
  const setRow = (index: number, next: CassetteRow): void => {
    setRows((previous) => previous.map((row, at) => (at === index ? next : row)));
  };
  return (
    <section
      className={`${surfaces['card'] ?? ''} ${styles['card'] ?? ''}`}
      aria-label={t('cassette_editor.cassettes')}
    >
      <div className={styles['head']}>
        <h2 className={styles['title']}>{t('cassette_editor.cassettes')}</h2>
        <p className={styles['hint']}>
          {rows.length === 0
            ? 'A flat panel; add cassettes to build it from modules.'
            : `${plural(rows.length, 'cassette', 'cassettes')} · ${plural(total, 'port', 'ports')} together`}
        </p>
      </div>
      {rows.length === 0 ? null : (
        <ul className={styles['list']}>
          {rows.map((row, index) => (
            <li key={row.id} className={styles['row']}>
              <input
                className={`${fields['input'] ?? ''} ${styles['name'] ?? ''}`}
                aria-label={`Cassette ${String(index + 1)} name`}
                placeholder={`Cassette ${String(index + 1)}`}
                value={row.name}
                onChange={(event) => {
                  setRow(index, { ...row, name: event.target.value });
                }}
              />
              <input
                className={`${fields['input'] ?? ''} ${styles['count'] ?? ''}`}
                inputMode="numeric"
                aria-label={`Cassette ${String(index + 1)} ports`}
                value={row.portCount}
                onChange={(event) => {
                  setRow(index, { ...row, portCount: event.target.value });
                }}
              />
              <select
                className={`${fields['input'] ?? ''} ${fields['select'] ?? ''} ${styles['connector'] ?? ''}`}
                aria-label={`Cassette ${String(index + 1)} connector`}
                value={row.connector}
                onChange={(event) => {
                  setRow(index, { ...row, connector: event.target.value });
                }}
              >
                <option value="">—</option>
                {PORT_CONNECTORS.map((connector) => (
                  <option key={connector} value={connector}>
                    {connector}
                  </option>
                ))}
              </select>
              <RowAction
                kind="remove"
                label={`Remove cassette ${String(index + 1)}`}
                onClick={() => {
                  setRows((previous) => previous.filter((_, at) => at !== index));
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <div className={styles['actions']}>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          onClick={() => {
            setRows((previous) => [...previous, blankRow()]);
          }}
        >
          {t('cassette_editor.add_cassette')}
        </button>
        <button
          className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={!dirty || pending}
          onClick={() => {
            onSave(rows.map((row) => toCassette(row)));
          }}
        >
          {pending ? 'Saving…' : 'Save cassettes'}
        </button>
      </div>
    </section>
  );
}
