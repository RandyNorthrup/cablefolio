// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import fields from '../form/fields.module.css';

// A list editor's error, under its rows (the extra fields, the other MACs):
// one line, announced as it appears, nothing at all when there is none.

export function EditorError({ error }: { readonly error: string | undefined }) {
  return error === undefined ? null : (
    <p className={fields['error']} role="alert">
      {error}
    </p>
  );
}
