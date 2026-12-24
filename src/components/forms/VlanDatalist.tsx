// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { vlanLabel } from '../../../shared/vlan.ts';
import type { Vlan } from '../../../shared/schemas/vlan.ts';

// The property's VLAN table offered to a field where a tag is typed: a
// switch port, a WAN link. The field stays a text input — a tag the table
// does not know is still recorded, because the map takes what is really
// installed — and this only puts the known tags within reach, each shown
// with its name.

interface VlanDatalistProps {
  /** The id the input's `list` attribute points at. */
  readonly id: string;
  readonly vlans: readonly Vlan[];
}

export function VlanDatalist({ id, vlans }: VlanDatalistProps) {
  return (
    <datalist id={id}>
      {vlans.map((vlan) => (
        <option key={vlan.id} value={String(vlan.tag)} label={vlanLabel(vlan)} />
      ))}
    </datalist>
  );
}
