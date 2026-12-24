// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../../i18n/index.ts';
import { SelectField } from '../form/fields.tsx';
import {
  CABLE_TYPE_OPTIONS,
  DROP_COLOR_OPTIONS,
  DROP_STATUS_OPTIONS,
  TERMINATION_OPTIONS,
} from './drop-options.ts';

// What kind of run it is, asked the same way whether one run or a batch is
// being added: the cable, how it is terminated, whether it is active or a
// spare, and the color the map draws it in.

export interface RunKind {
  readonly cableType: string;
  readonly terminationType: string;
  readonly status: string;
  readonly color: string;
}

interface RunKindFieldsProps {
  readonly value: RunKind;
  readonly onChange: (patch: Partial<RunKind>) => void;
  readonly errors: Readonly<Record<string, string | undefined>>;
  /** The status field's hint, where a form has something to say about spares. */
  readonly statusHint?: string | undefined;
}

export function RunKindFields({ value, onChange, errors, statusHint }: RunKindFieldsProps) {
  return (
    <>
      <SelectField
        label={t('cable_fields.cable_type')}
        value={value.cableType}
        onChange={(cableType) => {
          onChange({ cableType });
        }}
        options={CABLE_TYPE_OPTIONS}
        error={errors['cableType']}
      />
      <SelectField
        label={t('connect_form.termination')}
        value={value.terminationType}
        onChange={(terminationType) => {
          onChange({ terminationType });
        }}
        options={TERMINATION_OPTIONS}
        error={errors['terminationType']}
      />
      <SelectField
        label={t('connect_form.status')}
        value={value.status}
        onChange={(status) => {
          onChange({ status });
        }}
        options={DROP_STATUS_OPTIONS}
        error={errors['status']}
        hint={statusHint}
      />
      <SelectField
        label={t('run_kind_fields.color_on_the_map')}
        value={value.color}
        onChange={(color) => {
          onChange({ color });
        }}
        options={DROP_COLOR_OPTIONS}
        error={errors['color']}
      />
    </>
  );
}
