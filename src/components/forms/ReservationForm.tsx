// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { RACK_MAX_UNITS } from '../../../shared/constants.ts';
import { shownRange, storedRange, type UnitNumbering } from '../../../shared/rack-layout.ts';
import {
  type RackReservationInput,
  rackReservationInputSchema,
} from '../../../shared/schemas/rack-reservation.ts';
import { t } from '../../i18n/index.ts';
import { NumberField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';
import type { RackNumbering } from '../../../shared/schemas/rack.ts';

interface ReservationFormProps {
  readonly initial?: RackReservationInput | undefined;
  /** The rack's height, so the unit fields stop at what the rack holds. */
  readonly maxUnit?: number | undefined;
  /**
   * Which end the rack counts its units from. On a rack numbered from the top
   * the two fields take the numbers as printed there — its top unit and its
   * bottom unit — and the range is stored from the bottom as every reservation
   * is; that needs the rack's height to map.
   */
  readonly numbering?: RackNumbering | undefined;
  readonly mutation: FormMutation<RackReservationInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

/** Reserve or edit a range of rack units, the same form for both. */
export function ReservationForm({
  initial,
  maxUnit,
  numbering = 'bottom',
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: ReservationFormProps) {
  const ceiling = maxUnit === undefined || maxUnit < 1 ? RACK_MAX_UNITS : maxUnit;
  // A rack counted from the top maps what is typed; one counted from the
  // bottom (or one with no height to map over) takes the numbers as stored.
  const topDown: UnitNumbering | null =
    numbering === 'top' && maxUnit !== undefined && maxUnit >= 1
      ? { from: 'top', rows: maxUnit }
      : null;
  const shown = initial === undefined ? null : shownRange(initial, topDown);
  // Bottom-up, the first field is the lowest unit; top-down, it is the top one.
  const [first, setFirst] = useState(
    shown === null ? '' : String(topDown === null ? shown.last : shown.first),
  );
  const [second, setSecond] = useState(
    shown === null ? '' : String(topDown === null ? shown.first : shown.last),
  );
  const [label, setLabel] = useState(initial?.label ?? '');
  const [owner, setOwner] = useState(initial?.owner ?? '');
  const typed = first !== '' && second !== '';
  const range =
    topDown === null || !typed
      ? {
          startUnit: first === '' ? 0 : Number(first),
          endUnit: second === '' ? 0 : Number(second),
        }
      : storedRange(Number(first), Number(second), topDown);
  const frame = useEntityForm(
    rackReservationInputSchema,
    mutation,
    { ...range, label, owner },
    onSaved,
  );
  const { errors } = frame;
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={t('reservation_form.reserved_for')}
        value={label}
        onChange={setLabel}
        error={errors['label']}
        required
        hint={t('reservation_form.what_the_units_are_held')}
      />
      <NumberField
        label={topDown === null ? 'Lowest unit' : 'Top unit'}
        value={first}
        onChange={setFirst}
        error={errors['startUnit'] ?? errors['_form']}
        min={1}
        max={ceiling}
        hint={topDown === null ? undefined : 'As numbered on this rack, from the top'}
      />
      <NumberField
        label={topDown === null ? 'Highest unit' : 'Bottom unit'}
        value={second}
        onChange={setSecond}
        error={errors['endUnit']}
        min={1}
        max={ceiling}
      />
      <TextField
        label={t('reservation_form.held_for_owner')}
        value={owner}
        onChange={setOwner}
        error={errors['owner']}
        hint={t('reservation_form.who_the_units_are_reserved')}
      />
    </FormFrame>
  );
}
