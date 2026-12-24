// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { DEMO_DENTAL, demoNetwork } from './demo-estate.ts';
import { checklistTemplateInputSchema } from './schemas/checklist.ts';
import { itemInputSchema } from './schemas/item.ts';
import {
  CHECKLIST_GALLERY,
  CHECKLIST_GALLERY_KEYS,
  checklistEntryOf,
  DEVICE_SET_KEYS,
  DEVICE_SETS,
  deviceSetOf,
  deviceSetUnits,
  PROPERTY_TEMPLATE_KEYS,
  PROPERTY_TEMPLATES,
  WORK_ORDER_TEMPLATE_KEYS,
  WORK_ORDER_TEMPLATES,
} from './starter-templates.ts';

// The template gallery holds only what the app would accept from a person:
// every device and every checklist parses through the schema its route uses,
// every reference names a real entry, and every rack holds its device set.

const BLANK = {
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  locationNote: '',
  extras: [],
};

describe('the template gallery', () => {
  it('lists each kind once per key, in the order of its keys', () => {
    expect(DEVICE_SETS.map((set) => set.key)).toEqual([...DEVICE_SET_KEYS]);
    expect(CHECKLIST_GALLERY.map((entry) => entry.key)).toEqual([...CHECKLIST_GALLERY_KEYS]);
    expect(WORK_ORDER_TEMPLATES.map((entry) => entry.key)).toEqual([...WORK_ORDER_TEMPLATE_KEYS]);
    expect(PROPERTY_TEMPLATES.map((entry) => entry.key)).toEqual([...PROPERTY_TEMPLATE_KEYS]);
  });

  it('holds devices a person could add, with no make, model, address, or serial invented', () => {
    for (const set of DEVICE_SETS) {
      for (const device of set.devices) {
        const parsed = z.safeParse(itemInputSchema, {
          ...BLANK,
          type: device.type,
          name: device.name,
          units: device.units,
          fullDepth: device.fullDepth ?? false,
          details: device.details,
        });
        expect({ device: `${set.name}: ${device.name}`, ok: parsed.success }).toEqual({
          device: `${set.name}: ${device.name}`,
          ok: true,
        });
      }
      expect(new Set(set.devices.map((device) => device.name)).size).toBe(set.devices.length);
    }
  });

  it('holds checklist templates a manager could save', () => {
    for (const entry of CHECKLIST_GALLERY) {
      const parsed = z.safeParse(checklistTemplateInputSchema, {
        name: entry.name,
        steps: entry.steps,
      });
      expect({ template: entry.name, ok: parsed.success }).toEqual({
        template: entry.name,
        ok: true,
      });
    }
  });

  it('points every template at real entries, and every rack holds its set', () => {
    for (const template of PROPERTY_TEMPLATES) {
      expect(template.rooms.map((room) => room.name)).toContain(template.rack.room);
      const set = deviceSetOf(template.rack.deviceSet);
      expect(deviceSetUnits(set)).toBeLessThanOrEqual(template.rack.units);
      expect(checklistEntryOf(template.checklist).key).toBe(template.checklist);
      expect(new Set(template.vlans.map((vlan) => vlan.tag)).size).toBe(template.vlans.length);
    }
    for (const template of WORK_ORDER_TEMPLATES) {
      expect(deviceSetUnits(deviceSetOf(template.deviceSet))).toBeLessThanOrEqual(
        template.rack.units,
      );
      expect(checklistEntryOf(template.checklist).key).toBe(template.checklist);
    }
  });

  it('counts a set’s rack units as the rack draws them', () => {
    expect(deviceSetUnits(deviceSetOf('small-office-rack'))).toBe(7);
    expect(deviceSetUnits(deviceSetOf('home-network'))).toBe(3);
  });
});

describe('the demo practice', () => {
  it('writes a VLAN’s network on the clinic’s 10.x plan', () => {
    expect(demoNetwork(DEMO_DENTAL.site, 30)).toBe('10.20.30');
  });
});
