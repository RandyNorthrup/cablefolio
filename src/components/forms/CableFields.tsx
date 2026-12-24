// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CABLE_TYPE_LABELS,
  CABLE_TYPES,
  DROP_COLOR_LABELS,
  DROP_COLORS,
  LENGTH_UNITS,
  type LengthUnit,
} from '../../../shared/cable.ts';
import { t } from '../../i18n/index.ts';
import { NumberField, SelectField } from '../form/fields.tsx';

// The cable a link records for itself — type, color, length, unit — as the
// link form offers it when a link is made and the details form when it is
// edited. A link carried over a run has none of these: the run is
// the cable, so neither form shows them.

const NONE = '';

interface CableFieldsProps {
  readonly cableType: string;
  readonly color: string;
  readonly length: string;
  readonly lengthUnit: LengthUnit;
  readonly onCableType: (value: string) => void;
  readonly onColor: (value: string) => void;
  readonly onLength: (value: string) => void;
  readonly onLengthUnit: (unit: LengthUnit) => void;
  readonly cableTypeHint?: string | undefined;
}

export function CableFields({
  cableType,
  color,
  length,
  lengthUnit,
  onCableType,
  onColor,
  onLength,
  onLengthUnit,
  cableTypeHint,
}: CableFieldsProps) {
  return (
    <>
      <SelectField
        label={t('cable_fields.cable_type')}
        value={cableType}
        onChange={onCableType}
        options={[
          { value: NONE, label: 'Not recorded' },
          ...CABLE_TYPES.map((entry) => ({ value: entry, label: CABLE_TYPE_LABELS[entry] })),
        ]}
        {...(cableTypeHint === undefined ? {} : { hint: cableTypeHint })}
      />
      <SelectField
        label={t('node_tags.color')}
        value={color}
        onChange={onColor}
        options={[
          { value: NONE, label: 'Not recorded' },
          ...DROP_COLORS.map((entry) => ({ value: entry, label: DROP_COLOR_LABELS[entry] })),
        ]}
      />
      <NumberField
        label={t('cable_fields.length')}
        value={length}
        onChange={onLength}
        hint={t('cable_fields.the_run_s_length')}
      />
      <SelectField
        label={t('cable_fields.length_unit')}
        value={lengthUnit}
        onChange={(value) => {
          onLengthUnit(value as LengthUnit);
        }}
        options={LENGTH_UNITS.map((entry) => ({ value: entry, label: entry }))}
      />
    </>
  );
}
