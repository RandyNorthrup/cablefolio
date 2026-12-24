// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ConfirmSheet } from './ConfirmSheet.tsx';
import type { ReactNode } from 'react';

// The "remove this sealed record?" confirm, shared by the device/access
// credentials panel and the client vault: the same buttons and pending and
// error handling, with the caller's title and warning. The remove mutation
// carries the record it is bound to, so it takes no id.

interface SealedRemoveMutation {
  readonly isPending: boolean;
  readonly error: Error | null;
  mutate(variables: undefined, options: { onSuccess: () => void }): void;
}

interface SealedRemoveConfirmProps {
  readonly title: string;
  readonly remove: SealedRemoveMutation;
  /** Runs after a successful remove (clear the sheet and any revealed value). */
  readonly onRemoved: () => void;
  /** Runs when the confirm is dismissed without removing. */
  readonly onCancel: () => void;
  readonly children: ReactNode;
}

export function SealedRemoveConfirm({
  title,
  remove,
  onRemoved,
  onCancel,
  children,
}: SealedRemoveConfirmProps) {
  return (
    <ConfirmSheet
      title={title}
      confirmLabel={remove.isPending ? 'Removing…' : 'Remove'}
      disabled={remove.isPending}
      error={remove.error?.message}
      onConfirm={() => {
        remove.mutate(undefined, { onSuccess: onRemoved });
      }}
      onClose={onCancel}
    >
      {children}
    </ConfirmSheet>
  );
}
