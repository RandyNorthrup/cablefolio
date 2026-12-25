// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, type ReactNode, Suspense, useId, useState } from 'react';
import { midSentence } from '../../../shared/mid-sentence.ts';
import { t } from '../../i18n/first-load.ts';
import buttons from '../../styles/buttons.module.css';
import { Icon } from '../Icon.tsx';
import { StatusMessage } from '../StatusMessage.tsx';
import styles from './fields.module.css';
import type { FillField } from '../../../shared/label-match.ts';

// Accessible form primitives: every control has a visible label bound by id,
// an optional description, and an inline error announced through
// aria-describedby. Touch targets follow the 44px token.
//
// A text field can also carry a camera button (the `scan` prop) that reads
// its value off an equipment label. The camera panel and its decoder are a
// separate chunk, fetched the first time someone taps the button, so every
// form that only ever gets typed into costs nothing for it.

const ScanSheet = lazy(async () => {
  const module = await import('../../scan/ScanSheet.tsx');
  return { default: module.ScanSheet };
});

interface BaseProps {
  readonly label: string;
  readonly error?: string | undefined;
  readonly warning?: string | undefined;
  readonly hint?: string | undefined;
}

/** The ids of the hint and error paragraphs, for aria-describedby. */
function describedBy(
  id: string,
  hint: string | undefined,
  error: string | undefined,
  warning: string | undefined,
) {
  const parts = [
    hint === undefined ? '' : `${id}-hint`,
    error === undefined ? '' : `${id}-error`,
    error === undefined && warning !== undefined ? `${id}-warning` : '',
  ];
  const present = parts.filter((part) => part !== '');
  return present.length === 0 ? undefined : present.join(' ');
}

interface FieldShellProps extends BaseProps {
  readonly id: string;
  readonly children: ReactNode;
}

/**
 * Label, control, then what is under it: the error or advisory warning, and
 * the hint. Every field's frame. The hint used to stand between the two, so a
 * field with one and its neighbor without had their labels at different heights.
 */
function FieldShell({ id, label, hint, error, warning, children }: FieldShellProps) {
  return (
    <div className={styles['field']}>
      <label className={styles['label']} htmlFor={id}>
        {label}
      </label>
      {children}
      {error === undefined ? (
        warning === undefined ? null : (
          <p id={`${id}-warning`} className={styles['warning']} role="status">
            {warning}
          </p>
        )
      ) : (
        <p id={`${id}-error`} className={styles['error']} role="alert">
          {error}
        </p>
      )}
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className={styles['hint']}>
          {hint}
        </p>
      )}
    </div>
  );
}

/** Lines a multiline field opens with unless its form says otherwise. */
const TEXTAREA_ROWS = 3;

interface TextFieldProps extends BaseProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly required?: boolean;
  readonly autoComplete?: string;
  readonly inputMode?: 'text' | 'numeric' | 'decimal' | 'url' | 'email' | 'tel';
  readonly multiline?: boolean;
  /** How many lines a multiline field opens with; it can be dragged taller. */
  readonly rows?: number;
  readonly placeholder?: string | undefined;
  /** A `date` field holds 'YYYY-MM-DD' and opens the device's own picker. */
  readonly type?: 'text' | 'password' | 'date';
  /**
   * Suggestions offered through a `<datalist>` while typing, without
   * restricting what can be entered. A value the list does not hold is still
   * accepted, the way the map records what is really installed.
   */
  readonly list?: readonly string[] | undefined;
  /**
   * A camera button beside the field that reads the value off the
   * equipment's own label (a serial, a MAC). What is scanned is shown for
   * confirmation and written in through `scan`, which is the field's chance
   * to put it into the shape it stores — so a MAC becomes colon-separated
   * pairs whichever way the label printed it. Left out, the field is a
   * plain text field and none of the scanning code is fetched.
   */
  readonly scan?: (scanned: string) => string;
  /**
   * Which value the camera may also read off the label's printed text: with it,
   * the scan sheet offers "Text" beside barcodes, and OCR looks only for the
   * characters that field holds.
   */
  readonly readAs?: FillField | undefined;
}

export function TextField({
  label,
  value,
  onChange,
  error,
  warning,
  hint,
  required = false,
  autoComplete = 'off',
  inputMode = 'text',
  multiline = false,
  rows = TEXTAREA_ROWS,
  placeholder,
  type = 'text',
  list,
  scan,
  readAs,
}: TextFieldProps) {
  const id = useId();
  const listId = `${id}-list`;
  // An empty suggestion list renders no datalist, so a field with nothing to
  // suggest is a plain input rather than one bound to an empty list.
  const hasList = list !== undefined && list.length > 0;
  const [scanning, setScanning] = useState(false);
  const shared = {
    id,
    className: styles['input'],
    value,
    required,
    autoComplete,
    'aria-invalid': error === undefined ? undefined : true,
    'aria-describedby': describedBy(id, hint, error, warning),
  };
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} warning={warning}>
      {multiline ? (
        <textarea
          {...shared}
          className={`${styles['input'] ?? ''} ${styles['textarea'] ?? ''}`}
          rows={rows}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <div className={styles['with-scan']}>
          <input
            {...shared}
            type={type}
            inputMode={inputMode}
            placeholder={placeholder}
            list={hasList ? listId : undefined}
            onChange={(event) => {
              onChange(event.target.value);
            }}
          />
          {list !== undefined && list.length > 0 ? (
            <datalist id={listId}>
              {list.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          ) : null}
          {scan === undefined ? null : (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['icon'] ?? ''}`}
              type="button"
              aria-label={`Scan ${midSentence(label)}`}
              onClick={() => {
                setScanning(true);
              }}
            >
              <Icon name="camera" />
            </button>
          )}
        </div>
      )}
      {scan === undefined || !scanning ? null : (
        <Suspense fallback={<StatusMessage>{t('fields.loading_the_camera')}</StatusMessage>}>
          <ScanSheet
            title={`Scan ${midSentence(label)}`}
            label={label}
            purpose={readAs === undefined ? undefined : { kind: 'fill', field: readAs }}
            onUse={(scanned) => {
              onChange(scan(scanned));
              setScanning(false);
            }}
            onClose={() => {
              setScanning(false);
            }}
          />
        </Suspense>
      )}
    </FieldShell>
  );
}

interface NumberFieldProps extends BaseProps {
  /** Empty string means "not set". */
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** With a range the field is a stepper: type the value or tap − and +. */
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  /** Common values, offered as one-tap picks above the stepper. */
  readonly presets?: readonly number[] | undefined;
}

export function NumberField({
  label,
  value,
  onChange,
  error,
  warning,
  hint,
  min,
  max,
  presets = [],
}: NumberFieldProps) {
  const id = useId();
  if (min === undefined || max === undefined) {
    return (
      <TextField
        label={label}
        value={value}
        onChange={onChange}
        error={error}
        warning={warning}
        hint={hint}
        inputMode="decimal"
      />
    );
  }
  const clamp = (candidate: number) => Math.min(max, Math.max(min, Math.round(candidate)));
  const current = value.trim() === '' || Number.isNaN(Number(value)) ? null : clamp(Number(value));
  const step = (delta: number) => {
    onChange(String(current === null ? (delta > 0 ? min : max) : clamp(current + delta)));
  };
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} warning={warning}>
      {presets.length === 0 ? null : (
        <div className={styles['presets']} role="group" aria-label={`Common ${midSentence(label)}`}>
          {presets.map((preset) => (
            <button
              key={preset}
              className={`${(current === preset ? buttons['primary'] : buttons['secondary']) ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-pressed={current === preset}
              onClick={() => {
                onChange(String(preset));
              }}
            >
              {preset}
            </button>
          ))}
        </div>
      )}
      <div className={styles['stepper']}>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['icon'] ?? ''}`}
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={current !== null && current <= min}
          onClick={() => {
            step(-1);
          }}
        >
          −
        </button>
        <input
          id={id}
          className={styles['input']}
          type="text"
          inputMode="numeric"
          value={value}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy(id, hint, error, warning)}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          onBlur={() => {
            if (current !== null) {
              onChange(String(current));
            }
          }}
        />
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['icon'] ?? ''}`}
          type="button"
          aria-label={`Increase ${label}`}
          disabled={current !== null && current >= max}
          onClick={() => {
            step(1);
          }}
        >
          +
        </button>
      </div>
    </FieldShell>
  );
}

interface CheckboxFieldProps {
  /** What it says, as text or with links in it (the terms somebody agrees to). */
  readonly label: ReactNode;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  /** What checking it means, under it and read with it. */
  readonly hint?: string | undefined;
}

export function CheckboxField({ label, checked, onChange, hint }: CheckboxFieldProps) {
  const id = useId();
  const hintId = useId();
  const box = (
    <div className={styles['checkbox']}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        aria-describedby={hint === undefined ? undefined : hintId}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <label htmlFor={id}>{label}</label>
    </div>
  );
  return hint === undefined ? (
    box
  ) : (
    <>
      {box}
      <p id={hintId} className={styles['hint']}>
        {hint}
      </p>
    </>
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  /** Shown but not choosable: a role the organization's plan does not include. */
  readonly disabled?: boolean;
}

interface SelectFieldProps extends BaseProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly SelectOption[];
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  error,
  warning,
  hint,
}: SelectFieldProps) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} warning={warning}>
      <select
        id={id}
        className={`${styles['input'] ?? ''} ${styles['select'] ?? ''}`}
        value={value}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(id, hint, error, warning)}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

interface FormActionsProps {
  readonly submitLabel: string;
  readonly pending: boolean;
  readonly disabled?: boolean;
  readonly onCancel?: (() => void) | undefined;
  readonly error?: string | undefined;
}

export function FormActions({
  submitLabel,
  pending,
  disabled = false,
  onCancel,
  error,
}: FormActionsProps) {
  return (
    <div className={styles['actions']}>
      {error === undefined ? null : (
        <p className={styles['error']} role="alert">
          {error}
        </p>
      )}
      <div className={styles['buttons']}>
        <button className={styles['primary']} type="submit" disabled={pending || disabled}>
          {pending ? 'Saving…' : submitLabel}
        </button>
        {onCancel === undefined ? null : (
          <button className={buttons['secondary']} type="button" onClick={onCancel}>
            {t('checklist_steps.cancel')}
          </button>
        )}
      </div>
    </div>
  );
}
