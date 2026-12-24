// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { VLAN_TAG_MAX, VLAN_TAG_MIN } from './constants.ts';
import { portSchema, wanSchema, WIRELESS_WLAN_FIELD, WLAN_BROADCAST_FIELD } from './item-types.ts';
import { plural } from './plural.ts';
import type { Connection } from './schemas/connection.ts';
import type { MoveSummary } from './schemas/move.ts';

// The pure parts of moving a subtree: which VLAN tags a device's details name
// and how to clear one; which links survive a move; and the one description of
// a move that the preview shows and the history row keeps.

const portsSchema = z.array(portSchema);
const wansSchema = z.array(wanSchema);
/** How a typed VLAN list is split: "20, 30 40;50". */
const TAG_SEPARATOR = /[\s,;]+/u;
const TAG_JOIN = ', ';

/** The VLAN tags in a typed list, each once, in order; a word that is not a tag is skipped. */
export function tagsInText(text: string): number[] {
  const tags: number[] = [];
  for (const word of text.split(TAG_SEPARATOR)) {
    if (word === '' || !/^\d+$/u.test(word)) {
      continue;
    }
    const tag = Number(word);
    if (tag >= VLAN_TAG_MIN && tag <= VLAN_TAG_MAX && !tags.includes(tag)) {
      tags.push(tag);
    }
  }
  return tags;
}

/** The typed list without one tag, rejoined; '' when nothing is left. */
function textWithoutTag(text: string, tag: number): string {
  return text
    .split(TAG_SEPARATOR)
    .filter((word) => word !== '' && word !== String(tag))
    .join(TAG_JOIN);
}

function ports(details: Readonly<Record<string, unknown>>) {
  const parsed = z.safeParse(portsSchema, details['ports']);
  return parsed.success ? parsed.data : null;
}

function wans(details: Readonly<Record<string, unknown>>) {
  const parsed = z.safeParse(wansSchema, details['wans']);
  return parsed.success ? parsed.data : null;
}

function vlansText(details: Readonly<Record<string, unknown>>): string | null {
  const text = details['vlans'];
  return typeof text === 'string' ? text : null;
}

/**
 * Every VLAN tag a device's details name: each port's access tag and trunk
 * list, each WAN link's tag, and the gateway's VLANs text. Sorted, each once.
 */
export function vlanTagsUsed(details: Readonly<Record<string, unknown>>): number[] {
  const tags = new Set<number>();
  for (const port of ports(details) ?? []) {
    for (const tag of [...tagsInText(port.vlan), ...tagsInText(port.taggedVlans ?? '')]) {
      tags.add(tag);
    }
  }
  for (const wan of wans(details) ?? []) {
    for (const tag of tagsInText(wan.vlan)) {
      tags.add(tag);
    }
  }
  for (const tag of tagsInText(vlansText(details) ?? '')) {
    tags.add(tag);
  }
  return [...tags].toSorted((a, b) => a - b);
}

/** The details with one VLAN tag cleared wherever it is named; everything else untouched. */
export function withoutVlanTag(
  details: Readonly<Record<string, unknown>>,
  tag: number,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...details };
  const portList = ports(details);
  if (portList !== null) {
    next['ports'] = portList.map((port) => ({
      ...port,
      vlan: textWithoutTag(port.vlan, tag),
      ...(port.taggedVlans === undefined
        ? {}
        : { taggedVlans: textWithoutTag(port.taggedVlans, tag) }),
    }));
  }
  const wanList = wans(details);
  if (wanList !== null) {
    next['wans'] = wanList.map((wan) => ({ ...wan, vlan: textWithoutTag(wan.vlan, tag) }));
  }
  const text = vlansText(details);
  if (text !== null) {
    next['vlans'] = textWithoutTag(text, tag);
  }
  return next;
}

const idListSchema = z.array(z.string());

/** The WLAN ids a device's details name: the ones it broadcasts and the one its wireless port joined. */
export function wlanIdsUsed(details: Readonly<Record<string, unknown>>): string[] {
  const broadcast = z.safeParse(idListSchema, details[WLAN_BROADCAST_FIELD]);
  const joined = details[WIRELESS_WLAN_FIELD];
  const ids = [
    ...(broadcast.success ? broadcast.data : []),
    ...(typeof joined === 'string' && joined !== '' ? [joined] : []),
  ];
  return [...new Set(ids)];
}

/** The details with each WLAN id in `map` replaced by its new id; ids not in the map stay. */
export function withWlanIds(
  details: Readonly<Record<string, unknown>>,
  map: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...details };
  const broadcast = z.safeParse(idListSchema, details[WLAN_BROADCAST_FIELD]);
  if (broadcast.success) {
    next[WLAN_BROADCAST_FIELD] = broadcast.data.map((id) => map.get(id) ?? id);
  }
  const joined = details[WIRELESS_WLAN_FIELD];
  if (typeof joined === 'string') {
    next[WIRELESS_WLAN_FIELD] = map.get(joined) ?? joined;
  }
  return next;
}

/** The circuit ids a gateway's WAN links name, each once. */
export function circuitIdsUsed(details: Readonly<Record<string, unknown>>): string[] {
  const ids = (wans(details) ?? []).map((wan) => wan.circuitId ?? '').filter((id) => id !== '');
  return [...new Set(ids)];
}

/** The details with each WAN link's circuit id in `map` replaced by its new id. */
export function withCircuitIds(
  details: Readonly<Record<string, unknown>>,
  map: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const wanList = wans(details);
  if (wanList === null) {
    return { ...details };
  }
  return {
    ...details,
    wans: wanList.map((wan) =>
      wan.circuitId === undefined || wan.circuitId === ''
        ? wan
        : { ...wan, circuitId: map.get(wan.circuitId) ?? wan.circuitId },
    ),
  };
}

/**
 * Which of a client's links survive moving the devices in `inside`: a link
 * with both ends inside travels with them; a link with one end left behind
 * is cut, since a cable, fiber, or mesh link needs both ends within reach
 * (the same rack, room, or joined rooms of one property) — a VPN link needs
 * only two gateways, so it survives a move within the client. Nothing
 * crosses to another client: its links live in the other client's table.
 */
export function linksAfterMove(
  connections: readonly Connection[],
  inside: ReadonlySet<string>,
  crossClient: boolean,
): { readonly cut: Connection[]; readonly carried: Connection[] } {
  const cut: Connection[] = [];
  const carried: Connection[] = [];
  for (const connection of connections) {
    const a = inside.has(connection.a.itemId);
    const b = inside.has(connection.b.itemId);
    if (!a && !b) {
      continue;
    }
    if (a && b) {
      carried.push(connection);
    } else if (crossClient || connection.medium !== 'vpn') {
      cut.push(connection);
    }
  }
  return { cut, carried };
}

/** The lines of a move summary worth saying, in the order the preview shows them; none when nothing changes. */
export function describeMoveEffects(summary: MoveSummary): string[] {
  const lines: string[] = [];
  if (summary.identifier.taken) {
    lines.push(`short ID ${summary.identifier.current} is used there`);
  }
  if (summary.cutLinks.length > 0) {
    lines.push(`${plural(summary.cutLinks.length, 'link', 'links')} removed`);
  }
  if (summary.cableIds.length > 0) {
    lines.push(
      `${plural(summary.cableIds.length, 'cable ID', 'cable IDs')} renumbered (${summary.cableIds
        .map((entry) => `${entry.from} → ${entry.to}`)
        .join(', ')})`,
    );
  }
  const copiedWlans = summary.wlans.filter((wlan) => wlan.copied);
  const matchedWlans = summary.wlans.filter((wlan) => !wlan.copied);
  if (copiedWlans.length > 0) {
    lines.push(
      `${plural(copiedWlans.length, 'wireless network', 'wireless networks')} copied (${copiedWlans
        .map((wlan) => wlan.ssid)
        .join(', ')})`,
    );
  }
  if (matchedWlans.length > 0) {
    lines.push(
      `${plural(matchedWlans.length, 'wireless network', 'wireless networks')} matched by name (${matchedWlans
        .map((wlan) => wlan.ssid)
        .join(', ')})`,
    );
  }
  if (summary.circuits.length > 0) {
    lines.push(
      `${plural(summary.circuits.length, 'circuit', 'circuits')} copied (${summary.circuits.join(', ')})`,
    );
  }
  const { cleared } = summary;
  const counts: readonly [number, string, string][] = [
    [cleared.runEnds, 'run end forgotten', 'run ends forgotten'],
    [cleared.portParents, 'device unhooked from its port', 'devices unhooked from their ports'],
    [cleared.planMarkers, 'plan marker removed', 'plan markers removed'],
    [cleared.outlines, 'room outline unlinked', 'room outlines unlinked'],
    [cleared.pathwayRuns, 'run taken out of a pathway', 'runs taken out of pathways'],
    [cleared.feeds, 'power feed removed', 'power feeds removed'],
    [cleared.relationships, 'relationship removed', 'relationships removed'],
    [cleared.responsibilities, 'responsible contact removed', 'responsible contacts removed'],
    [
      cleared.reservations,
      'address reservation unlinked from its device',
      'address reservations unlinked from their devices',
    ],
    [cleared.supplierContacts, 'vendor contact cleared', 'vendor contacts cleared'],
  ];
  for (const [count, one, many] of counts) {
    if (count > 0) {
      lines.push(plural(count, one, many));
    }
  }
  return lines;
}
