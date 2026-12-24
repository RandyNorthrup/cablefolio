// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import buttons from '../../styles/buttons.module.css';

// The × at the end of a list editor's row (extra fields, other MACs): it
// removes that row. The glyph alone shows nothing about which row, so the
// name says it ("Remove other MAC 2").

interface RemoveRowButtonProps {
  readonly label: string;
  readonly onRemove: () => void;
}

export function RemoveRowButton({ label, onRemove }: RemoveRowButtonProps) {
  return (
    <button
      className={`${buttons['secondary'] ?? ''} ${buttons['icon'] ?? ''}`}
      type="button"
      aria-label={label}
      onClick={onRemove}
    >
      ×
    </button>
  );
}
