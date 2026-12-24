// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  PROPERTY_ACCESS_LABELS,
  PROPERTY_KIND_LABELS,
  PROPERTY_KINDS,
  type PropertyInput,
  propertyInputSchema,
  type PropertyKind,
} from '../../../shared/schemas/property.ts';
import { t } from '../../i18n/index.ts';
import { AddressAutocomplete } from '../form/AddressAutocomplete.tsx';
import fields from '../form/fields.module.css';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { IdentifierField, type WithShortId } from '../form/IdentifierField.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';
import editor from './editor.module.css';
import type { AddressSuggestion } from '../../../shared/schemas/address.ts';

interface PropertyFormProps {
  /** The property being edited; none when adding one. */
  readonly initial?: WithShortId<PropertyInput> | undefined;
  readonly mutation: FormMutation<PropertyInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const EMPTY: PropertyInput = {
  name: '',
  kind: 'business',
  addressLine1: '',
  addressLine2: '',
  city: '',
  region: '',
  postalCode: '',
  parking: '',
  entry: '',
  hours: '',
};

export function PropertyForm({
  initial,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: PropertyFormProps) {
  const [values, setValues] = useState<PropertyInput>(initial ?? EMPTY);
  const frame = useEntityForm(propertyInputSchema, mutation, values, onSaved);
  const { errors } = frame;
  const set = (key: keyof PropertyInput) => (value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  const fillFromSuggestion = (suggestion: AddressSuggestion) => {
    setValues((previous) => ({
      ...previous,
      addressLine1: suggestion.addressLine1,
      city: suggestion.city,
      region: suggestion.region,
      postalCode: suggestion.postalCode,
    }));
  };
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={t('property_form.property_name')}
        value={values.name}
        onChange={set('name')}
        error={errors['name']}
        required
      />
      <IdentifierField
        type="property"
        value={values.identifier ?? ''}
        onChange={set('identifier')}
        error={errors['identifier']}
      />
      <SelectField
        label={t('organization_platform_sections.type')}
        value={values.kind}
        onChange={(kind) => {
          setValues((previous) => ({ ...previous, kind: kind as PropertyKind }));
        }}
        options={PROPERTY_KINDS.map((kind) => ({ value: kind, label: PROPERTY_KIND_LABELS[kind] }))}
        error={errors['kind']}
        hint={t('property_form.a_home_is_drawn_as')}
      />
      <AddressAutocomplete
        label={t('property_form.address_line_1')}
        value={values.addressLine1}
        onChange={set('addressLine1')}
        onSelect={fillFromSuggestion}
        error={errors['addressLine1']}
      />
      <div className={fields['pairs']}>
        <TextField
          label={t('property_form.address_line_2')}
          value={values.addressLine2}
          onChange={set('addressLine2')}
          error={errors['addressLine2']}
          autoComplete="address-line2"
        />
        <TextField
          label={t('property_form.city')}
          value={values.city}
          onChange={set('city')}
          error={errors['city']}
          autoComplete="address-level2"
        />
        <TextField
          label={t('property_form.state_region')}
          value={values.region}
          onChange={set('region')}
          error={errors['region']}
          autoComplete="address-level1"
        />
        <TextField
          label={t('property_form.postal_code')}
          value={values.postalCode}
          onChange={set('postalCode')}
          error={errors['postalCode']}
          autoComplete="postal-code"
        />
      </div>
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('property_form.access')}</legend>
        <TextField
          label={PROPERTY_ACCESS_LABELS.parking}
          value={values.parking}
          onChange={set('parking')}
          error={errors['parking']}
          hint={t('property_form.where_to_leave_the_van')}
        />
        <TextField
          label={PROPERTY_ACCESS_LABELS.entry}
          value={values.entry}
          onChange={set('entry')}
          error={errors['entry']}
          multiline
          hint={t('property_form.which_door_who_lets_you')}
        />
        <TextField
          label={PROPERTY_ACCESS_LABELS.hours}
          value={values.hours}
          onChange={set('hours')}
          error={errors['hours']}
          hint={t('property_form.when_the_site_can_be')}
        />
      </fieldset>
    </FormFrame>
  );
}
