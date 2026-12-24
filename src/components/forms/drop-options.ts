// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CABLE_TYPE_LABELS,
  CABLE_TYPES,
  DROP_COLOR_LABELS,
  DROP_COLORS,
  DROP_STATUS_LABELS,
  DROP_STATUSES,
  LENGTH_UNITS,
  TERMINATION_TYPE_LABELS,
  TERMINATION_TYPES,
} from '../../../shared/cable.ts';
import type { PropertyNodeOption } from './property-nodes.ts';

// The choices a run form offers, built once for the single-run form and the
// batch form so the two lists never drift apart.

interface Option {
  readonly value: string;
  readonly label: string;
}

/** The blank choice of an optional select: no origin, no color. */
export const NO_CHOICE = '';

export const CABLE_TYPE_OPTIONS: readonly Option[] = CABLE_TYPES.map((type) => ({
  value: type,
  label: CABLE_TYPE_LABELS[type],
}));

export const TERMINATION_OPTIONS: readonly Option[] = TERMINATION_TYPES.map((type) => ({
  value: type,
  label: TERMINATION_TYPE_LABELS[type],
}));

export const LENGTH_UNIT_OPTIONS: readonly Option[] = LENGTH_UNITS.map((unit) => ({
  value: unit,
  label: unit === 'ft' ? 'Feet' : 'Meters',
}));

export const DROP_STATUS_OPTIONS: readonly Option[] = DROP_STATUSES.map((entry) => ({
  value: entry,
  label: DROP_STATUS_LABELS[entry],
}));

/** The map colors, the default (blue) first. */
export const DROP_COLOR_OPTIONS: readonly Option[] = [
  { value: NO_CHOICE, label: 'Default (blue)' },
  ...DROP_COLORS.map((entry) => ({ value: entry, label: DROP_COLOR_LABELS[entry] })),
];

/** The nodes a run may start from or land on, "Not linked" first. */
export function nodeOptions(nodes: readonly PropertyNodeOption[]): Option[] {
  return [
    { value: NO_CHOICE, label: 'Not linked' },
    ...nodes.map((option) => ({ value: `${option.type}:${option.id}`, label: option.label })),
  ];
}
