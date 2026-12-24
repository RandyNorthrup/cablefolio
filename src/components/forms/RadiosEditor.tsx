// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { RADIO_BANDS, RADIO_WIDTHS, RADIOS_MAX_ENTRIES } from '../../../shared/constants.ts';
import { RADIO_FIELD_LABELS, radioName } from '../../../shared/radio.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import surfaces from '../../styles/surfaces.module.css';
import fields from '../form/fields.module.css';
import editor from './editor.module.css';
import { EditorHeader } from './EditorHeader.tsx';
import { EMPTY_RADIO_ROW, type RadioRow } from './item-form-state.ts';
import styles from './PortsTable.module.css';

// The radios of a Wi-Fi device as a small table, one row each: the band it
// works in, the channel it is on, how wide, and its transmit power as the
// controller shows it. A planner sets these per radio (a tri-band AP has
// three), so one "channel" field was never enough. The table is dressed
// like the port map: the same kind of table, edited in place.

interface RadiosEditorProps {
  readonly label: string;
  readonly radios: readonly RadioRow[];
  readonly onChange: (radios: readonly RadioRow[]) => void;
  readonly errors: Readonly<Record<string, string>>;
  /** The error key prefix of this field ("details.radios"). */
  readonly errorKey: string;
}

/** The lists a cell chooses from, with what each choice reads as; the two typed cells have none. */
const CHOICES: Readonly<
  Partial<Record<keyof RadioRow, { readonly values: readonly string[]; readonly unit: string }>>
> = {
  band: { values: RADIO_BANDS, unit: '' },
  width: { values: RADIO_WIDTHS, unit: ' MHz' },
};

const COLUMNS: readonly { readonly key: keyof RadioRow; readonly label: string }[] = [
  { key: 'band', label: 'Band' },
  { key: 'channel', label: 'Channel' },
  { key: 'width', label: 'Width' },
  { key: 'txPower', label: 'TX power' },
];

export function RadiosEditor({ label, radios, onChange, errors, errorKey }: RadiosEditorProps) {
  const update = (index: number, patch: Partial<RadioRow>) => {
    onChange(radios.map((radio, at) => (at === index ? { ...radio, ...patch } : radio)));
  };
  const listError = errors[errorKey];
  return (
    <div className={editor['wrapper']}>
      <EditorHeader
        label={label}
        addLabel={t('radios_editor.add_radio')}
        disabled={radios.length >= RADIOS_MAX_ENTRIES}
        onAdd={() => {
          onChange([...radios, EMPTY_RADIO_ROW]);
        }}
      />
      {radios.length === 0 ? (
        <p className={editor['empty']}>{t('radios_editor.no_radios_recorded_add_one')}</p>
      ) : (
        <div className={surfaces['scroll']}>
          <table className={styles['table']} aria-label={label}>
            <thead>
              <tr>
                <th scope="col">{t('radios_editor.radio')}</th>
                {COLUMNS.map((column) => (
                  <th key={column.key} scope="col">
                    {column.label}
                  </th>
                ))}
                <th scope="col">
                  <span className={surfaces['visually-hidden']}>{t('checklist_steps.remove')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {radios.map((radio, index) => {
                const name = radioName(index);
                return (
                  <tr key={name}>
                    <td className={styles['number']}>{index + 1}</td>
                    {COLUMNS.map((column) => {
                      const choices = CHOICES[column.key];
                      const cellError = errors[`${errorKey}.${String(index)}.${column.key}`];
                      const cellLabel = `${name} ${RADIO_FIELD_LABELS[column.key]}`;
                      return (
                        <td key={column.key}>
                          {choices === undefined ? (
                            <input
                              className={fields['input']}
                              aria-label={cellLabel}
                              aria-invalid={cellError === undefined ? undefined : true}
                              value={radio[column.key]}
                              onChange={(event) => {
                                update(index, { [column.key]: event.target.value });
                              }}
                            />
                          ) : (
                            <select
                              className={`${fields['input'] ?? ''} ${fields['select'] ?? ''}`}
                              aria-label={cellLabel}
                              value={radio[column.key]}
                              onChange={(event) => {
                                update(index, { [column.key]: event.target.value });
                              }}
                            >
                              <option value="">{t('radios_editor.not_set')}</option>
                              {choices.values.map((choice) => (
                                <option key={choice} value={choice}>
                                  {choice}
                                  {choices.unit}
                                </option>
                              ))}
                            </select>
                          )}
                          {cellError === undefined ? null : (
                            <p className={fields['error']} role="alert">
                              {cellError}
                            </p>
                          )}
                        </td>
                      );
                    })}
                    <td>
                      <button
                        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                        type="button"
                        onClick={() => {
                          onChange(radios.filter((_, at) => at !== index));
                        }}
                      >
                        {t('checklist_steps.remove')} {name}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {listError === undefined ? null : (
        <p className={fields['error']} role="alert">
          {listError}
        </p>
      )}
    </div>
  );
}
