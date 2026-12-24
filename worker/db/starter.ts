// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { checklistTemplateInputSchema } from '../../shared/schemas/checklist.ts';
import { itemInputSchema, type Item } from '../../shared/schemas/item.ts';
import { rackInputSchema } from '../../shared/schemas/rack.ts';
import { roomInputSchema } from '../../shared/schemas/room.ts';
import { vlanInputSchema } from '../../shared/schemas/vlan.ts';
import { workOrderInputSchema, type WorkOrder } from '../../shared/schemas/work-order.ts';
import {
  type ChecklistGalleryEntry,
  checklistEntryOf,
  type DeviceSet,
  deviceSetOf,
  type PropertyTemplate,
  type StarterDevice,
  type WorkOrderTemplate,
} from '../../shared/starter-templates.ts';
import { createChecklistTemplate, listChecklistTemplates } from './checklist-templates.ts';
import { type ChecklistActor, type ChecklistSource, createChecklist } from './checklists.ts';
import { createItem, type ItemContainer } from './items.ts';
import { createProperty, type Place } from './properties.ts';
import { createRack } from './racks.ts';
import { createRoom } from './rooms.ts';
import { createVlan } from './vlans.ts';
import { addWorkOrderLine, createWorkOrder } from './work-orders.ts';
import type { Checklist } from '../../shared/schemas/checklist.ts';
import type { Property, PropertyInput } from '../../shared/schemas/property.ts';
import type { Rack } from '../../shared/schemas/rack.ts';
import type { Room } from '../../shared/schemas/room.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';

// The template gallery applied (shared/starter-templates.ts). Each builder
// makes ordinary rows through the ordinary repositories — the same calls Add
// room, Add rack, Add device, the VLAN table, and New checklist make — and
// parses every input through the schema those routes parse, so a template can
// never make a row a person could not. What is made is then edited, moved,
// duplicated, and deleted like anything else; nothing remembers which template
// it came from.
//
// A gallery checklist is copied into the organization's own checklist templates
// the first time it is used (or found there by name, if the organization
// already has one called that), and the list is made from that template, so the
// property's checklist names a template the organization can open. Another
// organization's template of the same name is never found or written. Keeping a
// template is the `checklist_templates` feature: on a plan without it the
// gallery still makes its property, its work order, and their checklist, from
// the gallery's steps (or the organization's own template of that name, when it
// has one), and adds nothing to the organization's templates.

const BLANK_DEVICE = {
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  firmware: '',
  locationNote: '',
  extras: [],
} as const;

/** The input one standard device is saved with, at the status the caller asks. */
function deviceInput(device: StarterDevice, status: 'installed' | 'planned') {
  return z.parse(itemInputSchema, {
    ...BLANK_DEVICE,
    type: device.type,
    name: device.name,
    units: device.units,
    fullDepth: device.fullDepth ?? false,
    details: device.details,
    status,
  });
}

/** Add every device of a set to a rack or a room, in order (a rack stacks them from the top). */
export async function addDeviceSet(
  db: D1Database,
  container: ItemContainer,
  set: DeviceSet,
  status: 'installed' | 'planned',
): Promise<Item[]> {
  const items: Item[] = [];
  for (const device of set.devices) {
    items.push(await createItem(db, container, deviceInput(device, status)));
  }
  return items;
}

/**
 * What a gallery checklist's list is made from: the organization's own template
 * of that name (case aside) when it has one; else, where its plan keeps
 * templates (`keeps`), a copy of the gallery's made in its templates now; else
 * the gallery's steps alone, kept in no template (an empty id).
 */
export async function ensureChecklistTemplate(
  db: D1Database,
  organizationId: string,
  entry: ChecklistGalleryEntry,
  actor: ChecklistActor,
  keeps: boolean,
): Promise<{ template: ChecklistSource; created: boolean }> {
  const wanted = entry.name.toLowerCase();
  const templates = await listChecklistTemplates(db, organizationId);
  const existing = templates.find((template) => template.name.toLowerCase() === wanted);
  if (existing !== undefined) {
    return { template: existing, created: false };
  }
  const input = z.parse(checklistTemplateInputSchema, { name: entry.name, steps: entry.steps });
  if (!keeps) {
    return { template: { id: '', name: input.name, steps: input.steps }, created: false };
  }
  const template = await createChecklistTemplate(db, organizationId, input, {
    userId: actor.userId,
    username: actor.username,
  });
  return { template, created: true };
}

/** What a property made from a template holds, for the reply and the history. */
export interface TemplatedProperty {
  readonly property: Property;
  readonly rooms: readonly Room[];
  readonly rack: Rack;
  readonly devices: readonly Item[];
  readonly vlans: readonly Vlan[];
  readonly checklist: Checklist;
}

/**
 * A new property from a template: the property with the details the person
 * typed, its rooms, the rack in its room holding the template's device set,
 * the VLAN table (tags, names, purposes; subnets left for the site), and the
 * template's checklist.
 */
export async function createPropertyFromTemplate(
  db: D1Database,
  organizationId: string,
  clientId: string,
  template: PropertyTemplate,
  input: PropertyInput,
  place: Place,
  actor: ChecklistActor,
  keepsTemplates: boolean,
): Promise<TemplatedProperty> {
  const property = await createProperty(db, clientId, input, place);
  const rooms: Room[] = [];
  for (const room of template.rooms) {
    rooms.push(
      await createRoom(
        db,
        property.id,
        null,
        z.parse(roomInputSchema, {
          name: room.name,
          floor: '',
          spaceType: room.external === true ? 'external' : 'interior',
        }),
      ),
    );
  }
  const rackRoom = rooms.find((room) => room.name === template.rack.room);
  if (rackRoom === undefined) {
    throw new Error(
      `The ${template.name} template puts its rack in ${template.rack.room}, which it does not make`,
    );
  }
  const rack = await createRack(
    db,
    rackRoom.id,
    z.parse(rackInputSchema, {
      name: template.rack.name,
      depth: '',
      mountType: template.rack.mountType,
      kind: template.rack.kind,
      role: template.rack.role,
      units: template.rack.units,
    }),
  );
  const devices = await addDeviceSet(
    db,
    { rackId: rack.id },
    deviceSetOf(template.rack.deviceSet),
    'installed',
  );
  const vlans: Vlan[] = [];
  for (const vlan of template.vlans) {
    vlans.push(
      await createVlan(
        db,
        clientId,
        property.id,
        z.parse(vlanInputSchema, {
          tag: vlan.tag,
          name: vlan.name,
          subnet: '',
          gateway: '',
          purpose: vlan.purpose,
          notes: '',
          subnet6: '',
          gateway6: '',
          dhcpStart: '',
          dhcpEnd: '',
        }),
      ),
    );
  }
  const entry = checklistEntryOf(template.checklist);
  const { template: steps } = await ensureChecklistTemplate(
    db,
    organizationId,
    entry,
    actor,
    keepsTemplates,
  );
  const checklist = await createChecklist(db, {
    ...actor,
    propertyId: property.id,
    name: entry.name,
    template: steps,
    dueOn: null,
  });
  return { property, rooms, rack, devices, vlans, checklist };
}

/** What a work order made from a template holds. */
export interface TemplatedWorkOrder {
  readonly workOrder: WorkOrder;
  readonly rack: Rack;
  readonly devices: readonly Item[];
  readonly checklist: Checklist;
}

/**
 * A planned job from a template: the template's rack put in `roomId`, its
 * devices added to that rack as planned, its checklist made on the property,
 * and one work order listing every device and the checklist — which Complete
 * then installs and checks off like any other order.
 */
export async function createWorkOrderFromTemplate(
  db: D1Database,
  organizationId: string,
  propertyId: string,
  roomId: string,
  template: WorkOrderTemplate,
  actor: ChecklistActor,
  keepsTemplates: boolean,
): Promise<TemplatedWorkOrder> {
  const rack = await createRack(
    db,
    roomId,
    z.parse(rackInputSchema, {
      name: template.rack.name,
      depth: '',
      mountType: template.rack.mountType,
      kind: template.rack.kind,
      units: template.rack.units,
    }),
  );
  const devices = await addDeviceSet(
    db,
    { rackId: rack.id },
    deviceSetOf(template.deviceSet),
    'planned',
  );
  const entry = checklistEntryOf(template.checklist);
  const { template: steps } = await ensureChecklistTemplate(
    db,
    organizationId,
    entry,
    actor,
    keepsTemplates,
  );
  const checklist = await createChecklist(db, {
    ...actor,
    propertyId,
    name: entry.name,
    template: steps,
    dueOn: null,
  });
  const workOrder = await createWorkOrder(db, {
    ...actor,
    propertyId,
    input: z.parse(workOrderInputSchema, { title: template.title, notes: template.notes }),
  });
  for (const device of devices) {
    await addWorkOrderLine(db, workOrder.id, { kind: 'item', subjectId: device.id, note: '' });
  }
  await addWorkOrderLine(db, workOrder.id, {
    kind: 'checklist',
    subjectId: checklist.id,
    note: '',
  });
  return { workOrder, rack, devices, checklist };
}
