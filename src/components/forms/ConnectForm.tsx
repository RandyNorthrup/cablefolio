// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import {
  CABLE_TYPE_LABELS,
  type CableType,
  type DropColor,
  fiberModeOf,
  type LengthUnit,
} from '../../../shared/cable.ts';
import {
  type Candidate,
  type ClientIndex,
  connectionCandidates,
  freePorts,
  freePositions,
  PORT_SIDE_LABELS,
  portCapacity,
  type PortSide,
  validateConnection,
} from '../../../shared/connections.ts';
import { isPanel } from '../../../shared/item-types.ts';
import {
  BLANK_LINK_DETAILS,
  type Connection,
  CONNECTION_MEDIUM_LABELS,
  type ConnectionInput,
  connectionInputSchema,
  COPPER_TERMINATIONS,
  DEFAULT_LINK_STATUS,
  FIBER_MODE_LABELS,
  FIBER_MODES,
  FIBER_TERMINATIONS,
  isAvMedium,
  type LinkStatus,
  LINK_TERMINATION_LABELS,
} from '../../../shared/schemas/connection.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import { CableFields } from './CableFields.tsx';
import { LinkStatusField } from './LinkDetailsForm.tsx';
import type { Item } from '../../../shared/schemas/item.ts';

// Link one device to another. Every dropdown offers only what the shared
// rules allow: devices within reach (same rack, room, or a free cable run),
// free ports on each end, the drops that join the rooms, and the
// terminations of the medium. The same rules run again on submit and on
// the Worker, so the form can never send a link the server would refuse.

interface ConnectFormProps {
  readonly index: ClientIndex;
  readonly connections: readonly Connection[];
  readonly from: Item;
  /** Preselect this port on `from` (the row of the port map that was tapped). */
  readonly fromPort?: number | null | undefined;
  readonly mutation: FormMutation<ConnectionInput>;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const NONE = '';

function candidateKey(candidate: Candidate): string {
  return `${candidate.medium}:${candidate.item.id}`;
}

function candidateLabel(candidate: Candidate): string {
  const where = candidate.place === '' ? '' : ` · ${candidate.place}`;
  return `${candidate.item.name}${where} · ${CONNECTION_MEDIUM_LABELS[candidate.medium]}`;
}

function toPort(value: string): number | null {
  return value === NONE ? null : Number(value);
}

/** The free ports as choices; on a panel, with the side a link this way would use. */
function portOptions(ports: readonly number[], item: Item, viaRun: boolean) {
  const side = isPanel(item.type) ? ` (${PORT_SIDE_LABELS[viaRun ? 'rear' : 'front']})` : '';
  return ports.map((port) => ({ value: String(port), label: `Port ${String(port)}${side}` }));
}

export function ConnectForm({
  index,
  connections,
  from,
  fromPort,
  mutation,
  onSaved,
  onCancel,
}: ConnectFormProps) {
  const candidates = useMemo(
    () => connectionCandidates(index, connections, from.id),
    [index, connections, from.id],
  );
  const [target, setTarget] = useState(NONE);
  const [localPort, setLocalPort] = useState(
    fromPort === null || fromPort === undefined ? NONE : String(fromPort),
  );
  const [otherPort, setOtherPort] = useState(NONE);
  // The breakout leg chosen on each end; blank on a plain port.
  const [localPosition, setLocalPosition] = useState(NONE);
  const [otherPosition, setOtherPosition] = useState(NONE);
  const [dropId, setDropId] = useState(NONE);
  const [termination, setTermination] = useState(NONE);
  const [fiberMode, setFiberMode] = useState<string>(FIBER_MODES[0]);
  const [label, setLabel] = useState('');
  const [cableType, setCableType] = useState(NONE);
  const [color, setColor] = useState(NONE);
  const [length, setLength] = useState('');
  const [lengthUnit, setLengthUnit] = useState<LengthUnit>('ft');
  const [linkStatus, setLinkStatus] = useState<LinkStatus>(DEFAULT_LINK_STATUS);
  const [notes, setNotes] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const { errors, pending, submit } = useSubmit(connectionInputSchema, mutation);
  const dirty = useDirty({
    target,
    localPort,
    otherPort,
    localPosition,
    otherPosition,
    dropId,
    termination,
    fiberMode,
    label,
    cableType,
    color,
    length,
    lengthUnit,
    linkStatus,
    notes,
  });

  const selected = candidates.find((candidate) => candidateKey(candidate) === target);
  const medium = selected?.medium ?? 'cable';
  const wired = medium === 'cable' || medium === 'fiber';
  const viaRun = selected?.reach?.via === 'run';
  const drop =
    selected === undefined || !viaRun
      ? undefined
      : (selected.freeDrops.find((entry) => entry.id === dropId) ?? selected.freeDrops[0]);
  const effectiveDropId = drop?.id ?? null;
  // A run that lands on a numbered port fixes that end of the link, whichever
  // structured end of the run the port sits on.
  const landing =
    drop?.fromNode?.type === 'item' && drop.fromNode.port !== null
      ? drop.fromNode
      : drop?.toNode?.type === 'item' && drop.toNode.port !== null
        ? drop.toNode
        : null;
  const forcedLocal = landing?.id === from.id ? landing.port : null;
  const forcedOther = landing !== null && landing.id === selected?.item.id ? landing.port : null;
  const localPorts =
    wired && portCapacity(from) !== null
      ? freePorts(index, from, connections, effectiveDropId)
      : [];
  const otherPorts =
    wired && selected !== undefined && portCapacity(selected.item) !== null
      ? freePorts(index, selected.item, connections, effectiveDropId)
      : [];
  const terminations = medium === 'fiber' ? FIBER_TERMINATIONS : COPPER_TERMINATIONS;
  const chosenTermination = termination === NONE ? (terminations[0] ?? NONE) : termination;
  const runFiberMode = drop === undefined ? null : fiberModeOf(drop.cableType);

  // The leg (position) each end offers, when the chosen port is a breakout. The
  // side is the one a link this way would use on a panel.
  const panelSide = (item: Item): PortSide | null =>
    isPanel(item.type) ? (effectiveDropId === null ? 'front' : 'rear') : null;
  const chosenLocalPort = forcedLocal ?? toPort(localPort);
  const chosenOtherPort = forcedOther ?? toPort(otherPort);
  const localPositions =
    wired && chosenLocalPort !== null
      ? freePositions(
          index,
          connections,
          from.id,
          chosenLocalPort,
          effectiveDropId,
          panelSide(from),
        )
      : [];
  const otherPositions =
    wired && selected !== undefined && chosenOtherPort !== null
      ? freePositions(
          index,
          connections,
          selected.item.id,
          chosenOtherPort,
          effectiveDropId,
          panelSide(selected.item),
        )
      : [];

  // A link over a run reads its cable off the run, so its own cable fields are
  // not offered; a direct wired link records its own. An AV or control run
  // never travels over a data drop, so it always records its own cable — which
  // is the only way a speaker or HDMI run is written down.
  const ownCable = (wired && !viaRun) || isAvMedium(medium);

  const input = (): ConnectionInput | null => {
    if (selected === undefined) {
      return null;
    }
    const local = forcedLocal ?? toPort(localPort);
    const other = forcedOther ?? toPort(otherPort);
    const parsedLength = length.trim() === '' ? null : Number(length);
    // A leg is sent only when the chosen port is a breakout; a plain port
    // carries a null position, exactly as before.
    const localLeg = wired && localPositions.length > 0 ? toPort(localPosition) : null;
    const otherLeg = wired && otherPositions.length > 0 ? toPort(otherPosition) : null;
    return {
      a: { itemId: from.id, port: wired ? local : null, position: localLeg },
      b: { itemId: selected.item.id, port: wired ? other : null, position: otherLeg },
      medium,
      fiberMode:
        medium === 'fiber' ? (runFiberMode ?? (fiberMode as ConnectionInput['fiberMode'])) : null,
      termination: wired ? (chosenTermination as ConnectionInput['termination']) : null,
      dropId: wired ? effectiveDropId : null,
      ...BLANK_LINK_DETAILS,
      label: label.trim(),
      cableType: ownCable && cableType !== NONE ? (cableType as CableType) : null,
      color: ownCable && color !== NONE ? (color as DropColor) : null,
      lengthValue:
        ownCable && parsedLength !== null && !Number.isNaN(parsedLength) ? parsedLength : null,
      lengthUnit,
      linkStatus,
      notes,
    };
  };

  return (
    <FormFrame
      submitLabel={t('connect_form.link')}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        const value = input();
        if (value === null) {
          setProblem('Choose the device to link to');
          return;
        }
        const reason = validateConnection(index, connections, value);
        setProblem(reason ?? undefined);
        if (reason === null) {
          submit(value, onSaved);
        }
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      <SelectField
        label={t('connect_form.link_to')}
        value={target}
        onChange={(value) => {
          setTarget(value);
          setOtherPort(NONE);
          setOtherPosition(NONE);
          setLocalPosition(NONE);
          setDropId(NONE);
          setTermination(NONE);
          setProblem(undefined);
        }}
        options={[
          {
            value: NONE,
            label: candidates.length === 0 ? 'Nothing within reach' : 'Choose a device',
          },
          ...candidates.map((candidate) => ({
            value: candidateKey(candidate),
            label: candidateLabel(candidate),
          })),
        ]}
        error={problem}
        hint={t('connect_form.devices_in_this_rack_or')}
      />
      {selected !== undefined && viaRun ? (
        <SelectField
          label={t('connect_form.cable_drop')}
          value={drop?.id ?? NONE}
          onChange={setDropId}
          options={selected.freeDrops.map((entry) => ({
            value: entry.id,
            label: `${entry.label} (${CABLE_TYPE_LABELS[entry.cableType]})`,
          }))}
          hint={t('connect_form.the_run_that_carries_this')}
        />
      ) : null}
      {localPorts.length > 0 && forcedLocal === null ? (
        <SelectField
          label={`Port on ${from.name}`}
          value={localPort}
          onChange={(value) => {
            setLocalPort(value);
            setLocalPosition(NONE);
          }}
          options={[
            { value: NONE, label: 'Choose a port' },
            ...portOptions(localPorts, from, effectiveDropId !== null),
          ]}
        />
      ) : null}
      {localPositions.length > 0 ? (
        <SelectField
          label={`Leg on ${from.name} port ${String(chosenLocalPort ?? '')}`}
          value={localPosition}
          onChange={setLocalPosition}
          options={[
            { value: NONE, label: 'Choose a leg' },
            ...localPositions.map((position) => ({
              value: String(position),
              label: `Position ${String(position)}`,
            })),
          ]}
          hint={t('connect_form.which_leg_of_the_breakout')}
        />
      ) : null}
      {selected !== undefined && otherPorts.length > 0 && forcedOther === null ? (
        <SelectField
          label={`Port on ${selected.item.name}`}
          value={otherPort}
          onChange={(value) => {
            setOtherPort(value);
            setOtherPosition(NONE);
          }}
          options={[
            { value: NONE, label: 'Choose a port' },
            ...portOptions(otherPorts, selected.item, effectiveDropId !== null),
          ]}
        />
      ) : null}
      {selected !== undefined && otherPositions.length > 0 ? (
        <SelectField
          label={`Leg on ${selected.item.name} port ${String(chosenOtherPort ?? '')}`}
          value={otherPosition}
          onChange={setOtherPosition}
          options={[
            { value: NONE, label: 'Choose a leg' },
            ...otherPositions.map((position) => ({
              value: String(position),
              label: `Position ${String(position)}`,
            })),
          ]}
          hint={t('connect_form.which_leg_of_the_breakout')}
        />
      ) : null}
      {landing === null ? null : (
        <p>
          {drop?.label ?? ''} {t('connect_form.lands_on_port')} {String(landing.port ?? '')}{' '}
          {t('completeness.of')} {index.items.get(landing.id)?.name ?? ''}.
        </p>
      )}
      {wired && selected !== undefined ? (
        <SelectField
          label={t('connect_form.termination')}
          value={chosenTermination}
          onChange={setTermination}
          options={terminations.map((entry) => ({
            value: entry,
            label: LINK_TERMINATION_LABELS[entry],
          }))}
        />
      ) : null}
      {medium === 'fiber' && selected !== undefined && runFiberMode === null ? (
        <SelectField
          label={t('connect_form.fiber_mode')}
          value={fiberMode}
          onChange={setFiberMode}
          options={FIBER_MODES.map((mode) => ({ value: mode, label: FIBER_MODE_LABELS[mode] }))}
        />
      ) : null}
      {medium === 'mesh' && selected !== undefined ? (
        <p>
          {selected.item.name} {t('connect_form.becomes_the_mesh_parent_of')}
        </p>
      ) : null}
      {isAvMedium(medium) && selected !== undefined ? (
        <p>
          {/* The label leads the sentence, so every one of the seven reads
              ("HDMI takes…", "Speaker wire takes…") without an article. */}
          {`${CONNECTION_MEDIUM_LABELS[medium]} takes no port, termination, or cable run: record the cable it is made of below.`}
        </p>
      ) : null}
      {selected === undefined ? null : (
        <>
          <TextField
            label={t('item_links.label')}
            value={label}
            onChange={setLabel}
            error={errors['label']}
            hint={t('connect_form.a_cable_id_or_circuit')}
          />
          <LinkStatusField value={linkStatus} onChange={setLinkStatus} />
        </>
      )}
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
            cableTypeHint="What this patch cord is; a link over a run takes the run's cable"
          />
        </div>
      ) : null}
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
