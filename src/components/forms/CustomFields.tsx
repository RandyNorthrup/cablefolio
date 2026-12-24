// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  customValuesSchema,
  customValueText,
  type CustomValues,
} from '../../../shared/schemas/custom-type.ts';
import { useCustomTypes } from '../../api/custom-types.ts';
import { t } from '../../i18n/index.ts';
import { QueryState } from '../../pages/query-state.tsx';
import factStyles from '../../styles/facts.module.css';
import fields from '../form/fields.module.css';
import { SelectField, TextField } from '../form/fields.tsx';
import editor from './editor.module.css';

interface Props {
  readonly target: 'item' | 'record';
  readonly typeId: string | null;
  readonly values: Readonly<CustomValues>;
  readonly onChange: (typeId: string | null, values: CustomValues) => void;
}
/** One definition-backed form for devices and property records, with no stringly typed numbers. */
export function CustomFields({ target, typeId, values, onChange }: Props) {
  const query = useCustomTypes();
  return (
    <QueryState
      query={query}
      what="custom asset types"
      render={({ types }) => {
        const selected = types.find((type) => type.id === typeId);
        const set = (key: string, value: string | number | boolean) => {
          onChange(typeId, { ...values, [key]: value });
        };
        return (
          <fieldset className={editor['group']}>
            <legend className={editor['legend']}>{t('custom_fields.custom_fields')}</legend>
            <SelectField
              label={t('custom_fields.custom_asset_type')}
              value={typeId ?? ''}
              onChange={(id) => {
                onChange(id === '' ? null : id, {});
              }}
              options={[
                { value: '', label: 'No custom fields' },
                ...types
                  .filter(
                    (type) => type.target === target && (!type.archived || type.id === typeId),
                  )
                  .map((type) => ({
                    value: type.id,
                    label: `${type.name}${type.archived ? ' (archived)' : ''}`,
                  })),
              ]}
              hint={t('custom_fields.choose_a_field_layout_changing')}
            />
            {typeId !== null && selected === undefined ? (
              <p role="alert">{t('custom_fields.this_field_layout_is_unavailable')}</p>
            ) : null}
            {/* The layout's own fields pair up where the form has room. */}
            <div className={fields['pairs']}>
              {selected?.fields.map((field) => {
                const value = values[field.key];
                const label = `${field.label}${field.required ? ' (required)' : ''}`;
                if (field.kind === 'boolean' || field.kind === 'choice')
                  return (
                    <SelectField
                      key={field.key}
                      label={label}
                      value={value === undefined ? '' : String(value)}
                      onChange={(text) => {
                        set(
                          field.key,
                          field.kind === 'boolean' && text !== '' ? text === 'true' : text,
                        );
                      }}
                      options={[
                        { value: '', label: 'Not set' },
                        ...(field.kind === 'boolean'
                          ? [
                              { value: 'true', label: 'Yes' },
                              { value: 'false', label: 'No' },
                            ]
                          : field.options.map((option) => ({ value: option, label: option }))),
                      ]}
                    />
                  );
                return (
                  <TextField
                    key={field.key}
                    label={label}
                    required={field.required}
                    value={value === undefined ? '' : String(value)}
                    type={field.kind === 'date' ? 'date' : 'text'}
                    inputMode={
                      field.kind === 'number' ? 'decimal' : field.kind === 'url' ? 'url' : 'text'
                    }
                    onChange={(text) => {
                      set(
                        field.key,
                        field.kind === 'number' &&
                          text.trim() !== '' &&
                          Number.isFinite(Number(text))
                          ? Number(text)
                          : text,
                      );
                    }}
                  />
                );
              })}
            </div>
          </fieldset>
        );
      }}
    />
  );
}

/** Read the same labels that defined these values; malformed data is an explicit error. */
export function CustomValuesView({
  typeId,
  values,
}: {
  readonly typeId: string;
  readonly values: unknown;
}) {
  const query = useCustomTypes();
  const parsed = customValuesSchema.parse(values);
  return (
    <QueryState
      query={query}
      what="custom fields"
      render={({ types }) => {
        const definition = types.find((type) => type.id === typeId);
        return definition === undefined ? (
          <p role="alert">{t('custom_fields.custom_asset_type_unavailable')}</p>
        ) : (
          <section aria-label={definition.name}>
            <h3>{definition.name}</h3>
            <dl className={factStyles['grid']}>
              {definition.fields.map((field) => {
                const value = parsed[field.key];
                return value === undefined || value === '' ? null : (
                  <div key={field.key} className={factStyles['fact']}>
                    <dt>{field.label}</dt>
                    <dd>{customValueText(value)}</dd>
                  </div>
                );
              })}
            </dl>
          </section>
        );
      }}
    />
  );
}
