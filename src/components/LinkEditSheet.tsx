// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ClientIndex, connectionPhrases, viewConnection } from '../../shared/connections.ts';
import { useUpdateConnection } from '../api/hooks.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { LinkDetailsForm } from './forms/LinkDetailsForm.tsx';
import { Sheet } from './Sheet.tsx';
import type { Connection } from '../../shared/schemas/connection.ts';

// The sheet a link is edited in, the same from the device page's
// Links list and the ports screen's port menu: the link named as its own
// line reads, set off from the form under it as a sheet's lead, then the
// details form.

interface LinkEditSheetProps {
  readonly connection: Connection;
  readonly index: ClientIndex;
  /** The device the sheet was opened from, so the line reads from its side. */
  readonly fromItemId: string;
  readonly onClose: () => void;
}

export function LinkEditSheet({ connection, index, fromItemId, onClose }: LinkEditSheetProps) {
  const update = useUpdateConnection(connection.id);
  const view = viewConnection(index, connection, fromItemId);
  return (
    <Sheet title={t('link_edit_sheet.edit_link')} onClose={onClose} initialFocus="first-field">
      {/* Phrase by phrase, so a line breaks between two and no line ends on a dot. */}
      <p className={`${surfaces['lead'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
        {connectionPhrases(view).map((phrase, at) => (
          <span key={`${String(at)}:${phrase}`}>{phrase}</span>
        ))}
      </p>
      <LinkDetailsForm
        connection={connection}
        index={index}
        mutation={update}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}
