// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  DEFAULT_PORT_POE_MODE,
  PORT_POE_MODE_LABELS,
  PORT_POE_MODES,
  PORT_DUPLEXES,
  PORT_SPEEDS,
} from '../../../shared/constants.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import { CheckboxField, NumberField, SelectField, TextField } from '../form/fields.tsx';
import {
  type BulkChanges,
  clampRange,
  hasBulkChange,
  type PortRange,
  rangePorts,
} from './port-bulk.ts';
import styles from './PortBulkEdit.module.css';
import type { Vlan } from '../../../shared/schemas/vlan.ts';

// Set VLAN, PoE mode, speed, or a label across a range of ports at once. The
// range is chosen by Shift-clicking the faceplate or by the first/ last stepper
// here; each attribute is applied only when its box is checked, so a bulk edit
// never quietly clears the fields it was not asked to touch. The change is
// written into the same per-port draft a single edit uses, so Save ports and
// Discard changes work exactly as before.

interface PortBulkEditProps {
  readonly capacity: number;
  readonly range: PortRange | null;
  readonly onRangeChange: (range: PortRange | null) => void;
  /** The property's VLAN tags, offered as suggestions on the VLAN field. */
  readonly vlans: readonly Vlan[];
  readonly onApply: (changes: BulkChanges) => void;
}

const NONE_SPEED = '';
const NONE_DUPLEX = '';

export function PortBulkEdit({
  capacity,
  range,
  onRangeChange,
  vlans,
  onApply,
}: PortBulkEditProps) {
  const [applyLabel, setApplyLabel] = useState(false);
  const [label, setLabel] = useState('');
  const [applyVlan, setApplyVlan] = useState(false);
  const [vlan, setVlan] = useState('');
  const [applySpeed, setApplySpeed] = useState(false);
  const [speed, setSpeed] = useState<string>(NONE_SPEED);
  const [applyDuplex, setApplyDuplex] = useState(false);
  const [duplex, setDuplex] = useState<string>(NONE_DUPLEX);
  const [applyPoe, setApplyPoe] = useState(false);
  const [poeMode, setPoeMode] = useState<string>(DEFAULT_PORT_POE_MODE);

  const changes: BulkChanges = {
    ...(applyLabel ? { label } : {}),
    ...(applyVlan ? { vlan } : {}),
    ...(applySpeed ? { speed } : {}),
    ...(applyDuplex ? { duplex } : {}),
    ...(applyPoe ? { poeMode } : {}),
  };
  const count = range === null ? 0 : rangePorts(range).length;
  const ready = range !== null && hasBulkChange(changes);

  const changeFirst = (value: string) => {
    const first = Number(value);
    onRangeChange(clampRange(first, range?.to ?? first, capacity));
  };
  const changeLast = (value: string) => {
    const last = Number(value);
    onRangeChange(clampRange(range?.from ?? last, last, capacity));
  };

  return (
    // Folded until a range is chosen on the faceplate or it is opened: most
    // edits are of one port, in the table under it.
    <details className={styles['bulk']} open={range !== null || undefined}>
      <summary>{t('port_bulk_edit.bulk_edit_ports')}</summary>
      <p className={styles['summary']}>
        {range === null
          ? 'Shift-click two ports on the faceplate, or set the first and last port here, then check what to set on all of them.'
          : `Editing ports ${String(range.from)}–${String(range.to)} (${String(count)} ${count === 1 ? 'port' : 'ports'}).`}
      </p>
      <div className={styles['range']}>
        <NumberField
          label={t('port_bulk_edit.first_port')}
          value={range === null ? '' : String(range.from)}
          onChange={changeFirst}
          min={1}
          max={capacity}
        />
        <NumberField
          label={t('port_bulk_edit.last_port')}
          value={range === null ? '' : String(range.to)}
          onChange={changeLast}
          min={1}
          max={capacity}
        />
      </div>
      <div className={styles['fields']}>
        <div className={styles['field']}>
          <CheckboxField
            label={t('port_bulk_edit.set_label')}
            checked={applyLabel}
            onChange={setApplyLabel}
          />
          {applyLabel ? (
            <TextField label={t('item_links.label')} value={label} onChange={setLabel} />
          ) : null}
        </div>
        <div className={styles['field']}>
          <CheckboxField
            label={t('port_bulk_edit.set_vlan')}
            checked={applyVlan}
            onChange={setApplyVlan}
          />
          {applyVlan ? (
            <TextField
              label={t('devices_connections_panel.vlan')}
              value={vlan}
              onChange={setVlan}
              list={vlans.map((entry) => String(entry.tag))}
              hint={t('port_bulk_edit.blank_clears_the_vlan_on')}
            />
          ) : null}
        </div>
        <div className={styles['field']}>
          <CheckboxField
            label={t('port_bulk_edit.set_speed')}
            checked={applySpeed}
            onChange={setApplySpeed}
          />
          {applySpeed ? (
            <SelectField
              label={t('ports_table.speed')}
              value={speed}
              onChange={setSpeed}
              options={[
                { value: NONE_SPEED, label: '—' },
                ...PORT_SPEEDS.map((entry) => ({ value: entry, label: entry })),
              ]}
            />
          ) : null}
        </div>
        <div className={styles['field']}>
          <CheckboxField
            label={t('port_bulk_edit.set_duplex')}
            checked={applyDuplex}
            onChange={setApplyDuplex}
          />
          {applyDuplex ? (
            <SelectField
              label={t('ports_table.duplex')}
              value={duplex}
              onChange={setDuplex}
              options={[
                { value: NONE_DUPLEX, label: '—' },
                ...PORT_DUPLEXES.map((entry) => ({ value: entry, label: entry })),
              ]}
            />
          ) : null}
        </div>
        <div className={styles['field']}>
          <CheckboxField
            label={t('port_bulk_edit.set_poe_mode')}
            checked={applyPoe}
            onChange={setApplyPoe}
          />
          {applyPoe ? (
            <SelectField
              label={t('port_bulk_edit.poe_mode')}
              value={poeMode}
              onChange={setPoeMode}
              options={PORT_POE_MODES.map((mode) => ({
                value: mode,
                label: PORT_POE_MODE_LABELS[mode],
              }))}
            />
          ) : null}
        </div>
      </div>
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        disabled={!ready}
        onClick={() => {
          onApply(changes);
        }}
      >
        {range === null
          ? 'Apply to range'
          : `Apply to ports ${String(range.from)}–${String(range.to)}`}
      </button>
    </details>
  );
}
