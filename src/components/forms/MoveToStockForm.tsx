// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  NO_STOCK_PLACE,
  type StockMove,
  describeStockPlace,
  stockMoveSchema,
  type StockPlace,
} from '../../../shared/schemas/stock-place.ts';
import { t } from '../../i18n/index.ts';
import { FormActions, SelectField } from '../form/fields.tsx';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';

// "Move to stock" on a device page: which of the account's stock places the
// device is physically sitting in, or none. It is the same shape as
// MoveItemForm — a picker and a submit — but it names a place rather than a
// container: a device in the van still belongs to the property it is destined
// for, so this never changes where the device is filed.

interface MoveToStockFormProps {
  readonly places: readonly StockPlace[];
  /** The place it is in now, so the picker opens on it. */
  readonly current: string | null;
  readonly mutation: FormMutation<StockMove>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

/** The option that takes a device out of stock; not a real place id. */
const NONE = '';

export function MoveToStockForm({
  places,
  current,
  mutation,
  onSaved,
  onCancel,
}: MoveToStockFormProps) {
  const [choice, setChoice] = useState(current ?? NONE);
  const { errors, pending, submit } = useSubmit(stockMoveSchema, mutation);

  if (places.length === 0) {
    return <p>{t('move_to_stock_form.no_stock_places_yet_a')}</p>;
  }
  return (
    <form
      aria-label={t('move_to_stock_form.move_to_stock')}
      onSubmit={(event) => {
        event.preventDefault();
        submit({ stockPlaceId: choice === NONE ? null : choice }, onSaved);
      }}
    >
      <SelectField
        label={t('move_to_stock_form.in_stock_at')}
        value={choice}
        onChange={setChoice}
        options={[
          { value: NONE, label: `Nowhere — not in stock` },
          ...places.map((place) => ({
            value: place.id,
            label: `${place.name} · ${describeStockPlace(place)}`,
          })),
        ]}
        hint={`Choose ${NO_STOCK_PLACE} once it is installed; setting a room or a rack clears it anyway`}
        error={errors['stockPlaceId']}
      />
      <FormActions
        submitLabel={t('move_to_stock_form.save_stock')}
        pending={pending}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}
