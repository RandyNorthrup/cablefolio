// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  DEFAULT_NAMING_SCHEME,
  formatIdentifier,
  type NamingType,
} from '../../../shared/naming.ts';
import { t } from '../../i18n/index.ts';
import { TextField } from './fields.tsx';

/**
 * What a node's edit form starts from: its own Short ID among the rest. A
 * blank ID asks the Worker for the next one in the parent (the field's hint
 * says so, and migration 0051's trigger does it on an update too), so an edit
 * form that started blank renumbered the node on every save. Requiring the ID
 * in the type makes every caller that edits a node pass it.
 */
export type WithShortId<T> = T & { readonly identifier: string };

/** Every node edits its path segment separately from its human-readable name. */
export function IdentifierField({
  type,
  value,
  onChange,
  error,
}: {
  /** What is being named, for the example the hint gives. */
  readonly type: NamingType;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error?: string | undefined;
}) {
  return (
    <TextField
      label={t('entity_header.short_id')}
      value={value}
      onChange={onChange}
      error={error}
      hint={t('identifier_field.leave_blank_to_generate_the', {
        example: formatIdentifier(DEFAULT_NAMING_SCHEME, type, 1),
      })}
    />
  );
}

/** Shared required name + optional short ID fields for RoomForm and RackForm. */
export function NameAndIdentifierFields({
  type,
  nameLabel,
  name,
  onNameChange,
  nameError,
  identifier,
  onIdentifierChange,
  identifierError,
}: {
  readonly type: NamingType;
  readonly nameLabel: string;
  readonly name: string;
  readonly onNameChange: (value: string) => void;
  readonly nameError?: string | undefined;
  readonly identifier: string;
  readonly onIdentifierChange: (value: string) => void;
  readonly identifierError?: string | undefined;
}) {
  return (
    <>
      <TextField
        label={nameLabel}
        value={name}
        onChange={onNameChange}
        error={nameError}
        required
      />
      <IdentifierField
        type={type}
        value={identifier}
        onChange={onIdentifierChange}
        error={identifierError}
      />
    </>
  );
}
