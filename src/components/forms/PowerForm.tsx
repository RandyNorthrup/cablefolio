// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { type ClientIndex } from '../../../shared/connections.ts';
import {
  feedableCandidates,
  loadWithFeed,
  powerFeedRefusal,
  sourceCandidates,
} from '../../../shared/power.ts';
import {
  type PowerFeedInput,
  powerFeedInputSchema,
  type PowerFeed,
} from '../../../shared/schemas/power.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { SelectField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import type { PowerCandidate } from '../../../shared/power.ts';
import type { Item } from '../../../shared/schemas/item.ts';

// Plug something in. From a UPS, PDU, or power strip the outlet is already
// known (the row of the outlet table that was tapped) and the form offers
// the devices of the property nothing feeds yet; from any other device the
// form offers the sources at the property and their free outlets. The same
// shared rules run again on submit and on the Worker.

interface PowerFormProps {
  readonly index: ClientIndex;
  readonly feeds: readonly PowerFeed[];
  readonly item: Item;
  /** The outlet of `item` being filled, or null when `item` is the device to feed. */
  readonly outlet: number | null;
  readonly mutation: FormMutation<PowerFeedInput>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

const NONE = '';

function candidateLabel(candidate: PowerCandidate): string {
  return candidate.place === ''
    ? candidate.item.name
    : `${candidate.item.name} · ${candidate.place}`;
}

export function PowerForm({
  index,
  feeds,
  item,
  outlet,
  mutation,
  onSaved,
  onCancel,
}: PowerFormProps) {
  const asSource = outlet !== null;
  const candidates = useMemo(
    () =>
      asSource
        ? feedableCandidates(index, feeds, item.id)
        : sourceCandidates(index, feeds, item.id),
    [asSource, index, feeds, item.id],
  );
  const [target, setTarget] = useState(NONE);
  const [chosenOutlet, setChosenOutlet] = useState(NONE);
  const [problem, setProblem] = useState<string | undefined>();
  const { errors, pending, submit } = useSubmit(powerFeedInputSchema, mutation);
  const dirty = useDirty({ target, chosenOutlet });

  const selected = candidates.find((candidate) => candidate.item.id === target);
  const outlets = selected?.freeOutlets ?? [];
  const chosen = chosenOutlet === NONE ? outlets[0] : Number(chosenOutlet);

  // What the source would carry with this device on it.
  const load =
    selected === undefined
      ? ''
      : loadWithFeed(index, feeds, {
          sourceItemId: asSource ? item.id : selected.item.id,
          fedItemId: asSource ? selected.item.id : item.id,
        });

  const input = (): PowerFeedInput | null => {
    if (selected === undefined) {
      return null;
    }
    if (asSource) {
      return { sourceItemId: item.id, outlet, fedItemId: selected.item.id };
    }
    return chosen === undefined
      ? null
      : { sourceItemId: selected.item.id, outlet: chosen, fedItemId: item.id };
  };

  return (
    <FormFrame
      submitLabel={t('item_power.connect')}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        const value = input();
        if (value === null) {
          setProblem(asSource ? 'Choose the device to power' : 'Choose the power source');
          return;
        }
        const refusal = powerFeedRefusal(index, feeds, value);
        setProblem(refusal?.reason);
        if (refusal === null) {
          submit(value, onSaved);
        }
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      <SelectField
        label={asSource ? `Device on outlet ${String(outlet)}` : 'Power source'}
        value={target}
        onChange={(value) => {
          setTarget(value);
          setChosenOutlet(NONE);
          setProblem(undefined);
        }}
        options={[
          {
            value: NONE,
            label: candidates.length === 0 ? emptyLabel(asSource) : 'Choose a device',
          },
          ...candidates.map((candidate) => ({
            value: candidate.item.id,
            label: candidateLabel(candidate),
          })),
        ]}
        error={problem}
        hint={
          asSource
            ? 'Devices at this property that nothing feeds yet'
            : 'A UPS, PDU, or power strip at this property with an outlet free'
        }
      />
      {load === '' ? null : (
        <p className={fields['hint']} role="status">
          {load}
        </p>
      )}
      {asSource || outlets.length === 0 ? null : (
        <SelectField
          label={t('item_power.outlet')}
          value={String(chosen ?? '')}
          onChange={setChosenOutlet}
          options={outlets.map((entry) => ({
            value: String(entry),
            label: `Outlet ${String(entry)}`,
          }))}
        />
      )}
    </FormFrame>
  );
}

/** What the picker says when the rules leave nothing to choose. */
function emptyLabel(asSource: boolean): string {
  return asSource ? 'Every device here is already fed' : 'No source with a free outlet here';
}
