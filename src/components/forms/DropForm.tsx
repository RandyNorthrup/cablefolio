// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { describeCableTest, TEST_RESULT_LABELS, TEST_RESULTS } from '../../../shared/cable.ts';
import { formatDay } from '../../../shared/date-format.ts';
import {
  type CableDrop,
  type CableDropInput,
  cableDropInputSchema,
} from '../../../shared/schemas/cable-drop.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import fields from '../form/fields.module.css';
import { NumberField, SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { IdentifierField } from '../form/IdentifierField.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import { LENGTH_UNIT_OPTIONS, nodeOptions } from './drop-options.ts';
import editor from './editor.module.css';
import { type RunKind, RunKindFields } from './RunKindFields.tsx';
import type { PlanLengthEstimate } from '../../../shared/plan-lines.ts';
import type { CableReading } from '../../../shared/schemas/cable-reading.ts';
import type { PropertyNodeOption } from './property-nodes.ts';

interface DropFormProps {
  readonly drop?: CableDrop | undefined;
  /** Rooms, racks, and items of the property the drop belongs to. */
  readonly origins: readonly PropertyNodeOption[];
  /** Devices in the room the run lands in: where it can end (and so be linked). */
  readonly destinations: readonly PropertyNodeOption[];
  /** Free landing ports of a switch or patch panel; empty for anything else. */
  readonly portsFor?: ((itemId: string) => readonly number[]) | undefined;
  /**
   * What the property's floor plans can say about this run's length, when both
   * its ends are pinned on a scaled floor. Offered beside the length field
   * while the field is empty; it is never filled in silently.
   */
  readonly planLength?: PlanLengthEstimate | undefined;
  /**
   * The run's tester readings. With any recorded, the verdict is the latest
   * reading's and the Test fields are shown, not offered: a verdict typed by
   * hand would disagree with the readings until the next one overwrote it (Wave
   * 18), and the Worker refuses one too.
   */
  readonly readings?: readonly CableReading[] | undefined;
  readonly mutation: FormMutation<CableDropInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const NO_ORIGIN = '';
const ITEM_PREFIX = 'item:';

/**
 * A cable ID read off the cable's own flag (a barcode or its printed text):
 * kept as the label says it, trimmed, for the person to confirm.
 */
function scannedCableId(scanned: string): string {
  return scanned.trim();
}

export function DropForm({
  drop,
  origins,
  destinations,
  portsFor,
  planLength,
  readings,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: DropFormProps) {
  const [cableId, setCableId] = useState(drop?.cableId ?? '');
  const [identifier, setIdentifier] = useState(drop?.identifier ?? '');
  const [label, setLabel] = useState(drop?.label ?? '');
  const [lengthValue, setLengthValue] = useState(
    drop?.lengthValue === null || drop?.lengthValue === undefined ? '' : String(drop.lengthValue),
  );
  const [lengthUnit, setLengthUnit] = useState<string>(drop?.lengthUnit ?? 'ft');
  const [kind, setKindState] = useState<RunKind>({
    cableType: drop?.cableType ?? 'cat6',
    terminationType: drop?.terminationType ?? 'rj45_keystone',
    status: drop?.status ?? 'active',
    color: drop?.color ?? NO_ORIGIN,
  });
  const { cableType, terminationType, status, color } = kind;
  const [fromLocationText, setFromLocationText] = useState(drop?.fromLocationText ?? '');
  const [origin, setOrigin] = useState<string>(
    drop?.fromNode === null || drop?.fromNode === undefined
      ? NO_ORIGIN
      : `${drop.fromNode.type}:${drop.fromNode.id}`,
  );
  const [originPort, setOriginPort] = useState<string>(
    drop?.fromNode?.port === null || drop?.fromNode?.port === undefined
      ? NO_ORIGIN
      : String(drop.fromNode.port),
  );
  const [destination, setDestination] = useState<string>(
    drop?.toNode === null || drop?.toNode === undefined
      ? NO_ORIGIN
      : `${drop.toNode.type}:${drop.toNode.id}`,
  );
  const [destinationPort, setDestinationPort] = useState<string>(
    drop?.toNode?.port === null || drop?.toNode?.port === undefined
      ? NO_ORIGIN
      : String(drop.toNode.port),
  );
  const [testedOn, setTestedOn] = useState(drop?.testedOn ?? '');
  const [testResult, setTestResult] = useState<string>(drop?.testResult ?? '');
  const [measuredLength, setMeasuredLength] = useState(
    drop?.measuredLength === null || drop?.measuredLength === undefined
      ? ''
      : String(drop.measuredLength),
  );
  const { errors, pending, submit } = useSubmit(cableDropInputSchema, mutation);
  const setKind = (patch: Partial<RunKind>) => {
    setKindState((current) => ({ ...current, ...patch }));
  };
  const dirty = useDirty({
    cableId,
    identifier,
    label,
    lengthValue,
    lengthUnit,
    cableType,
    terminationType,
    fromLocationText,
    origin,
    originPort,
    destination,
    destinationPort,
    color,
    status,
    testedOn,
    testResult,
    measuredLength,
  });
  const originItemId = origin.startsWith(ITEM_PREFIX) ? origin.slice(ITEM_PREFIX.length) : null;
  const landingPorts =
    originItemId === null || portsFor === undefined ? [] : portsFor(originItemId);
  const destinationItemId = destination.startsWith(ITEM_PREFIX)
    ? destination.slice(ITEM_PREFIX.length)
    : null;
  const arrivalPorts =
    destinationItemId === null || portsFor === undefined ? [] : portsFor(destinationItemId);

  const originOptions = nodeOptions(origins);
  const destinationOptions = nodeOptions(destinations);
  const readingCount = readings?.length ?? 0;
  // The fields keep the run's own values while locked, so a save sends the
  // verdict back unchanged rather than blank.
  const verdictLocked = drop !== undefined && readingCount > 0;

  return (
    <FormFrame
      submitLabel={submitLabel}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        const selected = origins.find((option) => `${option.type}:${option.id}` === origin);
        const reached = destinations.find(
          (option) => `${option.type}:${option.id}` === destination,
        );
        submit(
          {
            cableId,
            identifier,
            label,
            lengthValue: lengthValue.trim() === '' ? null : Number(lengthValue),
            lengthUnit,
            cableType,
            terminationType,
            fromLocationText,
            fromNode:
              selected === undefined
                ? null
                : {
                    type: selected.type,
                    id: selected.id,
                    port:
                      landingPorts.length === 0 || originPort === NO_ORIGIN
                        ? null
                        : Number(originPort),
                  },
            toNode:
              reached === undefined
                ? null
                : {
                    type: reached.type,
                    id: reached.id,
                    port:
                      arrivalPorts.length === 0 || destinationPort === NO_ORIGIN
                        ? null
                        : Number(destinationPort),
                  },
            color: color === NO_ORIGIN ? null : color,
            status,
            testedOn: testedOn === '' ? null : testedOn,
            testResult,
            measuredLength: measuredLength.trim() === '' ? null : Number(measuredLength),
          },
          onSaved,
        );
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      <TextField
        label={t('drop_form.cable_id')}
        value={cableId}
        onChange={setCableId}
        error={errors['cableId']}
        hint={t('drop_form.one_id_per_run_unique')}
        scan={scannedCableId}
        readAs="cableId"
      />
      <TextField
        label={t('item_links.label')}
        value={label}
        onChange={setLabel}
        error={errors['label']}
        required
        hint={t('drop_form.as_written_on_the_cable')}
      />
      <IdentifierField
        type="drop"
        value={identifier}
        onChange={setIdentifier}
        error={errors['identifier']}
      />
      <div className={fields['pairs']}>
        <NumberField
          label={t('cable_fields.length')}
          value={lengthValue}
          onChange={setLengthValue}
          error={errors['lengthValue']}
        />
        <SelectField
          label={t('cable_fields.length_unit')}
          value={lengthUnit}
          onChange={setLengthUnit}
          options={LENGTH_UNIT_OPTIONS}
          error={errors['lengthUnit']}
        />
        {/* The plan's straight-line estimate, offered only while the field
          is empty: a length somebody typed is never overwritten by one the app
          worked out. */}
        {planLength === undefined || lengthValue.trim() !== '' ? null : (
          <button
            type="button"
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            onClick={() => {
              setLengthValue(String(planLength.length));
              setLengthUnit(planLength.unit);
            }}
          >
            {t('drop_form.use')} {String(planLength.length)} {planLength.unit}{' '}
            {t('drop_form.from_the_floor_plan')}
          </button>
        )}
        <RunKindFields
          value={{ cableType, terminationType, status, color }}
          onChange={setKind}
          errors={errors}
          statusHint="A spare is pulled and labeled but links nothing; it only needs where it comes from and goes to"
        />
      </div>
      <SelectField
        label={t('drop_batch_form.comes_from')}
        value={origin}
        onChange={(value) => {
          setOrigin(value);
          setOriginPort(NO_ORIGIN);
        }}
        options={originOptions}
        hint={t('drop_form.link_the_other_end_to')}
      />
      {landingPorts.length === 0 ? null : (
        <SelectField
          label={t('drop_form.lands_on_port')}
          value={originPort}
          onChange={setOriginPort}
          options={[
            { value: NO_ORIGIN, label: 'No port' },
            ...landingPorts.map((port) => ({ value: String(port), label: `Port ${String(port)}` })),
          ]}
          hint={t('drop_form.only_free_ports_are_offered')}
        />
      )}
      <SelectField
        label={t('drop_form.goes_to')}
        value={destination}
        onChange={(value) => {
          setDestination(value);
          setDestinationPort(NO_ORIGIN);
        }}
        options={destinationOptions}
        hint={t('drop_form.the_device_this_run_reaches')}
      />
      {arrivalPorts.length === 0 ? null : (
        <SelectField
          label={t('drop_form.reaches_port')}
          value={destinationPort}
          onChange={setDestinationPort}
          options={[
            { value: NO_ORIGIN, label: 'No port' },
            ...arrivalPorts.map((port) => ({ value: String(port), label: `Port ${String(port)}` })),
          ]}
          hint={t('drop_form.only_free_ports_are_offered_2')}
        />
      )}
      <TextField
        label={t('drop_form.from_location_free_text')}
        value={fromLocationText}
        onChange={setFromLocationText}
        error={errors['fromLocationText']}
        hint={t('drop_form.e_g_rack_1_patch')}
      />
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('drop_form.test')}</legend>
        {verdictLocked ? (
          <p>
            {t('drop_form.verdict_from_the_latest_of')} {readingCount} {t('drop_form.tester')}{' '}
            {readingCount === 1 ? 'reading' : 'readings'}: {describeCableTest(drop, formatDay)}
            {t('drop_form.record_a_reading_to_change')}
          </p>
        ) : (
          <div className={fields['pairs']}>
            <TextField
              label={t('drop_form.tested_on')}
              type="date"
              value={testedOn}
              onChange={setTestedOn}
              error={errors['testedOn']}
              hint={t('drop_form.the_day_the_tester_certified')}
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
            <NumberField
              label={t('drop_form.measured_length')}
              value={measuredLength}
              onChange={setMeasuredLength}
              error={errors['measuredLength']}
              hint={`As the tester reported it, in ${lengthUnit === 'm' ? 'meters' : 'feet'}`}
            />
          </div>
        )}
      </fieldset>
    </FormFrame>
  );
}
