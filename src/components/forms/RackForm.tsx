// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import * as z from 'zod/mini';
import {
  RACK_DEPTH_CHOICES,
  RACK_KIND_LABELS,
  RACK_KINDS,
  RACK_MOUNT_TYPES,
  RACK_NUMBERING_LABELS,
  RACK_NUMBERINGS,
  RACK_UNIT_CHOICES,
} from '../../../shared/constants.ts';
import {
  type RackInput,
  rackInputSchema,
  type RackKind,
  type RackNumbering,
  rackNumberingSchema,
} from '../../../shared/schemas/rack.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { NameAndIdentifierFields, type WithShortId } from '../form/IdentifierField.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

interface RackFormProps {
  /** The rack being edited; none when adding one. */
  readonly initial?: WithShortId<RackInput> | undefined;
  readonly mutation: FormMutation<RackInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function RackForm({ initial, mutation, submitLabel, onSaved, onCancel }: RackFormProps) {
  const [identifier, setIdentifier] = useState(initial?.identifier ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [depth, setDepth] = useState(initial?.depth ?? '');
  const [mountType, setMountType] = useState(initial?.mountType ?? '');
  const [kind, setKind] = useState<string>(initial?.kind ?? '');
  const [role, setRole] = useState(initial?.role ?? '');
  const [units, setUnits] = useState(
    initial?.units === null || initial?.units === undefined ? '' : String(initial.units),
  );
  const [numbering, setNumbering] = useState<RackNumbering>(initial?.numbering ?? 'bottom');
  const frame = useEntityForm(
    rackInputSchema,
    mutation,
    {
      name,
      identifier,
      depth,
      mountType,
      kind: kind as RackKind,
      role,
      units: units === '' ? null : Number(units),
      numbering,
    },
    onSaved,
  );
  const { errors } = frame;
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <NameAndIdentifierFields
        type="rack"
        nameLabel={t('rack_form.rack_name')}
        name={name}
        onNameChange={setName}
        nameError={errors['name']}
        identifier={identifier}
        onIdentifierChange={setIdentifier}
        identifierError={frame.errors['identifier']}
      />
      <div className={fields['pairs']}>
        <SelectField
          label={t('organization_platform_sections.type')}
          value={kind}
          onChange={setKind}
          options={[
            { value: '', label: 'Not set' },
            ...RACK_KINDS.map((choice) => ({ value: choice, label: RACK_KIND_LABELS[choice] })),
          ]}
          error={errors['kind']}
          hint={t('rack_form.the_rack_s_form_factor')}
        />
        <TextField
          label={t('sign_off.role')}
          value={role}
          onChange={setRole}
          error={errors['role']}
          hint={t('rack_form.what_it_is_for_on')}
        />
        <SelectField
          label={t('rack_form.height')}
          value={units}
          onChange={setUnits}
          options={[
            { value: '', label: 'Not set' },
            ...RACK_UNIT_CHOICES.map((choice) => ({
              value: String(choice),
              label: `${String(choice)}U`,
            })),
          ]}
          error={errors['units']}
          hint={t('rack_form.rack_units_for_the_elevation')}
        />
        <SelectField
          label={t('rack_form.u_numbering')}
          value={numbering}
          onChange={(value) => {
            // The options are the vocabulary, so the parse only states it.
            setNumbering(z.parse(rackNumberingSchema, value));
          }}
          options={RACK_NUMBERINGS.map((choice) => ({
            value: choice,
            label: RACK_NUMBERING_LABELS[choice],
          }))}
          error={errors['numbering']}
          hint={t('rack_form.how_the_rails_are_labeled')}
        />
        <SelectField
          label={t('rack_form.depth')}
          value={depth}
          onChange={setDepth}
          options={[
            { value: '', label: 'Not set' },
            ...RACK_DEPTH_CHOICES.map((choice) => ({ value: choice, label: choice })),
          ]}
          error={errors['depth']}
          hint={t('rack_form.physical_depth_of_the_rack')}
        />
        <SelectField
          label={t('rack_form.mount_type')}
          value={mountType}
          onChange={setMountType}
          options={[
            { value: '', label: 'Not set' },
            ...RACK_MOUNT_TYPES.map((choice) => ({ value: choice, label: choice })),
          ]}
          error={errors['mountType']}
        />
      </div>
    </FormFrame>
  );
}
