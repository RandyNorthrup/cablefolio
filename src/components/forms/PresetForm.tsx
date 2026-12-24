// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { ITEM_TYPE_DEFINITIONS, ITEM_TYPES, itemTypeSchema } from '../../../shared/item-types.ts';
import {
  itemPresetFormSchema,
  type ItemPresetInput,
  type ItemPreset,
} from '../../../shared/schemas/item-preset.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import { DetailsFields } from './DetailsFields.tsx';
import editor from './editor.module.css';
import {
  type DetailValue,
  initialItemState,
  type ItemFormState,
  type ModelDatesText,
  retype,
  toPresetInput,
} from './item-form-state.ts';
import { UnitsField } from './UnitsField.tsx';

// The form behind a preset, adding one and editing one alike. A preset is an
// item without the device, so it holds the item form's own state and renders
// the same details fieldset; only the fields a model has are shown, and the
// name is the preset's own rather than a device's. The model's vendor dates are
// the preset's alone: every device of this make and model shows them, and they
// are never a device's own.

interface PresetFormProps {
  readonly preset?: ItemPreset | undefined;
  readonly mutation: FormMutation<ItemPresetInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const TYPE_OPTIONS = ITEM_TYPES.map((type) => ({
  value: type,
  label: ITEM_TYPE_DEFINITIONS[type].label,
}));

export function PresetForm({ preset, mutation, submitLabel, onSaved, onCancel }: PresetFormProps) {
  const [name, setName] = useState(preset?.name ?? '');
  const [state, setState] = useState<ItemFormState>(() =>
    initialItemState(preset?.type ?? 'switch', preset),
  );
  const [dates, setDates] = useState<ModelDatesText>({
    saleEnds: preset?.saleEnds ?? '',
    supportEnds: preset?.supportEnds ?? '',
  });
  const { errors, pending, submit } = useSubmit(itemPresetFormSchema, mutation);
  const dirty = useDirty({ name, state, dates });

  const setDetail = (key: string, value: DetailValue) => {
    setState((previous) => ({ ...previous, details: { ...previous.details, [key]: value } }));
  };

  return (
    <FormFrame
      submitLabel={submitLabel}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        submit(toPresetInput(name, state, dates), onSaved);
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      {preset === undefined ? null : <p>{t('preset_form.saving_changes_this_preset_for')}</p>}
      <TextField
        label={t('preset_form.preset_name')}
        value={name}
        onChange={setName}
        error={errors['name']}
        hint={t('preset_form.what_it_is_called_in')}
      />
      <SelectField
        label={t('organization_platform_sections.type')}
        value={state.type}
        onChange={(value) => {
          const parsed: unknown = value;
          const next = itemTypeSchema.parse(parsed);
          setState((previous) => retype(previous, next));
        }}
        options={TYPE_OPTIONS}
        error={errors['type']}
      />
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('item_form.model')}</legend>
        <div className={fields['pairs']}>
          <TextField
            label={t('item_form.make')}
            value={state.make}
            onChange={(value) => {
              setState((previous) => ({ ...previous, make: value }));
            }}
            error={errors['make']}
          />
          <TextField
            label={t('item_form.model')}
            value={state.model}
            onChange={(value) => {
              setState((previous) => ({ ...previous, model: value }));
            }}
            error={errors['model']}
          />
        </div>
        <UnitsField
          value={state.units}
          onChange={(value) => {
            setState((previous) => ({ ...previous, units: value }));
          }}
          error={errors['units']}
          hint={
            preset?.layout == null
              ? 'Rack units a device of this model takes'
              : `Fallback height without a face layout. The current layout copies at ${String(preset.layout.heightU)}U; edit Layout to change that height.`
          }
        />
      </fieldset>
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('preset_form.model_lifecycle')}</legend>
        <div className={fields['pairs']}>
          <TextField
            label={t('preset_form.end_of_sale')}
            type="date"
            value={dates.saleEnds}
            onChange={(value) => {
              setDates((previous) => ({ ...previous, saleEnds: value }));
            }}
            error={errors['saleEnds']}
            hint={t('preset_form.when_the_vendor_stops_selling')}
          />
          <TextField
            label={t('preset_form.end_of_support')}
            type="date"
            value={dates.supportEnds}
            onChange={(value) => {
              setDates((previous) => ({ ...previous, supportEnds: value }));
            }}
            error={errors['supportEnds']}
            hint={t('preset_form.every_device_of_this_make')}
          />
        </div>
      </fieldset>
      <DetailsFields
        type={state.type}
        details={state.details}
        errors={errors}
        onChange={setDetail}
      />
    </FormFrame>
  );
}
