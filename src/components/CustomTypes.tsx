// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { CUSTOM_FIELD_KINDS, CUSTOM_TYPE_MAX_FIELDS } from '../../shared/constants.ts';
import {
  customTypeInputSchema,
  customFieldSchema,
  type CustomTypeInput,
  type CustomType,
} from '../../shared/schemas/custom-type.ts';
import { useCreateCustomType, useCustomTypes, useUpdateCustomType } from '../api/custom-types.ts';
import { useManages } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { CheckboxField, SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useEntityForm, type FormMutation } from './form/use-submit.ts';
import { firstErrorUnder } from './form/validation.ts';
import editor from './forms/editor.module.css';
import { Help } from './Help.tsx';
import { Icon } from './Icon.tsx';
import { LockedAction, PlanNote, usePlanFeature } from './PlanFeature.tsx';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';

function TypeForm({
  onSaved,
  initial,
}: {
  readonly onSaved: () => void;
  readonly initial?: CustomType;
}) {
  const create = useCreateCustomType();
  const update = useUpdateCustomType();
  const mutation: FormMutation<CustomTypeInput> = {
    isPending: create.isPending || update.isPending,
    mutate: (input, options) => {
      if (initial === undefined) create.mutate(input, options);
      else
        update.mutate(
          { id: initial.id, patch: { name: input.name, fields: input.fields } },
          options,
        );
    },
  };
  const [values, setValues] = useState<CustomTypeInput>({
    name: initial?.name ?? '',
    target: initial?.target ?? 'record',
    fields: initial?.fields ?? [],
  });
  const [fieldIds, setFieldIds] = useState<string[]>(() =>
    (initial?.fields ?? []).map(() => crypto.randomUUID()),
  );
  const frame = useEntityForm(customTypeInputSchema, mutation, values, onSaved);
  return (
    <FormFrame
      {...frame}
      submitLabel={initial === undefined ? 'Add custom asset type' : 'Save custom asset type'}
      onCancel={onSaved}
    >
      <TextField
        label={t('custom_types.layout_name')}
        error={frame.errors['name']}
        value={values.name}
        onChange={(name) => {
          setValues((previous) => ({ ...previous, name }));
        }}
        required
      />
      {initial === undefined ? (
        <SelectField
          label={t('custom_types.used_for')}
          value={values.target}
          onChange={(target) => {
            setValues((previous) => ({
              ...previous,
              target: target === 'item' ? 'item' : 'record',
            }));
          }}
          options={[
            { value: 'record', label: 'Property records' },
            { value: 'item', label: 'Devices' },
          ]}
        />
      ) : (
        <p>
          {t('custom_types.used_for')} {initial.target === 'item' ? 'devices' : 'property records'}.{' '}
          {initial.used === true
            ? 'This layout has been assigned. Keep existing keys and kinds; new fields must be optional.'
            : 'This layout has not been assigned yet; its fields can be changed.'}
        </p>
      )}
      {firstErrorUnder(frame.errors, 'fields') === undefined ? null : (
        <p role="alert">{firstErrorUnder(frame.errors, 'fields')}</p>
      )}
      {values.fields.map((field, index) => {
        const change = (patch: Partial<typeof field>) => {
          setValues((previous) => ({
            ...previous,
            fields: previous.fields.map((entry, at) =>
              at === index ? { ...entry, ...patch } : entry,
            ),
          }));
        };
        return (
          <fieldset
            key={fieldIds[index]}
            className={`${editor['group'] ?? ''} ${editor['card'] ?? ''}`}
          >
            <legend className={editor['legend']}>
              {t('custom_types.field')} {index + 1}
            </legend>
            <TextField
              label={`Field ${String(index + 1)} key`}
              value={field.key}
              onChange={(key) => {
                change({ key });
              }}
              hint={t('custom_types.stable_key_letters_digits_underscores')}
              required
            />
            <TextField
              label={`Field ${String(index + 1)} label`}
              value={field.label}
              onChange={(label) => {
                change({ label });
              }}
              required
            />
            <SelectField
              label={`Field ${String(index + 1)} kind`}
              value={field.kind}
              options={CUSTOM_FIELD_KINDS.map((kind) => ({ value: kind, label: kind }))}
              onChange={(kind) => {
                change({ kind: customFieldSchema.shape.kind.parse(kind), options: [] });
              }}
            />
            <CheckboxField
              label={`Field ${String(index + 1)} required`}
              checked={field.required}
              onChange={(required) => {
                change({ required });
              }}
            />
            {field.kind === 'choice' ? (
              <TextField
                label={`Field ${String(index + 1)} options`}
                multiline
                value={field.options.join('\n')}
                onChange={(text) => {
                  change({ options: text.split('\n') });
                }}
                hint={t('custom_types.one_option_per_line')}
              />
            ) : null}
            <button
              className={buttons['secondary']}
              type="button"
              onClick={() => {
                setFieldIds((previous) => previous.filter((_id, at) => at !== index));
                setValues((previous) => ({
                  ...previous,
                  fields: previous.fields.filter((_entry, at) => at !== index),
                }));
              }}
            >
              {t('custom_types.remove_field')} {index + 1}
            </button>
          </fieldset>
        );
      })}
      <button
        className={buttons['secondary']}
        type="button"
        disabled={values.fields.length >= CUSTOM_TYPE_MAX_FIELDS}
        onClick={() => {
          setFieldIds((previous) => [...previous, crypto.randomUUID()]);
          setValues((previous) => ({
            ...previous,
            fields: [
              ...previous.fields,
              { key: '', label: '', kind: 'text', required: false, options: [] },
            ],
          }));
        }}
      >
        {t('custom_types.add_field')}
      </button>
    </FormFrame>
  );
}

/** The add action of the custom asset types. */
const ADD_TYPE = 'Add custom asset type';

export function CustomTypes() {
  const query = useCustomTypes();
  const [editing, setEditing] = useState<CustomType | null>(null);
  const update = useUpdateCustomType();
  const manages = useManages();
  // A tier without custom types still lists the ones made, and the values
  // recorded with them; adding, editing, and archiving are drawn locked with
  // the plan that has them.
  const plan = usePlanFeature('custom_types');
  const changes = manages && plan.included;
  return (
    <Section
      title={t('custom_types.custom_asset_types')}
      addLabel={changes ? ADD_TYPE : undefined}
      addForm={changes ? (close) => <TypeForm onSaved={close} /> : undefined}
      actions={manages && !plan.included ? <LockedAction label={ADD_TYPE} /> : undefined}
      help={
        // What a custom type is, behind the icon rather than in front of the
        // list; beside the title it explains.
        <Help label={t('custom_types.custom_asset_types_2')}>
          <p>{t('custom_types.build_typed_fields_for_devices')}</p>
        </Help>
      }
    >
      {manages ? <PlanNote feature="custom_types" /> : null}
      <QueryState
        query={query}
        what="custom asset types"
        render={({ types }) =>
          types.length === 0 ? (
            // The one empty state: the dashed box with its icon.
            <div className={surfaces['empty']}>
              <Icon name="layers" size="1.5rem" />
              <p>
                {changes || !manages
                  ? 'No custom asset types. Add one to define the fields your sites need.'
                  : 'No custom asset types.'}
              </p>
            </div>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('custom_types.custom_asset_types')}>
              {types.map((type) => (
                <li key={type.id} className={surfaces['row']}>
                  <div className={surfaces['row-lines']}>
                    <p className={surfaces['row-name']}>
                      {type.name}
                      {type.archived ? (
                        <span className={surfaces['tag']}>{t('custom_types.archived')}</span>
                      ) : null}
                    </p>
                    <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
                      <span>{type.target === 'item' ? 'Devices' : 'Property records'}</span>
                      <span>
                        {type.fields.length} {type.fields.length === 1 ? 'field' : 'fields'}
                      </span>
                    </p>
                  </div>
                  {manages && !plan.included ? (
                    <div className={surfaces['row-actions']}>
                      <LockedAction
                        label={t('circuits.edit')}
                        name={`Edit ${type.name}`}
                        look="row"
                      />
                      <LockedAction
                        label={type.archived ? 'Restore' : 'Archive'}
                        name={`${type.archived ? 'Restore' : 'Archive'} ${type.name}`}
                        look="row"
                      />
                    </div>
                  ) : null}
                  {changes ? (
                    <div className={surfaces['row-actions']}>
                      <RowAction
                        kind="edit"
                        label={`Edit ${type.name}`}
                        onClick={() => {
                          setEditing(type);
                        }}
                      />
                      <button
                        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                        type="button"
                        aria-label={`${type.archived ? 'Restore' : 'Archive'} ${type.name}`}
                        disabled={update.isPending}
                        onClick={() => {
                          update.mutate({ id: type.id, patch: { archived: !type.archived } });
                        }}
                      >
                        {type.archived ? 'Restore' : 'Archive'}
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        }
      />
      {editing === null ? null : (
        <Sheet
          title={`Edit ${editing.name}`}
          onClose={() => {
            setEditing(null);
          }}
        >
          <TypeForm
            initial={editing}
            onSaved={() => {
              setEditing(null);
            }}
          />
        </Sheet>
      )}
      {update.isError ? <p role="alert">{update.error.message}</p> : null}
    </Section>
  );
}
