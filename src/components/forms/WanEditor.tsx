// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId } from 'react';
import { WAN_ADDRESS_MODES, WANS_MAX_ENTRIES } from '../../../shared/constants.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import fields from '../form/fields.module.css';
import editor from './editor.module.css';
import { EditorHeader } from './EditorHeader.tsx';
import { EMPTY_WAN_ROW, type WanRow } from './item-form-state.ts';
import { VlanDatalist } from './VlanDatalist.tsx';
import styles from './WanEditor.module.css';
import type { Vlan } from '../../../shared/schemas/vlan.ts';

// The WAN links of a gateway, one card each: a router or firewall with two
// ISPs, or a fiber line plus an LTE backup, records every link with its own
// address, gateway, and 802.1Q tag. The tag is what the ISP's handoff
// expects on the WAN interface (some fiber handoffs are untagged, left
// blank; others want a tag such as 201), so it sits beside the address it
// applies to.

/** The circuits offered as what a link lands on. */
interface CircuitChoice {
  readonly id: string;
  readonly label: string;
}

interface WanEditorProps {
  readonly label: string;
  readonly wans: readonly WanRow[];
  readonly onChange: (wans: readonly WanRow[]) => void;
  readonly errors: Readonly<Record<string, string>>;
  /** The error key prefix of this field ("details.wans"). */
  readonly errorKey: string;
  /** The property's VLAN table, offered on the tag field; a tag it lacks still saves. */
  readonly vlans?: readonly Vlan[] | undefined;
  /** The client's circuits, offered as the service each link lands on. */
  readonly circuits?: readonly CircuitChoice[] | undefined;
}

/** The one WAN cell that holds a VLAN tag, and so takes the property's suggestions. */
const VLAN_KEY = 'vlan';

interface WanInput {
  readonly key: keyof Omit<WanRow, 'mode'>;
  readonly label: string;
  readonly placeholder: string;
  readonly inputMode?: 'numeric' | 'tel' | 'text';
}

const INPUTS: readonly WanInput[] = [
  { key: 'label', label: 'Label', placeholder: 'Primary' },
  { key: 'isp', label: 'ISP', placeholder: 'Spectrum' },
  { key: 'ipAddress', label: 'WAN IP', placeholder: '203.0.113.10/30' },
  { key: 'gateway', label: 'Gateway', placeholder: '203.0.113.9' },
  { key: 'vlan', label: 'VLAN tag', placeholder: 'Untagged', inputMode: 'numeric' },
  { key: 'interfaceName', label: 'Interface', placeholder: 'WAN1' },
  { key: 'accountNumber', label: 'Account number', placeholder: '8841-2207' },
  { key: 'supportPhone', label: 'Support phone', placeholder: '800-555-0199', inputMode: 'tel' },
];

export function WanEditor({
  label,
  wans,
  onChange,
  errors,
  errorKey,
  vlans = [],
  circuits = [],
}: WanEditorProps) {
  const listId = useId();
  const update = (index: number, patch: Partial<WanRow>) => {
    onChange(wans.map((wan, at) => (at === index ? { ...wan, ...patch } : wan)));
  };
  const listError = errors[errorKey];
  return (
    <div className={editor['wrapper']}>
      {vlans.length === 0 ? null : <VlanDatalist id={listId} vlans={vlans} />}
      <EditorHeader
        label={label}
        addLabel={t('wan_editor.add_wan')}
        disabled={wans.length >= WANS_MAX_ENTRIES}
        onAdd={() => {
          onChange([...wans, { ...EMPTY_WAN_ROW, label: `WAN ${String(wans.length + 1)}` }]);
        }}
      />
      {wans.length === 0 ? (
        <p className={editor['empty']}>{t('wan_editor.no_wan_links_recorded_add')}</p>
      ) : null}
      {wans.map((wan, index) => {
        const number = String(index + 1);
        const prefix = `wan-${number}`;
        return (
          <fieldset key={prefix} className={styles['card']}>
            <legend className={styles['legend']}>
              {t('wan_editor.wan')} {number}
              {wan.label === '' ? '' : ` · ${wan.label}`}
            </legend>
            <div className={styles['grid']}>
              {INPUTS.map((input) => {
                const id = `${prefix}-${input.key}`;
                const error = errors[`${errorKey}.${String(index)}.${input.key}`];
                return (
                  <div key={input.key} className={styles['cell']}>
                    <label className={fields['label']} htmlFor={id}>
                      {input.label}
                    </label>
                    <input
                      id={id}
                      className={fields['input']}
                      value={wan[input.key]}
                      placeholder={input.placeholder}
                      inputMode={input.inputMode ?? 'text'}
                      list={input.key === VLAN_KEY && vlans.length > 0 ? listId : undefined}
                      aria-invalid={error === undefined ? undefined : true}
                      aria-describedby={error === undefined ? undefined : `${id}-error`}
                      onChange={(event) => {
                        update(index, { [input.key]: event.target.value });
                      }}
                    />
                    {error === undefined ? null : (
                      <p id={`${id}-error`} className={fields['error']} role="alert">
                        {error}
                      </p>
                    )}
                  </div>
                );
              })}
              {circuits.length === 0 ? null : (
                <div className={styles['cell']}>
                  <label className={fields['label']} htmlFor={`${prefix}-circuit`}>
                    {t('wan_editor.circuit')}
                  </label>
                  <select
                    id={`${prefix}-circuit`}
                    className={`${fields['input'] ?? ''} ${fields['select'] ?? ''}`}
                    value={wan.circuitId}
                    onChange={(event) => {
                      update(index, { circuitId: event.target.value });
                    }}
                  >
                    <option value="">{t('wan_editor.not_recorded')}</option>
                    {circuits.map((circuit) => (
                      <option key={circuit.id} value={circuit.id}>
                        {circuit.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className={styles['cell']}>
                <label className={fields['label']} htmlFor={`${prefix}-mode`}>
                  {t('wan_editor.address_mode')}
                </label>
                <select
                  id={`${prefix}-mode`}
                  className={`${fields['input'] ?? ''} ${fields['select'] ?? ''}`}
                  value={wan.mode}
                  onChange={(event) => {
                    update(index, { mode: event.target.value });
                  }}
                >
                  <option value="">{t('radios_editor.not_set')}</option>
                  {WAN_ADDRESS_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                onChange(wans.filter((_, at) => at !== index));
              }}
            >
              {t('wan_editor.remove_wan')} {number}
            </button>
          </fieldset>
        );
      })}
      {listError === undefined ? null : (
        <p className={fields['error']} role="alert">
          {listError}
        </p>
      )}
    </div>
  );
}
