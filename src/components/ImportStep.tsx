// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useId, useRef } from 'react';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import fields from './form/fields.module.css';
import { Icon } from './Icon.tsx';
import styles from './ImportStep.module.css';
import { Section } from './Section.tsx';
import type { AppMessageId } from '../../shared/i18n/locales/en/app.ts';

// What every import wizard is made of (a room's devices, a property's
// spreadsheet, another tool's records): where the person is among its steps,
// the step in a panel of its own, and the way back and forward at its foot.

interface ImportStepProps {
  /** Every step's name, in order. */
  readonly steps: readonly AppMessageId[];
  /** The step on screen, counted from 0. */
  readonly at: number;
  /** The panel's heading where it says more than the step's name: an outcome. */
  readonly title?: string | undefined;
  /** What the whole import does, for its first step: read once, not carried from step to step. */
  readonly lead?: string | undefined;
  /** What went wrong with the last way forward, said above the buttons. */
  readonly error?: string | null | undefined;
  /** The step's buttons, the way forward last. */
  readonly foot?: ReactNode;
  readonly children: ReactNode;
}

export function ImportStep({
  steps,
  at,
  title,
  lead,
  error = null,
  foot,
  children,
}: ImportStepProps) {
  const current = steps[at];
  return (
    <>
      <ol className={styles['steps']} aria-label={t('import_step.steps')}>
        {steps.map((step, index) => (
          <li
            key={step}
            aria-current={index === at ? 'step' : undefined}
            data-done={index < at ? '' : undefined}
          >
            <span className={styles['number']} aria-hidden="true">
              {index < at ? <Icon name="check" size="0.875rem" /> : index + 1}
            </span>
            {t(step)}
          </li>
        ))}
      </ol>
      <Section title={title ?? (current === undefined ? '' : t(current))}>
        <div className={styles['body']}>
          {lead === undefined ? null : <p className={styles['lead']}>{lead}</p>}
          {children}
          {error === null ? null : (
            <p className={fields['error']} role="alert">
              {error}
            </p>
          )}
        </div>
        {foot === undefined ? null : <div className={styles['foot']}>{foot}</div>}
      </Section>
    </>
  );
}

/** A step's choices, two abreast where there is room: a wide screen shows the whole form at once. */
export function ImportChoices({ children }: { readonly children: ReactNode }) {
  return <div className={styles['choices']}>{children}</div>;
}

interface ImportFilePickerProps {
  readonly accept: string;
  readonly multiple?: boolean | undefined;
  /** The chosen file's name, or names; empty while none is. */
  readonly chosen: string;
  readonly onFiles: (files: readonly File[]) => void;
}

/** The file, or the several files of one export, with what was chosen read back beside the button. */
export function ImportFilePicker({
  accept,
  multiple = false,
  chosen,
  onFiles,
}: ImportFilePickerProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={fields['field']}>
      <label className={fields['label']} htmlFor={id}>
        {multiple ? t('attachments.files_2') : t('attachments.file')}
      </label>
      <div className={styles['file']}>
        <button
          type="button"
          className={buttons['secondary']}
          onClick={() => {
            input.current?.click();
          }}
        >
          <Icon name="upload" />
          {multiple ? t('migration_import_page.choose_files') : t('attachments.choose_file')}
        </button>
        <span className={styles['chosen']} role="status">
          {chosen === '' ? t('import_step.no_file_chosen') : chosen}
        </span>
      </div>
      <input
        ref={input}
        id={id}
        className={surfaces['file-input']}
        type="file"
        accept={accept}
        multiple={multiple}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
        }}
      />
    </div>
  );
}
