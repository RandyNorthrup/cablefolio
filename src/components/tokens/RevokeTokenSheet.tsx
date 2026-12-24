// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import confirm from '../../styles/confirm.module.css';
import { RemoveSheet, type RemoveMutation } from '../RemoveSheet.tsx';
import type { ApiToken } from '../../../shared/schemas/api-token.ts';
import type { ReactNode } from 'react';

// The confirm before a token is revoked, on the API page (one's own) and
// in a manager's sheet (someone else's): the same buttons and failure
// handling, with the caller's sentence about whose token it is.

interface RevokeTokenSheetProps {
  readonly token: ApiToken;
  readonly mutation: RemoveMutation;
  readonly onClose: () => void;
  /** Whose token it is and what revoking does, for the sheet's body. */
  readonly children: ReactNode;
}

export function RevokeTokenSheet({ token, mutation, onClose, children }: RevokeTokenSheetProps) {
  return (
    <RemoveSheet
      title={`Revoke ${token.name}?`}
      verb="Revoke"
      pendingLabel="Revoking…"
      id={token.id}
      mutation={mutation}
      onClose={onClose}
    >
      <p className={confirm['text']}>{children}</p>
    </RemoveSheet>
  );
}
