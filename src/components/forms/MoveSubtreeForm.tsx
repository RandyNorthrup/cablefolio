// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { describeMoveEffects } from '../../../shared/moves.ts';
import {
  DEFAULT_VLAN_MOVE_CHOICE,
  type MoveInput,
  moveInputSchema,
  type MoveKind,
  type MoveSummary,
  VLAN_MOVE_CHOICE_LABELS,
  VLAN_MOVE_CHOICES,
  type VlanMoveChoice,
} from '../../../shared/schemas/move.ts';
import { t } from '../../i18n/index.ts';
import { FormActions, SelectField, TextField } from '../form/fields.tsx';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import editor from './editor.module.css';

// Moving a room to another property or a property to another client: pick the
// destination, read what the move does — the links it cuts, a short ID used
// there, cable IDs renumbered, VLANs the destination lacks with a choice each —
// and then move.

export interface MoveDestination {
  readonly id: string;
  readonly label: string;
}

interface MoveSubtreeFormProps {
  readonly kind: MoveKind;
  /** The other properties (for a room) or clients (for a property), labeled. */
  readonly destinations: readonly MoveDestination[];
  readonly targetId: string | null;
  readonly onTargetChange: (targetId: string | null) => void;
  /** The preview of the chosen destination: absent until it answers. */
  readonly summary: MoveSummary | undefined;
  readonly previewPending: boolean;
  /** Why the preview could not be read, when it could not. */
  readonly previewError: string | null;
  readonly mutation: FormMutation<MoveInput>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

const NONE = '';
const WHAT: Readonly<Record<MoveKind, string>> = { room: 'room', property: 'property' };
const NOWHERE: Readonly<Record<MoveKind, string>> = {
  room: 'There is no other property to move it to.',
  property: 'There is no other client to move it to.',
};

/** The move body for a kind, a destination, and the choices made. */
export function moveInputOf(
  kind: MoveKind,
  targetId: string,
  identifier: string | undefined,
  vlans: Readonly<Record<string, VlanMoveChoice>>,
): MoveInput {
  const choices = {
    ...(identifier === undefined ? {} : { identifier }),
    ...(Object.keys(vlans).length === 0 ? {} : { vlans }),
  };
  return kind === 'room'
    ? { propertyId: targetId, ...choices }
    : { clientId: targetId, ...choices };
}

export function MoveSubtreeForm({
  kind,
  destinations,
  targetId,
  onTargetChange,
  summary,
  previewPending,
  previewError,
  mutation,
  onSaved,
  onCancel,
}: MoveSubtreeFormProps) {
  const [identifier, setIdentifier] = useState<string | null>(null);
  const [vlans, setVlans] = useState<Readonly<Record<string, VlanMoveChoice>>>({});
  const [missing, setMissing] = useState(false);
  const { errors, pending, submit } = useSubmit(moveInputSchema, mutation);

  if (destinations.length === 0) {
    return <p>{NOWHERE[kind]}</p>;
  }
  const effects = summary === undefined ? [] : describeMoveEffects(summary);
  // The ID field appears only when the current one is taken; it starts on the free one offered.
  const identifierValue =
    identifier ?? (summary?.identifier.taken === true ? summary.identifier.suggested : '');
  const ready = summary !== undefined && targetId !== null;

  return (
    <form
      aria-label={`Move ${WHAT[kind]}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) {
          setMissing(true);
          return;
        }
        submit(
          moveInputOf(
            kind,
            targetId,
            summary.identifier.taken ? identifierValue : undefined,
            Object.fromEntries(
              summary.vlans.map((vlan) => [
                String(vlan.tag),
                vlans[String(vlan.tag)] ?? DEFAULT_VLAN_MOVE_CHOICE,
              ]),
            ),
          ),
          onSaved,
        );
      }}
    >
      <SelectField
        label={t('move_item_form.move_to')}
        value={targetId ?? NONE}
        onChange={(value) => {
          onTargetChange(value === NONE ? null : value);
          setIdentifier(null);
          setVlans({});
          setMissing(false);
        }}
        options={[
          { value: NONE, label: 'Choose a destination' },
          ...destinations.map((option) => ({ value: option.id, label: option.label })),
        ]}
        error={missing ? 'Choose where to move it' : undefined}
      />
      {previewPending ? (
        <p role="status">{t('move_subtree_form.working_out_what_the_move')}</p>
      ) : null}
      {previewError === null ? null : <p role="alert">{previewError}</p>}
      {summary === undefined ? null : (
        <div className={editor['wrapper']} role="status">
          {effects.length === 0 ? (
            <p className={editor['empty']}>
              {t('move_subtree_form.nothing_else_changes_everything_below')}
            </p>
          ) : (
            <>
              <p className={editor['empty']}>{t('move_subtree_form.this_move_also')}</p>
              <ul>
                {effects.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
          {summary.cutLinks.length === 0 ? null : (
            <ul aria-label={t('move_subtree_form.links_removed')}>
              {summary.cutLinks.map((link) => (
                <li key={link.id}>{link.description}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {summary?.identifier.taken === true ? (
        <TextField
          label={t('move_subtree_form.short_id_at_the_destination')}
          value={identifierValue}
          onChange={setIdentifier}
          error={errors['identifier']}
          hint={`${summary.identifier.current} is already used there; ${summary.identifier.suggested} is free. Blank lets the scheme number it.`}
        />
      ) : null}
      {summary?.vlans.map((vlan) => {
        const key = String(vlan.tag);
        return (
          <SelectField
            key={key}
            label={`VLAN ${key} (${vlan.name}), which the destination lacks`}
            value={vlans[key] ?? DEFAULT_VLAN_MOVE_CHOICE}
            onChange={(value) => {
              const choice = VLAN_MOVE_CHOICES.find((entry) => entry === value);
              if (choice !== undefined) {
                setVlans((previous) => ({ ...previous, [key]: choice }));
              }
            }}
            options={VLAN_MOVE_CHOICES.map((choice) => ({
              value: choice,
              label: VLAN_MOVE_CHOICE_LABELS[choice],
            }))}
          />
        );
      })}
      <FormActions
        submitLabel={t('move_node.move')}
        pending={pending || !ready}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}
