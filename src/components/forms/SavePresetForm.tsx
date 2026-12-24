// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { ITEM_TYPE_DEFINITIONS } from '../../../shared/item-types.ts';
import { describePreset, presetFromItemSchema } from '../../../shared/schemas/item-preset.ts';
import { t } from '../../i18n/index.ts';
import { TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import type { Item } from '../../../shared/schemas/item.ts';

// "Save as preset" on a device: name the model and the Worker reads the
// rest off the device. Only what a model has is taken, so the sheet says
// so before it is saved — the serial, addresses, and credentials of this
// one device stay with it.

interface SavePresetFormProps {
  readonly item: Item;
  readonly mutation: FormMutation<{ name: string }>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

export function SavePresetForm({ item, mutation, onSaved, onCancel }: SavePresetFormProps) {
  const suggestion = [item.make, item.model].filter((part) => part !== '').join(' ');
  const [name, setName] = useState(suggestion);
  const { errors, pending, submit } = useSubmit(presetFromItemSchema, mutation);
  const dirty = useDirty(name);

  return (
    <FormFrame
      submitLabel={t('save_preset_form.save_preset')}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        submit({ name }, onSaved);
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      <p>
        {t('save_preset_form.saves')} {describePreset(item, ITEM_TYPE_DEFINITIONS[item.type].label)}{' '}
        {t('save_preset_form.and_this_device_s_typed')}
      </p>
      <TextField
        label={t('preset_form.preset_name')}
        value={name}
        onChange={setName}
        error={errors['name']}
        hint={t('save_preset_form.what_it_is_called_in')}
      />
    </FormFrame>
  );
}
