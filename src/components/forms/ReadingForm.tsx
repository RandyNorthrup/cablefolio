// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { type LENGTH_UNITS } from '../../../shared/cable.ts';
import {
  type CableReadingInput,
  cableReadingInputSchema,
  READING_RESULT_LABELS,
  READING_RESULTS,
  WIREMAP_RESULT_LABELS,
  WIREMAP_RESULTS,
} from '../../../shared/schemas/cable-reading.ts';
import { useAddReading } from '../../api/hooks.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { NumberField, SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { useSubmit } from '../form/use-submit.ts';
import { LENGTH_UNIT_OPTIONS } from './drop-options.ts';

// The form that records a tester's reading against a run: the verdict, the
// wiremap, the measured length, and — for a certification tester — the NEXT
// margin and insertion loss, with the tester and the day. The run's own
// rolled-up verdict follows the latest reading, done on the server.

/** A number field's value as a number, or null when it was left blank. */
function numberOrNull(value: string): number | null {
  return value.trim() === '' ? null : Number(value);
}

interface ReadingFormProps {
  readonly dropId: string;
  /** The run's length unit, so a new reading opens in the same unit. */
  readonly lengthUnit: (typeof LENGTH_UNITS)[number];
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function ReadingForm({ dropId, lengthUnit: runUnit, onSaved, onCancel }: ReadingFormProps) {
  const [testedOn, setTestedOn] = useState('');
  const [result, setResult] = useState<string>('pass');
  const [wiremap, setWiremap] = useState<string>('');
  const [lengthValue, setLengthValue] = useState('');
  const [lengthUnit, setLengthUnit] = useState<string>(runUnit);
  const [nextDb, setNextDb] = useState('');
  const [attenuationDb, setAttenuationDb] = useState('');
  const [tester, setTester] = useState('');
  const [calibratedOn, setCalibratedOn] = useState('');
  const [notes, setNotes] = useState('');
  const mutation = useAddReading(dropId);
  const { errors, pending, submit } = useSubmit(cableReadingInputSchema, mutation);
  const dirty = useDirty({
    testedOn,
    result,
    wiremap,
    lengthValue,
    lengthUnit,
    nextDb,
    attenuationDb,
    tester,
    calibratedOn,
    notes,
  });
  return (
    <FormFrame
      submitLabel={t('reading_form.record_a_reading')}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        const input: CableReadingInput = {
          testedOn: testedOn === '' ? null : testedOn,
          // A reading typed by hand has the day only; a tester's time comes from its file.
          testedAt: null,
          result: result as CableReadingInput['result'],
          wiremap: wiremap as CableReadingInput['wiremap'],
          lengthValue: numberOrNull(lengthValue),
          lengthUnit: lengthUnit as CableReadingInput['lengthUnit'],
          nextDb: numberOrNull(nextDb),
          attenuationDb: numberOrNull(attenuationDb),
          tester,
          calibratedOn: calibratedOn === '' ? null : calibratedOn,
          notes,
        };
        submit(input, onSaved);
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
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
          value={result}
          onChange={setResult}
          options={READING_RESULTS.map((entry) => ({
            value: entry,
            label: READING_RESULT_LABELS[entry],
          }))}
          error={errors['result']}
        />
        <NumberField
          label={t('drop_form.measured_length')}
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
      </div>
      <SelectField
        label={t('reading_form.wiremap')}
        value={wiremap}
        onChange={setWiremap}
        options={WIREMAP_RESULTS.map((entry) => ({
          value: entry,
          label: WIREMAP_RESULT_LABELS[entry],
        }))}
        error={errors['wiremap']}
        hint={t('reading_form.pin_to_pin_continuity_for')}
      />
      <div className={fields['pairs']}>
        <NumberField
          label={t('reading_form.next_margin_db')}
          value={nextDb}
          onChange={setNextDb}
          error={errors['nextDb']}
          hint={t('reading_form.worst_pair_near_end_crosstalk')}
        />
        <NumberField
          label={t('reading_form.insertion_loss_db')}
          value={attenuationDb}
          onChange={setAttenuationDb}
          error={errors['attenuationDb']}
          hint={t('reading_form.attenuation_leave_blank_if_not')}
        />
        <TextField
          label={t('reading_form.tester')}
          value={tester}
          onChange={setTester}
          error={errors['tester']}
          hint={t('reading_form.the_tester_s_make_model')}
        />
        <TextField
          label={t('reading_form.tester_calibrated_on')}
          type="date"
          value={calibratedOn}
          onChange={setCalibratedOn}
          error={errors['calibratedOn']}
          hint={t('reading_form.when_the_tester_was_last')}
        />
      </div>
      <TextField
        label={t('notes_log.notes_2')}
        value={notes}
        onChange={setNotes}
        error={errors['notes']}
      />
    </FormFrame>
  );
}
