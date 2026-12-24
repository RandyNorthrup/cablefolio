// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import {
  type CableType,
  type DropColor,
  type LengthUnit,
  TEST_RESULT_LABELS,
  TEST_RESULTS,
  type TestResult,
} from '../../../shared/cable.ts';
import { type ClientIndex, linkDrop } from '../../../shared/connections.ts';
import {
  type Connection,
  type ConnectionPatch,
  connectionPatchSchema,
  isAvMedium,
  LINK_STATUS_LABELS,
  LINK_STATUSES,
  type LinkStatus,
} from '../../../shared/schemas/connection.ts';
import { t } from '../../i18n/index.ts';
import { nodeHref } from '../../navigation.ts';
import fields from '../form/fields.module.css';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import { CableFields } from './CableFields.tsx';
import styles from './LinkDetailsForm.module.css';

// Change what a link says about itself once it is made: its
// label, status, and notes, and — on a direct link, which carries its own
// cable — the cable, color, length, and test. A link carried over a run
// reads those off the run, so the form names the run and leaves them to it.
// The ends, medium, and termination are the link; changing them is
// unlinking and linking again.

interface LinkDetailsFormProps {
  readonly connection: Connection;
  readonly index: ClientIndex;
  readonly mutation: FormMutation<ConnectionPatch>;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const NONE = '';

/** Shared link status dropdown used by ConnectForm and LinkDetailsForm. */
export function LinkStatusField({
  value,
  onChange,
  hint,
}: {
  readonly value: LinkStatus;
  readonly onChange: (value: LinkStatus) => void;
  readonly hint?: string | undefined;
}) {
  return (
    <SelectField
      label={t('connect_form.status')}
      value={value}
      onChange={(next) => {
        onChange(next as LinkStatus);
      }}
      options={LINK_STATUSES.map((entry) => ({
        value: entry,
        label: LINK_STATUS_LABELS[entry],
      }))}
      hint={hint}
    />
  );
}

/** Whether the link records its own cable: a direct wired link, or an AV or control run. */
export function carriesOwnCable(connection: Pick<Connection, 'medium' | 'dropId'>): boolean {
  return (
    connection.dropId === null &&
    (connection.medium === 'cable' ||
      connection.medium === 'fiber' ||
      isAvMedium(connection.medium))
  );
}

export function LinkDetailsForm({
  connection,
  index,
  mutation,
  onSaved,
  onCancel,
}: LinkDetailsFormProps) {
  const ownCable = carriesOwnCable(connection);
  const run = linkDrop(index, connection);
  const [label, setLabel] = useState(connection.label);
  const [linkStatus, setLinkStatus] = useState<LinkStatus>(connection.linkStatus);
  const [cableType, setCableType] = useState<string>(connection.cableType ?? NONE);
  const [color, setColor] = useState<string>(connection.color ?? NONE);
  const [length, setLength] = useState(
    connection.lengthValue === null ? '' : String(connection.lengthValue),
  );
  const [lengthUnit, setLengthUnit] = useState<LengthUnit>(connection.lengthUnit);
  const [testedOn, setTestedOn] = useState(connection.testedOn ?? '');
  const [testResult, setTestResult] = useState<string>(connection.testResult);
  const [notes, setNotes] = useState(connection.notes);
  const { errors, pending, submit } = useSubmit(connectionPatchSchema, mutation);
  const dirty = useDirty({
    label,
    linkStatus,
    cableType,
    color,
    length,
    lengthUnit,
    testedOn,
    testResult,
    notes,
  });

  const patch = (): ConnectionPatch => {
    const parsedLength = length.trim() === '' ? null : Number(length);
    const details: ConnectionPatch = { label: label.trim(), linkStatus, notes };
    if (!ownCable) {
      return details;
    }
    return {
      ...details,
      cableType: cableType === NONE ? null : (cableType as CableType),
      color: color === NONE ? null : (color as DropColor),
      lengthValue: parsedLength !== null && !Number.isNaN(parsedLength) ? parsedLength : null,
      lengthUnit,
      testedOn: testedOn === '' ? null : testedOn,
      testResult: testResult as TestResult,
    };
  };

  return (
    <FormFrame
      submitLabel={t('link_details_form.save_link')}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        submit(patch(), onSaved);
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      <TextField
        label={t('item_links.label')}
        value={label}
        onChange={setLabel}
        error={errors['label']}
        hint={t('connect_form.a_cable_id_or_circuit')}
      />
      <LinkStatusField
        value={linkStatus}
        onChange={setLinkStatus}
        hint={t('link_details_form.planned_before_it_is_run')}
      />
      {ownCable ? (
        <div className={fields['pairs']}>
          <CableFields
            cableType={cableType}
            color={color}
            length={length}
            lengthUnit={lengthUnit}
            onCableType={setCableType}
            onColor={setColor}
            onLength={setLength}
            onLengthUnit={setLengthUnit}
          />
          <TextField
            label={t('drop_form.tested_on')}
            type="date"
            value={testedOn}
            onChange={setTestedOn}
            error={errors['testedOn']}
            hint={t('link_details_form.the_day_the_tester_certified')}
          />
          <SelectField
            label={t('drop_form.result')}
            value={testResult}
            onChange={setTestResult}
            options={TEST_RESULTS.map((result) => ({
              value: result,
              label: TEST_RESULT_LABELS[result],
            }))}
            error={errors['testResult']}
          />
        </div>
      ) : connection.dropId === null ? null : (
        <p className={styles['from-run']}>
          {t('link_details_form.cable_color_length_and_test')}{' '}
          {run === undefined ? (
            'it travels over'
          ) : (
            <Link href={nodeHref('drop', run.id)}>{run.label}</Link>
          )}
          {t('link_details_form.edit_the_run_to_change')}
        </p>
      )}
      <TextField
        label={t('notes_log.notes_2')}
        value={notes}
        onChange={setNotes}
        error={errors['notes']}
        multiline
      />
    </FormFrame>
  );
}
