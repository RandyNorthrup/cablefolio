// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ITEM_UNIT_CHOICES } from '../../../shared/constants.ts';
import { t } from '../../i18n/index.ts';
import { SelectField } from '../form/fields.tsx';

// How tall a mounted device is, in rack units: the usual sizes as a list, with
// "Not set" for anything that is not mounted. Heights step by half a unit, so
// the list offers half steps for the small sizes. The item form asks it of a
// device and the preset form of a model, so the choices are described once
// rather than in both.

interface UnitsFieldProps {
  /** The height as typed; empty means not set. */
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error?: string | undefined;
  readonly hint: string;
}

export function UnitsField({ value, onChange, error, hint }: UnitsFieldProps) {
  const listed = ITEM_UNIT_CHOICES.map(String);
  return (
    <SelectField
      label={t('units_field.height_u')}
      value={value}
      onChange={onChange}
      options={[
        { value: '', label: 'Not set' },
        // A device whose height is a valid half-U the usual list does not
        // carry (e.g. 3.5U) still shows its own value while it is edited.
        ...(value !== '' && !listed.includes(value) ? [{ value, label: `${value}U` }] : []),
        ...ITEM_UNIT_CHOICES.map((choice) => ({
          value: String(choice),
          label: `${String(choice)}U`,
        })),
      ]}
      error={error}
      hint={hint}
    />
  );
}
