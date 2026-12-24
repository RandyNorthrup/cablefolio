// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { type ItemMove, itemMoveSchema } from '../../../shared/schemas/item.ts';
import { t } from '../../i18n/index.ts';
import { CheckboxField, FormActions, SelectField } from '../form/fields.tsx';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import editor from './editor.module.css';
import type { PropertyNodeOption } from './property-nodes.ts';

interface MoveItemFormProps {
  /** Rooms, racks, shelves, and drawers of the property, minus where the item is. */
  readonly destinations: readonly PropertyNodeOption[];
  /** A switch or patch panel: offer to clear its port labels on the way. */
  readonly hasPorts?: boolean | undefined;
  /** The links the rules would no longer allow after this move, described. */
  readonly preview?: ((destination: ItemMove) => readonly string[]) | undefined;
  readonly mutation: FormMutation<ItemMove>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

const NONE = '';

/** The move body for a chosen destination. */
export function destinationOf(option: PropertyNodeOption): ItemMove {
  switch (option.type) {
    case 'room': {
      return { roomId: option.id };
    }
    case 'item': {
      return { rackId: option.rackId ?? '', parentItemId: option.id };
    }
    case 'rack': {
      return { rackId: option.id };
    }
  }
}

export function MoveItemForm({
  destinations,
  hasPorts = false,
  preview,
  mutation,
  onSaved,
  onCancel,
}: MoveItemFormProps) {
  const [choice, setChoice] = useState(NONE);
  const [resetPorts, setResetPorts] = useState(false);
  const [missing, setMissing] = useState(false);
  const { errors, pending, submit } = useSubmit(itemMoveSchema, mutation);

  if (destinations.length === 0) {
    return <p>{t('move_item_form.there_is_nowhere_else_in')}</p>;
  }
  const selected = destinations.find((option) => `${option.type}:${option.id}` === choice);
  const breaking =
    selected === undefined || preview === undefined ? [] : preview(destinationOf(selected));

  return (
    <form
      aria-label={t('move_item_form.move_item')}
      onSubmit={(event) => {
        event.preventDefault();
        if (selected === undefined) {
          setMissing(true);
          return;
        }
        const target = destinationOf(selected);
        submit(hasPorts ? { ...target, resetPorts } : target, onSaved);
      }}
    >
      <SelectField
        label={t('move_item_form.move_to')}
        value={choice}
        onChange={(value) => {
          setChoice(value);
          setMissing(false);
        }}
        options={[
          { value: NONE, label: 'Choose a destination' },
          ...destinations.map((option) => ({
            value: `${option.type}:${option.id}`,
            label: option.label,
          })),
        ]}
        error={missing ? 'Choose where to move it' : undefined}
      />
      {breaking.length === 0 ? null : (
        <div className={editor['wrapper']} role="status">
          <p className={editor['empty']}>
            {t('move_item_form.this_move_breaks')} {breaking.length}{' '}
            {breaking.length === 1 ? 'link' : 'links'}{' '}
            {t('move_item_form.the_rules_no_longer_allow')}
          </p>
          <ul>
            {breaking.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {hasPorts ? (
        <CheckboxField
          label={t('move_item_form.reset_the_port_labels')}
          checked={resetPorts}
          onChange={setResetPorts}
        />
      ) : null}
      <FormActions
        submitLabel={t('move_node.move')}
        pending={pending}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}
