// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useReportDirty } from '../Sheet.tsx';
import styles from './fields.module.css';
import { FormActions } from './fields.tsx';
import type { FieldErrors } from './validation.ts';
import type { ReactNode } from 'react';

interface FormFrameProps {
  readonly submitLabel: string;
  readonly pending: boolean;
  readonly disabled?: boolean;
  readonly errors: FieldErrors;
  readonly onSubmit: () => void;
  readonly onCancel?: (() => void) | undefined;
  /** Edits not yet saved; the sheet around the form asks before discarding them. */
  readonly dirty: boolean;
  readonly children: ReactNode;
}

/**
 * The frame every entity form shares: the accessible `<form>`, the fields,
 * then the submit/cancel row with the form-level error. Notes are not a
 * field: a node's notes are a running log on its page (NotesLog).
 */
export function FormFrame({
  submitLabel,
  pending,
  disabled = false,
  errors,
  onSubmit,
  onCancel,
  dirty,
  children,
}: FormFrameProps) {
  useReportDirty(dirty);
  return (
    <form
      className={styles['stack-form']}
      aria-label={submitLabel}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <FormActions
        submitLabel={submitLabel}
        pending={pending}
        disabled={disabled}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}
