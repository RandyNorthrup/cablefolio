// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ConfirmSheet } from './ConfirmSheet.tsx';
import { errorsFromApi } from './form/validation.ts';
import type { ReactNode } from 'react';

// The confirm before one record is removed through a mutation: a note, a
// checklist step, a token. The sheet runs the mutation with the record's
// id, shows its failure under the buttons, and closes when it succeeds, so
// every list that removes a row asks the same way.

/** What the confirm needs from a delete mutation. */
export interface RemoveMutation {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: Error | null;
  mutate(id: string, options: { onSuccess: () => void }): void;
}

interface RemoveSheetProps {
  readonly title: string;
  /** The verb on the confirm button ("Remove", "Revoke"); "…ing" while it runs. */
  readonly verb: string;
  readonly pendingLabel: string;
  readonly id: string;
  readonly mutation: RemoveMutation;
  readonly onClose: () => void;
  /** What is about to go, shown above the buttons. */
  readonly children: ReactNode;
}

export function RemoveSheet({
  title,
  verb,
  pendingLabel,
  id,
  mutation,
  onClose,
  children,
}: RemoveSheetProps) {
  return (
    <ConfirmSheet
      title={title}
      confirmLabel={mutation.isPending ? pendingLabel : verb}
      disabled={mutation.isPending}
      error={mutation.isError ? errorsFromApi(mutation.error)['_form'] : undefined}
      onConfirm={() => {
        mutation.mutate(id, { onSuccess: onClose });
      }}
      onClose={onClose}
    >
      {children}
    </ConfirmSheet>
  );
}
