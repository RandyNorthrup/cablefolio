// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode } from 'react';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import { Sheet } from './Sheet.tsx';

// The shared shape of a destructive confirm: a sheet holding the body the
// caller supplies, an optional error, and the two-button choice. Delete,
// unlink, remove an account, and hand over ownership all use it, so the
// confirm looks and behaves the same wherever the app asks "are you sure?".
// The confirm button is the verb itself ("Delete", "Unlink"); the way out
// is always "Cancel".

interface ConfirmSheetProps {
  readonly title: string;
  /** The button that goes ahead; changes to a pending label while it runs. */
  readonly confirmLabel: string;
  /** Disables the confirm button (mid-request, or while a count loads). */
  readonly disabled?: boolean;
  readonly error?: string | undefined;
  /** The confirm button's style; a destructive red by default. */
  readonly confirmClassName?: string | undefined;
  /** The dismiss button's text; "Cancel" unless the choice reads better another way. */
  readonly keepLabel?: string;
  /** The confirm group's accessible name; defaults to "Confirm: {title}". */
  readonly groupLabel?: string;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  /** What is being confirmed, shown above the buttons. */
  readonly children: ReactNode;
}

export function ConfirmSheet({
  title,
  confirmLabel,
  disabled = false,
  error,
  confirmClassName,
  keepLabel = 'Cancel',
  groupLabel,
  onConfirm,
  onClose,
  children,
}: ConfirmSheetProps) {
  return (
    <Sheet title={title} onClose={onClose}>
      <div role="group" aria-label={groupLabel ?? `Confirm: ${title}`}>
        {children}
        {error === undefined ? null : (
          <p className={confirm['error']} role="alert">
            {error}
          </p>
        )}
        <div className={confirm['buttons']}>
          <button
            className={confirmClassName ?? buttons['danger-filled']}
            type="button"
            disabled={disabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
          <button className={buttons['secondary']} type="button" onClick={onClose}>
            {keepLabel}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** Shared destructive confirmation for permanently purging an archived photo or file. */
export function DeleteForGoodSheet({
  title,
  groupLabel,
  pending,
  error,
  onConfirm,
  onClose,
  children,
}: {
  readonly title: string;
  readonly groupLabel: string;
  readonly pending: boolean;
  readonly error?: string | undefined;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <ConfirmSheet
      title={title}
      groupLabel={groupLabel}
      confirmLabel={pending ? 'Deleting…' : 'Delete for good'}
      disabled={pending}
      error={error}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p className={confirm['text']}>{children}</p>
    </ConfirmSheet>
  );
}
