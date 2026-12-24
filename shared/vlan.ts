// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { isPortList, ITEM_TYPE_DEFINITIONS, type ItemType } from './item-types.ts';
import { itemsIn, walkProperties } from './tree.ts';
import { isWanList, wanName } from './wan.ts';
import type { Item } from './schemas/item.ts';
import type { PropertyTree } from './schemas/responses.ts';
import type { Vlan } from './schemas/vlan.ts';

// How a client's VLAN table reads, and where a device says a tag. The
// pickers, the ports screen, the report, and the dashboard's "not in the
// table" list all describe a VLAN the same way because they all come here.

/** "20 · Cameras": a tag with the name the client's table gives it. */
export function vlanLabel(vlan: Vlan): string {
  return `${String(vlan.tag)} · ${vlan.name}`;
}

/**
 * Whether the row is one the whole client shares or one property's own. A
 * client-wide VLAN is offered on every property of that client; a property's
 * own is offered only there.
 */
export function isClientVlan(vlan: Pick<Vlan, 'propertyId'>): boolean {
  return vlan.propertyId === null;
}

/** "Client-wide" or the property's name, for the scope cell of the table. */
export function vlanScopeLabel(vlan: Pick<Vlan, 'propertyId'>, propertyName: string): string {
  return isClientVlan(vlan) ? 'Client-wide' : propertyName;
}

/** The subnets of both families, whichever are recorded. */
export function vlanSubnetText(vlan: Pick<Vlan, 'subnet' | 'subnet6'>): string {
  return [vlan.subnet, vlan.subnet6].filter((text) => text !== '').join(' · ');
}

/** The gateways of both families, whichever are recorded. */
export function vlanGatewayText(vlan: Pick<Vlan, 'gateway' | 'gateway6'>): string {
  return [vlan.gateway, vlan.gateway6].filter((text) => text !== '').join(' · ');
}

/**
 * "10.0.10.100 – 10.0.10.200": the DHCP range handed out of this subnet, or ''
 * when neither end is recorded. One end alone is shown as it stands rather than
 * silently completed.
 */
export function vlanDhcpRangeText(vlan: Pick<Vlan, 'dhcpEnd' | 'dhcpStart'>): string {
  if (vlan.dhcpStart === '' && vlan.dhcpEnd === '') {
    return '';
  }
  return `${vlan.dhcpStart} – ${vlan.dhcpEnd}`.trim();
}

/** Tag as typed on a device → the table's name for it, for the pickers and the ports screen. */
export function vlanNamesByTag(vlans: readonly Vlan[]): Map<string, string> {
  return new Map(vlans.map((vlan) => [String(vlan.tag), vlan.name]));
}

/** One place a device carries a tag: what it says, and where it says it. */
export interface VlanUse {
  /** The tag as typed on the device; never blank (untagged is left empty). */
  readonly tag: string;
  /** Where it sits: "port 4", "WAN 2", "Fiber". */
  readonly where: string;
}

/**
 * Every VLAN tag a device carries, in the order its own form lists the
 * fields that hold them (a gateway's WAN links come above its ports). A
 * device type with neither ports nor WAN links carries none.
 */
export function vlanUses(type: ItemType, details: Readonly<Record<string, unknown>>): VlanUse[] {
  const uses: VlanUse[] = [];
  for (const field of ITEM_TYPE_DEFINITIONS[type].fields) {
    const value = details[field.key];
    if (field.kind === 'ports' && isPortList(value)) {
      for (const port of value) {
        if (port.vlan !== '') {
          uses.push({ tag: port.vlan, where: `port ${String(port.number)}` });
        }
      }
    }
    if (field.kind === 'wans' && isWanList(value)) {
      for (const [index, wan] of value.entries()) {
        if (wan.vlan !== '') {
          uses.push({ tag: wan.vlan, where: wanName(wan, index) });
        }
      }
    }
  }
  return uses;
}

/** The numbered ports of a device carrying a VLAN tag, as its native or a tagged one. */
export function portsCarryingVlan(item: Pick<Item, 'details'>, tag: string): number[] {
  const ports = item.details['ports'];
  if (tag === '' || !isPortList(ports)) {
    return [];
  }
  return ports.filter((port) => portCarries(port, tag) !== null).map((port) => port.number);
}

/** A tag on these devices' ports, and how many of the ports carry it. */
interface VlanTally {
  readonly tag: string;
  readonly ports: number;
}

/** Every tag the devices' ports carry, native or tagged, by number: what a drawing of them can light. */
export function vlanTallies(items: readonly Pick<Item, 'details'>[]): VlanTally[] {
  const counts = new Map<string, number>();
  for (const { details } of items) {
    const ports = isPortList(details['ports']) ? details['ports'] : [];
    for (const tag of ports.flatMap((port) => portTags(port))) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([tag, ports]) => ({ tag, ports }))
    .toSorted((one, other) => Number(one.tag) - Number(other.tag));
}

/** One place a VLAN is carried, as the "ports on this VLAN" list shows it. */
export interface VlanPortUse {
  readonly itemId: string;
  readonly itemName: string;
  readonly itemType: ItemType;
  readonly propertyId: string;
  readonly propertyName: string;
  readonly roomName: string;
  /** Where on the device: "port 4", "WAN 2". */
  readonly where: string;
  /** How it is carried: the port's own tag, one of a trunk's tagged tags, or a WAN link. */
  readonly how: 'native' | 'tagged' | 'wan';
}

interface PortTags {
  readonly vlan: string;
  readonly taggedVlans?: string | undefined;
}

/** Every tag a port carries, once each: its native one, then a trunk's tagged ones. */
function portTags(port: PortTags): string[] {
  const tagged = (port.taggedVlans ?? '').split(',').map((entry) => entry.trim());
  return [...new Set([port.vlan, ...tagged])].filter((tag) => tag !== '');
}

/** How a port carries the tag, or null when it does not carry it at all. */
function portCarries(port: PortTags, tag: string): 'native' | 'tagged' | null {
  if (port.vlan === tag) {
    return 'native';
  }
  return portTags(port).includes(tag) ? 'tagged' : null;
}

/**
 * Every port of every device under these properties that carries the tag, as
 * its native VLAN or one of a trunk's tagged ones, and every WAN link that does
 * — the "ports on this VLAN" list. Ordered by property, then device name, then
 * port, so the same client always reads the same way. A blank tag matches
 * nothing: untagged is not a VLAN.
 */
export function portsOnVlan(properties: readonly PropertyTree[], tag: string): VlanPortUse[] {
  if (tag === '') {
    return [];
  }
  const roomNames = new Map<string, string>();
  walkProperties(properties, (room) => {
    roomNames.set(room.room.id, room.room.name);
  });
  const uses: VlanPortUse[] = [];
  for (const property of properties) {
    for (const placed of itemsIn(property.rooms, property.property.id)) {
      const common = {
        itemId: placed.item.id,
        itemName: placed.item.name,
        itemType: placed.item.type,
        propertyId: property.property.id,
        propertyName: property.property.name,
        roomName: roomNames.get(placed.roomId) ?? '',
      };
      const ports = placed.item.details['ports'];
      if (isPortList(ports)) {
        for (const port of ports) {
          const how = portCarries(port, tag);
          if (how !== null) {
            uses.push({ ...common, where: `port ${String(port.number)}`, how });
          }
        }
      }
      const wans = placed.item.details['wans'];
      if (isWanList(wans)) {
        for (const [index, wan] of wans.entries()) {
          if (wan.vlan === tag) {
            uses.push({ ...common, where: wanName(wan, index), how: 'wan' });
          }
        }
      }
    }
  }
  return uses.toSorted(
    (a, b) =>
      a.propertyName.localeCompare(b.propertyName) ||
      a.itemName.localeCompare(b.itemName) ||
      a.where.localeCompare(b.where, undefined, { numeric: true }),
  );
}

/**
 * "VLAN 30 on port 4, not in the table" for the first tag the device
 * carries that the property's table does not list; null when every tag it
 * carries is known (and when it carries none).
 */
export function unknownVlanUse(
  type: ItemType,
  details: Readonly<Record<string, unknown>>,
  known: ReadonlySet<string>,
): string | null {
  const use = vlanUses(type, details).find((entry) => !known.has(entry.tag));
  return use === undefined ? null : `VLAN ${use.tag} on ${use.where}, not in the table`;
}
