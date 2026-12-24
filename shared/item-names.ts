// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { itemsIn } from './tree.ts';
import type { ItemType } from './item-types.ts';
import type { RoomTree } from './schemas/responses.ts';

// Generated item names. A device saved without a name is called after its
// type plus the next free number at that property ("AP 1", "AP 2", …). The
// form previews the name the server will use, so both sides share this rule.

export const ITEM_NAME_PREFIX: Readonly<Record<ItemType, string>> = {
  access_point: 'AP',
  router: 'Router',
  firewall: 'Firewall',
  switch: 'Switch',
  camera: 'Camera',
  nvr: 'NVR',
  ups: 'UPS',
  pdu: 'PDU',
  modem_ont: 'Modem',
  media_converter: 'Converter',
  splitter: 'Splitter',
  controller: 'Controller',
  server_nas: 'Server',
  computer: 'Computer',
  laptop: 'Laptop',
  screen: 'Screen',
  printer_3d: '3D printer',
  access_control_panel: 'ACP',
  reader: 'Reader',
  door_strike: 'Strike',
  intrusion_panel: 'Intrusion panel',
  fire_panel: 'Fire panel',
  horn_strobe: 'Horn strobe',
  amplifier: 'Amplifier',
  receiver: 'Receiver',
  projector: 'Projector',
  speaker: 'Speaker',
  keypad: 'Keypad',
  thermostat: 'Thermostat',
  sensor: 'Sensor',
  phone: 'Phone',
  printer: 'Printer',
  wall_patch_panel: 'Wall panel',
  outlet: 'Outlet',
  other: 'Device',
  patch_panel: 'Patch panel',
  blank_panel: 'Blank panel',
  shelf: 'Shelf',
  drawer: 'Drawer',
  cable_manager: 'Cable manager',
  power_strip: 'Power strip',
};

/** A literal string made safe to drop inside a regular expression. */
function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

/**
 * The next generated name for a type, given every item name already used at
 * the property: one more than the highest number carried by a name of the
 * same pattern (case-insensitive), or 1 when there is none.
 */
export function nextItemName(type: ItemType, existingNames: readonly string[]): string {
  const prefix = ITEM_NAME_PREFIX[type];
  const pattern = new RegExp(String.raw`^${escapeRegExp(prefix)}\s+(\d+)$`, 'iu');
  let highest = 0;
  for (const name of existingNames) {
    const match = pattern.exec(name.trim());
    if (match?.[1] !== undefined) {
      highest = Math.max(highest, Number(match[1]));
    }
  }
  return `${prefix} ${String(highest + 1)}`;
}

/** The name for a copy: a generated name gets the next free number, anything else "(copy)". */
export function copyName(type: ItemType, name: string, existingNames: readonly string[]): string {
  const generated = new RegExp(String.raw`^${escapeRegExp(ITEM_NAME_PREFIX[type])}\s+\d+$`, 'iu');
  return generated.test(name.trim()) ? nextItemName(type, existingNames) : `${name} (copy)`;
}

/** Every item name in the given rooms, sub-rooms and racks included, minus one item. */
export function itemNamesIn(rooms: readonly RoomTree[], excludeId?: string): string[] {
  return itemsIn(rooms)
    .filter(({ item }) => item.id !== excludeId)
    .map(({ item }) => item.name);
}
