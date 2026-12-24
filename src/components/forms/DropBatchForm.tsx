// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import * as z from 'zod/mini';
import {
  DROP_BATCH_COUNTER,
  DROP_BATCH_MAX,
  DROP_BATCH_PADDING_MAX,
  DROP_BATCH_PORT,
} from '../../../shared/constants.ts';
import { previewLabels } from '../../../shared/drop-batch.ts';
import { type DropBatchInput, dropBatchInputSchema } from '../../../shared/schemas/drop-batch.ts';
import { DROP_BATCH_PREVIEW_LABELS } from '../../constants.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { NumberField, SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import { LENGTH_UNIT_OPTIONS, nodeOptions } from './drop-options.ts';
import styles from './DropBatchForm.module.css';
import { type RunKind, RunKindFields } from './RunKindFields.tsx';
import type { PropertyNodeOption } from './property-nodes.ts';

interface DropBatchFormProps {
  /** Rooms, racks, and items of the property the runs belong to. */
  readonly origins: readonly PropertyNodeOption[];
  /** Free landing ports of a switch or patch panel; empty for anything else. */
  readonly portsFor?: ((itemId: string) => readonly number[]) | undefined;
  readonly mutation: FormMutation<DropBatchInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const NO_ORIGIN = '';
const ITEM_PREFIX = 'item:';
const DEFAULT_COUNT = '24';

/**
 * Runs from a pattern: the label pattern with its counter, how many, and
 * the fields every run shares, with a live preview of the labels the
 * pattern will make. Each run lands one port further along when the
 * origin has a port; length and far end are set on each run's own page.
 */
export function DropBatchForm({
  origins,
  portsFor,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: DropBatchFormProps) {
  const [pattern, setPattern] = useState(`PP1-${DROP_BATCH_COUNTER}`);
  const [start, setStart] = useState('1');
  const [count, setCount] = useState(DEFAULT_COUNT);
  const [padding, setPadding] = useState('2');
  const [lengthUnit, setLengthUnit] = useState<string>('ft');
  const [kind, setKindState] = useState<RunKind>({
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    status: 'active',
    color: NO_ORIGIN,
  });
  const { cableType, terminationType, status, color } = kind;
  const [origin, setOrigin] = useState<string>(NO_ORIGIN);
  const [originPort, setOriginPort] = useState<string>(NO_ORIGIN);
  const { errors, pending, submit } = useSubmit(dropBatchInputSchema, mutation);
  const setKind = (patch: Partial<RunKind>) => {
    setKindState((current) => ({ ...current, ...patch }));
  };
  const dirty = useDirty({
    pattern,
    start,
    count,
    padding,
    lengthUnit,
    cableType,
    terminationType,
    origin,
    originPort,
    color,
    status,
  });
  const originItemId = origin.startsWith(ITEM_PREFIX) ? origin.slice(ITEM_PREFIX.length) : null;
  const landingPorts =
    originItemId === null || portsFor === undefined ? [] : portsFor(originItemId);
  const selected = origins.find((option) => `${option.type}:${option.id}` === origin);

  const raw = {
    pattern,
    start: Number(start),
    count: Number(count),
    padding: Number(padding),
    lengthUnit,
    cableType,
    terminationType,
    fromNode:
      selected === undefined
        ? null
        : {
            type: selected.type,
            id: selected.id,
            port: landingPorts.length === 0 || originPort === NO_ORIGIN ? null : Number(originPort),
          },
    color: color === NO_ORIGIN ? null : color,
    status,
  };
  const parsed = z.safeParse(dropBatchInputSchema, raw);
  const preview = parsed.success ? previewLabels(parsed.data, DROP_BATCH_PREVIEW_LABELS) : null;

  return (
    <FormFrame
      submitLabel={submitLabel}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        submit(raw, onSaved);
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      <TextField
        label={t('drop_batch_form.label_pattern')}
        value={pattern}
        onChange={setPattern}
        error={errors['pattern']}
        required
        hint={`${DROP_BATCH_COUNTER} counts from the start number; ${DROP_BATCH_PORT} is the panel port each run lands on`}
      />
      <div className={fields['pairs']}>
        <NumberField
          label={t('drop_batch_form.start_at')}
          value={start}
          onChange={setStart}
          error={errors['start']}
        />
        <NumberField
          label={t('drop_batch_form.how_many')}
          value={count}
          onChange={setCount}
          error={errors['count']}
          min={1}
          max={DROP_BATCH_MAX}
        />
        <NumberField
          label={t('drop_batch_form.pad_numbers_to')}
          value={padding}
          onChange={setPadding}
          error={errors['padding']}
          min={0}
          max={DROP_BATCH_PADDING_MAX}
          hint={t('drop_batch_form.digits_2_writes_01_02')}
        />
      </div>
      <p className={styles['preview']} aria-live="polite" data-testid="batch-preview">
        {preview === null ? (
          'Fix the fields above to see the labels.'
        ) : (
          <>
            {t('drop_batch_form.makes')} {preview.first.join(', ')}
            {preview.last === null ? '' : `, … ${preview.last}`}
          </>
        )}
      </p>
      <div className={fields['pairs']}>
        <SelectField
          label={t('cable_fields.length_unit')}
          value={lengthUnit}
          onChange={setLengthUnit}
          options={LENGTH_UNIT_OPTIONS}
          error={errors['lengthUnit']}
          hint={t('drop_batch_form.lengths_are_measured_later_on')}
        />
        <RunKindFields
          value={{ cableType, terminationType, status, color }}
          onChange={setKind}
          errors={errors}
        />
      </div>
      <SelectField
        label={t('drop_batch_form.comes_from')}
        value={origin}
        onChange={(value) => {
          setOrigin(value);
          setOriginPort(NO_ORIGIN);
        }}
        options={nodeOptions(origins)}
        hint={t('drop_batch_form.every_run_comes_from_here')}
      />
      {landingPorts.length === 0 ? null : (
        <SelectField
          label={t('drop_batch_form.first_run_lands_on_port')}
          value={originPort}
          onChange={setOriginPort}
          options={[
            { value: NO_ORIGIN, label: 'No port' },
            ...landingPorts.map((port) => ({ value: String(port), label: `Port ${String(port)}` })),
          ]}
          hint={t('drop_batch_form.the_next_runs_take_the')}
        />
      )}
    </FormFrame>
  );
}
