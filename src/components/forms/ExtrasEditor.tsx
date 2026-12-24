// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import editor from './editor.module.css';
import { EditorError } from './EditorError.tsx';
import { EditorHeader } from './EditorHeader.tsx';
import styles from './ExtrasEditor.module.css';
import { RemoveRowButton } from './RemoveRowButton.tsx';
import type { Extra } from '../../../shared/item-types.ts';

interface ExtrasEditorProps {
  readonly extras: readonly Extra[];
  readonly onChange: (extras: readonly Extra[]) => void;
  readonly error?: string | undefined;
}

/** Free-form key/value pairs for anything the typed fields do not cover. */
export function ExtrasEditor({ extras, onChange, error }: ExtrasEditorProps) {
  const update = (index: number, patch: Partial<Extra>) => {
    onChange(extras.map((extra, at) => (at === index ? { ...extra, ...patch } : extra)));
  };
  return (
    <div className={editor['wrapper']}>
      <EditorHeader
        label={t('extras_editor.extra_fields')}
        addLabel={t('custom_types.add_field')}
        onAdd={() => {
          onChange([...extras, { key: '', value: '' }]);
        }}
      />
      {extras.map((extra, index) => {
        const rowId = `extra-${String(index)}`;
        return (
          <div key={rowId} className={styles['row']}>
            <input
              className={fields['input']}
              aria-label={`Extra field ${String(index + 1)} name`}
              placeholder={t('port_groups.name')}
              value={extra.key}
              onChange={(event) => {
                update(index, { key: event.target.value });
              }}
            />
            <input
              className={fields['input']}
              aria-label={`Extra field ${String(index + 1)} value`}
              placeholder={t('extras_editor.value')}
              value={extra.value}
              onChange={(event) => {
                update(index, { value: event.target.value });
              }}
            />
            <RemoveRowButton
              label={`Remove extra field ${String(index + 1)}`}
              onRemove={() => {
                onChange(extras.filter((_, at) => at !== index));
              }}
            />
          </div>
        );
      })}
      <EditorError error={error} />
    </div>
  );
}
