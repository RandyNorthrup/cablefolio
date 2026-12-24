// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import { midSentence } from '../../shared/mid-sentence.ts';
import fields from '../components/form/fields.module.css';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import styles from './ScanSheet.module.css';

interface TypeItProps {
  /** What the value is, e.g. "Serial number": the field's label. */
  readonly label: string;
  readonly onUse: (value: string) => void;
}

/**
 * Where the camera cannot read (no decoder, the camera refused or missing),
 * the value typed instead, and the same Use as a scan's. The sheet used to
 * say "type the value" and offer nowhere to type it: from the header there is
 * no field behind the sheet at all, so it was a dead end.
 */
export function TypeIt({ label, onUse }: TypeItProps) {
  const id = useId();
  const [value, setValue] = useState('');
  const typed = value.trim();
  return (
    <form
      className={styles['typed']}
      aria-label={`Type the ${midSentence(label)}`}
      onSubmit={(event) => {
        event.preventDefault();
        // The sheet is drawn in a portal, but React passes a submit up its
        // own tree: without this it would also submit the form that opened it.
        event.stopPropagation();
        if (typed !== '') {
          onUse(typed);
        }
      }}
    >
      <label className={fields['label']} htmlFor={id}>
        {label}
      </label>
      <div className={styles['typed-row']}>
        <input
          id={id}
          className={fields['input']}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
          }}
        />
        <button className={buttons['primary']} type="submit" disabled={typed === ''}>
          {t('drop_form.use')}
        </button>
      </div>
    </form>
  );
}
