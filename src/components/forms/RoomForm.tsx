// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  ROOM_SPACE_TYPE_LABELS,
  ROOM_SPACE_TYPES,
  type RoomInput,
  roomInputSchema,
} from '../../../shared/schemas/room.ts';
import { useFloors } from '../../api/plan-floors.ts';
import { t } from '../../i18n/index.ts';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { NameAndIdentifierFields, type WithShortId } from '../form/IdentifierField.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

/** The option value that files a room on no floor at all. */
const NO_FLOOR = '';

interface RoomFormProps {
  /** The room being edited; none when adding one. */
  readonly initial?: WithShortId<RoomInput> | undefined;
  /**
   * The property the room belongs to. With it the form offers the property's
   * floors to sit the room on; without it — a caller that does not know the
   * property — the free-text label is all there is to edit.
   */
  readonly propertyId?: string | undefined;
  readonly mutation: FormMutation<RoomInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function RoomForm({
  initial,
  propertyId,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: RoomFormProps) {
  const [identifier, setIdentifier] = useState(initial?.identifier ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [spaceType, setSpaceType] = useState<string>(initial?.spaceType ?? 'interior');
  const [floorId, setFloorId] = useState(initial?.floorId ?? NO_FLOOR);
  const [floor, setFloor] = useState(initial?.floor ?? '');
  const floorsQuery = useFloors(propertyId ?? '');
  const floors = floorsQuery.data?.floors ?? [];
  const frame = useEntityForm(
    roomInputSchema,
    mutation,
    {
      name,
      identifier,
      spaceType: spaceType as RoomInput['spaceType'],
      floorId: floorId === NO_FLOOR ? null : floorId,
      floor,
    },
    onSaved,
  );
  const { errors } = frame;
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <NameAndIdentifierFields
        type="room"
        nameLabel={t('room_form.room_name')}
        name={name}
        onNameChange={setName}
        nameError={errors['name']}
        identifier={identifier}
        onIdentifierChange={setIdentifier}
        identifierError={frame.errors['identifier']}
      />
      <SelectField
        label={t('organization_platform_sections.type')}
        value={spaceType}
        onChange={setSpaceType}
        options={ROOM_SPACE_TYPES.map((type) => ({
          value: type,
          label: ROOM_SPACE_TYPE_LABELS[type],
        }))}
        error={errors['spaceType']}
        hint={t('room_form.an_external_location_is_mounted')}
      />
      {propertyId === undefined ? null : (
        <SelectField
          label={t('room_form.floor')}
          value={floorId}
          onChange={setFloorId}
          options={[
            {
              value: NO_FLOOR,
              label: floors.length === 0 ? 'No floors drawn yet' : 'Not on a floor',
            },
            ...floors.map((entry) => ({ value: entry.id, label: entry.name })),
          ]}
          error={errors['floorId']}
          hint={t('room_form.draw_the_floors_on_the')}
        />
      )}
      {/* The story label rooms carried before floors were a level. It is
          shown while it holds text, so an estate part-way through the move can
          still read and clear it; a room with a floor chosen never needs it. */}
      {floor === '' ? null : (
        <TextField
          label={t('room_form.floor_label')}
          value={floor}
          onChange={setFloor}
          error={errors['floor']}
          hint={t('room_form.the_old_free_text_story')}
        />
      )}
    </FormFrame>
  );
}
