// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  activeFields,
  isWlanList,
  ITEM_TYPE_DEFINITIONS,
  type ItemType,
} from '../../../shared/item-types.ts';
import { describeCircuit } from '../../../shared/schemas/circuit.ts';
import { describeWlan } from '../../../shared/schemas/wlan.ts';
import { t } from '../../i18n/index.ts';
import pairs from '../form/fields.module.css';
import { CheckboxField, NumberField, SelectField, TextField } from '../form/fields.tsx';
import styles from './DetailsFields.module.css';
import editor from './editor.module.css';
import { type DetailValue, isRadioRows, isWanRows, isWordList } from './item-form-state.ts';
import { RadiosEditor } from './RadiosEditor.tsx';
import { WanEditor } from './WanEditor.tsx';
import type { Circuit } from '../../../shared/schemas/circuit.ts';
import type { Vlan } from '../../../shared/schemas/vlan.ts';
import type { Wlan } from '../../../shared/schemas/wlan.ts';
import type { FieldErrors } from '../form/validation.ts';

// The typed `details` of one item type, as a fieldset: the registry in
// shared/item-types.ts decides which fields appear and what each one is.
// The item form and the preset form record the same typed object, so both
// render this rather than each laying the fields out again. Port rows are
// the one field kind with no control here: a device's ports are managed on
// its own ports screen, where every port is shown, and a preset keeps
// whatever rows it was saved with.

interface DetailsFieldsProps {
  readonly type: ItemType;
  readonly details: Readonly<Record<string, DetailValue>>;
  readonly errors: FieldErrors;
  readonly onChange: (key: string, value: DetailValue) => void;
  /** The property's VLAN table, offered where a WAN link's tag is typed. */
  readonly vlans?: readonly Vlan[] | undefined;
  /**
   * The client's WLAN table, offered where an access point says which networks
   * it broadcasts and where a wireless device says which one its wireless port
   * joined.
   */
  readonly wlans?: readonly Wlan[] | undefined;
  /** The client's circuits, offered as what a WAN link lands on. */
  readonly circuits?: readonly Circuit[] | undefined;
}

export function DetailsFields({
  type,
  details,
  errors,
  onChange,
  vlans,
  wlans,
  circuits,
}: DetailsFieldsProps) {
  const fields = activeFields(type, details);
  if (fields.length === 0) {
    return null;
  }
  return (
    <fieldset className={editor['group']}>
      <legend className={editor['legend']}>
        {ITEM_TYPE_DEFINITIONS[type].label} {t('details_fields.details')}
      </legend>
      {/* Two to a row where the form has room: the registry's order
          stands, so a list editor or a group of checkboxes after a lone
          short field leaves that field's partner cell empty. */}
      <div className={pairs['pairs']}>
        {fields.map((field) => {
          const value = details[field.key];
          switch (field.kind) {
            case 'number': {
              return (
                <NumberField
                  key={field.key}
                  label={field.label}
                  value={typeof value === 'string' ? value : ''}
                  onChange={(next) => {
                    onChange(field.key, next);
                  }}
                  error={errors[`details.${field.key}`]}
                  min={field.min}
                  max={field.max}
                  presets={field.presets}
                />
              );
            }
            case 'text': {
              return (
                <TextField
                  key={field.key}
                  label={field.label}
                  value={typeof value === 'string' ? value : ''}
                  onChange={(next) => {
                    onChange(field.key, next);
                  }}
                  error={errors[`details.${field.key}`]}
                />
              );
            }
            case 'choice': {
              return (
                <SelectField
                  key={field.key}
                  label={field.label}
                  value={typeof value === 'string' ? value : ''}
                  onChange={(next) => {
                    onChange(field.key, next);
                  }}
                  options={[
                    ...(field.required === true ? [] : [{ value: '', label: 'Not set' }]),
                    ...(field.options ?? []).map((option) => ({
                      value: String(option),
                      label:
                        field.unit === undefined
                          ? String(option)
                          : `${String(option)} ${field.unit}`,
                    })),
                  ]}
                  error={errors[`details.${field.key}`]}
                />
              );
            }
            case 'multi': {
              const chosen = isWordList(value) ? value : [];
              return (
                <fieldset key={field.key} className={styles['choices']}>
                  <legend className={styles['choices-label']}>{field.label}</legend>
                  {(field.options ?? []).map((option) => {
                    const word = String(option);
                    return (
                      <CheckboxField
                        key={word}
                        label={word}
                        checked={chosen.includes(word)}
                        onChange={(next) => {
                          onChange(
                            field.key,
                            next ? [...chosen, word] : chosen.filter((entry) => entry !== word),
                          );
                        }}
                      />
                    );
                  })}
                </fieldset>
              );
            }
            case 'boolean': {
              return (
                <CheckboxField
                  key={field.key}
                  label={field.label}
                  checked={value === true}
                  onChange={(next) => {
                    onChange(field.key, next);
                  }}
                />
              );
            }
            case 'ports':
            case 'cassettes': {
              // Managed on the device's ports screen, where every port and
              // every cassette is shown; a preset keeps whatever it holds.
              return null;
            }
            case 'wans': {
              return (
                <WanEditor
                  key={field.key}
                  label={field.label}
                  wans={isWanRows(value) ? value : []}
                  onChange={(next) => {
                    onChange(field.key, next);
                  }}
                  errors={errors}
                  errorKey={`details.${field.key}`}
                  vlans={vlans}
                  circuits={(circuits ?? []).map((circuit) => ({
                    id: circuit.id,
                    label: describeCircuit(circuit),
                  }))}
                />
              );
            }
            case 'wlans': {
              const list = wlans ?? [];
              const chosen = isWlanList(value) ? value : [];
              if (list.length === 0) {
                return (
                  <p key={field.key} className={styles['empty-note']}>
                    {field.label}
                    {t('details_fields.no_wlan_is_recorded_for')}
                  </p>
                );
              }
              return (
                <fieldset key={field.key} className={styles['choices']}>
                  <legend className={styles['choices-label']}>{field.label}</legend>
                  {list.map((network) => (
                    <CheckboxField
                      key={network.id}
                      label={describeWlan(network)}
                      checked={chosen.includes(network.id)}
                      onChange={(next) => {
                        onChange(
                          field.key,
                          next
                            ? [...chosen, network.id]
                            : chosen.filter((entry) => entry !== network.id),
                        );
                      }}
                    />
                  ))}
                </fieldset>
              );
            }
            case 'wlan': {
              const list = wlans ?? [];
              if (list.length === 0) {
                return (
                  <p key={field.key} className={styles['empty-note']}>
                    {field.label}
                    {t('details_fields.no_wlan_is_recorded_for')}
                  </p>
                );
              }
              return (
                <SelectField
                  key={field.key}
                  label={field.label}
                  value={typeof value === 'string' ? value : ''}
                  onChange={(next) => {
                    onChange(field.key, next);
                  }}
                  options={[
                    { value: '', label: 'Not on a WLAN' },
                    ...list.map((network) => ({
                      value: network.id,
                      label: describeWlan(network),
                    })),
                  ]}
                  error={errors[`details.${field.key}`]}
                />
              );
            }
            case 'radios': {
              return (
                <RadiosEditor
                  key={field.key}
                  label={field.label}
                  radios={isRadioRows(value) ? value : []}
                  onChange={(next) => {
                    onChange(field.key, next);
                  }}
                  errors={errors}
                  errorKey={`details.${field.key}`}
                />
              );
            }
          }
        })}
      </div>
    </fieldset>
  );
}
