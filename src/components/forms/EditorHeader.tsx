// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import buttons from '../../styles/buttons.module.css';
import fields from '../form/fields.module.css';
import editor from './editor.module.css';

// The top of a list editor (radios, WAN links, extra fields): the list's
// label on the left and the button that adds a row on the right, the same
// on every editor so a form reads as one.

interface EditorHeaderProps {
  readonly label: string;
  readonly addLabel: string;
  /** True once the list is full; the button then does nothing. */
  readonly disabled?: boolean;
  readonly onAdd: () => void;
}

export function EditorHeader({ label, addLabel, disabled = false, onAdd }: EditorHeaderProps) {
  return (
    <div className={editor['header']}>
      <span className={fields['label']}>{label}</span>
      <button className={buttons['secondary']} type="button" disabled={disabled} onClick={onAdd}>
        {addLabel}
      </button>
    </div>
  );
}
