// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { MILLISECONDS_PER_SECOND, SECONDS_PER_DAY } from '../../shared/constants.ts';
import {
  DEMO_DENTAL,
  DEMO_DENTAL_SAMPLE,
  type DemoDevice,
  demoNetwork,
} from '../../shared/demo-estate.ts';
import { articleInputSchema } from '../../shared/schemas/article.ts';
import { cableDropInputSchema } from '../../shared/schemas/cable-drop.ts';
import { cableReadingInputSchema } from '../../shared/schemas/cable-reading.ts';
import { circuitInputSchema } from '../../shared/schemas/circuit.ts';
import { contactInputSchema } from '../../shared/schemas/contact.ts';
import { itemInputSchema, type Item } from '../../shared/schemas/item.ts';
import { propertyInputSchema } from '../../shared/schemas/property.ts';
import { rackInputSchema } from '../../shared/schemas/rack.ts';
import { recordInputSchema } from '../../shared/schemas/record.ts';
import { roomInputSchema } from '../../shared/schemas/room.ts';
import { vlanInputSchema } from '../../shared/schemas/vlan.ts';
import { wlanInputSchema } from '../../shared/schemas/wlan.ts';
import { createArticle } from './articles.ts';
import { createDrop } from './cable-drops.ts';
import { createReading } from './cable-readings.ts';
import { getChecklistTemplateByKey } from './checklist-templates.ts';
import { type ChecklistActor, createChecklist } from './checklists.ts';
import { createCircuit } from './circuits.ts';
import { createClient } from './clients.ts';
import { createContact } from './contacts.ts';
import { createItem, type ItemContainer } from './items.ts';
import { createNote } from './notes.ts';
import { createProperty, NOWHERE } from './properties.ts';
import { createRack } from './racks.ts';
import { createRecord } from './records.ts';
import { createRoom } from './rooms.ts';
import { createVlan } from './vlans.ts';
import { createWlan } from './wlans.ts';
import type { Client } from '../../shared/schemas/client.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { Room } from '../../shared/schemas/room.ts';

// The sample client (migration 0123): a compact copy of the demo estate's
// dental practice (shared/demo-estate.ts) — its people, its clinic with three
// rooms, the five VLANs and two Wi-Fi networks, the fiber circuit, the MDF with
// its panel, core switch, firewall, and UPS, an access point, a printer, and a
// camera out in the rooms, three runs (one passed, one failed, one never
// tested), two records, a runbook past its review date, and the commissioning
// checklist due next week. It is made so a new account sees the app as it looks
// in use — the dashboard, the attention list, the rack, the report — with
// things that need attention on purpose, and is removed again in one action
// (the client and everything under it go to the recycle bin).
//
// Every row is made through the repositories the routes use, every input parsed
// by the schema the route parses, under the account that asked. The client is
// marked `sample`, its name says so, and each organization has at most one
// (0127).

/** What the sample's client is called: the practice's name, saying it is the sample. */
export const SAMPLE_CLIENT_NAME = `${DEMO_DENTAL.client} (sample)`;

const MS_PER_DAY = SECONDS_PER_DAY * MILLISECONDS_PER_SECOND;
const BLANK = { serial: '', macAddress: '', locationNote: '', extras: [] } as const;
const { days } = DEMO_DENTAL_SAMPLE;

/** A calendar day `offset` days from today (negative: past), as 'YYYY-MM-DD'. */
function dayFromNow(offset: number): string {
  return new Date(Date.now() + offset * MS_PER_DAY).toISOString().slice(0, 'YYYY-MM-DD'.length);
}

/** One of the estate's devices, with the details and dates this copy gives it. */
async function device(
  db: D1Database,
  container: ItemContainer,
  identity: DemoDevice,
  extra: Readonly<Record<string, unknown>> = {},
): Promise<Item> {
  return await createItem(
    db,
    container,
    z.parse(itemInputSchema, {
      ...BLANK,
      type: identity.type,
      name: identity.name,
      make: identity.make,
      model: identity.model,
      ipAddress: identity.ip ?? '',
      firmware: identity.firmware ?? '',
      units: identity.units ?? null,
      fullDepth: identity.fullDepth ?? false,
      details: {},
      ...extra,
    }),
  );
}

type SampleRooms = Readonly<Record<keyof typeof DEMO_DENTAL_SAMPLE.rooms, Room>>;
type SampleEnds = Readonly<Record<(typeof DEMO_DENTAL_SAMPLE.runs)[number]['to'], Item>>;

/** The clinic's three rooms, by the key the sample's runs name them with. */
async function clinicRooms(db: D1Database, propertyId: string): Promise<SampleRooms> {
  const room = async (name: string, spaceType: 'interior' | 'external') =>
    await createRoom(
      db,
      propertyId,
      null,
      z.parse(roomInputSchema, { name, floor: '', spaceType }),
    );
  const names = DEMO_DENTAL_SAMPLE.rooms;
  return {
    reception: await room(names.reception, 'interior'),
    serverRoom: await room(names.serverRoom, 'interior'),
    lot: await room(names.lot, 'external'),
  };
}

/** The five VLANs on the clinic's 10.x plan and the two Wi-Fi networks on them. */
async function clinicNetworks(db: D1Database, clientId: string, propertyId: string): Promise<void> {
  const vlanIds = new Map<number, string>();
  for (const spec of DEMO_DENTAL.vlans) {
    const net = demoNetwork(DEMO_DENTAL.site, spec.octet);
    const vlan = await createVlan(
      db,
      clientId,
      propertyId,
      z.parse(vlanInputSchema, {
        tag: spec.tag,
        name: spec.name,
        subnet: `${net}.0/24`,
        gateway: `${net}.1`,
        purpose: spec.purpose,
        notes: '',
        subnet6: '',
        gateway6: '',
        dhcpStart: '',
        dhcpEnd: '',
      }),
    );
    vlanIds.set(spec.tag, vlan.id);
  }
  for (const wlan of [DEMO_DENTAL.wlans.staff, DEMO_DENTAL.wlans.guest]) {
    await createWlan(
      db,
      clientId,
      z.parse(wlanInputSchema, {
        ssid: wlan.ssid,
        security: wlan.security,
        notes: wlan.notes,
        band: '2.4 + 5 GHz',
        vlanId: vlanIds.get(wlan.vlanTag) ?? null,
        hidden: false,
      }),
    );
  }
}

/** The MDF and the devices out in the rooms, by the key the sample's runs name them with. */
async function clinicDevices(
  db: D1Database,
  rooms: SampleRooms,
): Promise<{ panel: Item; ends: SampleEnds }> {
  const { mdf, devices, runLabels } = DEMO_DENTAL;
  const rack = await createRack(
    db,
    rooms.serverRoom.id,
    z.parse(rackInputSchema, {
      name: mdf.name,
      units: mdf.units,
      kind: mdf.kind,
      mountType: mdf.mount,
      depth: mdf.depth,
      role: mdf.role,
    }),
  );
  const inRack = { rackId: rack.id };
  const panel = await device(db, inRack, devices.panel, {
    details: {
      portCount: runLabels.length,
      ports: runLabels.map((label, index) => ({
        number: index + 1,
        label,
        vlan: '',
        connectedTo: '',
        poe: false,
      })),
    },
  });
  await device(db, inRack, devices.coreSwitch, {
    installedOn: dayFromNow(days.coreSwitchInstalled),
    warrantyEnds: dayFromNow(days.coreSwitchWarrantyEnds),
    details: { portCount: 48, poe: true, poeBudgetWatts: 740, managed: true },
  });
  await device(db, inRack, devices.firewall, {
    warrantyEnds: dayFromNow(days.firewallWarrantyEnds),
    details: { portCount: 8, vlans: DEMO_DENTAL.vlans.map((vlan) => vlan.tag).join(', ') },
  });
  await device(db, inRack, devices.ups, {
    warrantyEnds: dayFromNow(days.upsWarrantyEnded),
    details: { va: 1500, outlets: 8, runtimeMinutes: 22 },
  });
  const reception = { roomId: rooms.reception.id };
  const ends: SampleEnds = {
    receptionAp: await device(db, reception, devices.receptionAp, {
      details: { mountLocation: 'Ceiling, center of the waiting area', poe: true },
    }),
    printer: await device(db, reception, devices.printer, {
      details: { printerKind: 'Multifunction', connection: 'Wired' },
    }),
    camera: await device(db, { roomId: rooms.lot.id }, DEMO_DENTAL_SAMPLE.camera, {
      details: { resolution: '4 MP', poe: true },
    }),
  };
  return { panel, ends };
}

/** Three of PP-A1's runs, each to its device, with the reading it got. */
async function clinicRuns(
  db: D1Database,
  rooms: SampleRooms,
  panel: Item,
  ends: SampleEnds,
): Promise<void> {
  const { readings } = DEMO_DENTAL_SAMPLE;
  for (const spec of DEMO_DENTAL_SAMPLE.runs) {
    const drop = await createDrop(
      db,
      rooms[spec.room].id,
      z.parse(cableDropInputSchema, {
        label: DEMO_DENTAL.runLabels[spec.port - 1],
        lengthValue: spec.feet,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: { type: 'item', id: panel.id, port: spec.port },
        toNode: { type: 'item', id: ends[spec.to].id, port: null },
        color: 'blue',
      }),
    );
    if (spec.result !== null) {
      await createReading(
        db,
        drop.id,
        z.parse(cableReadingInputSchema, {
          testedOn: dayFromNow(days.tested),
          result: spec.result,
          wiremap: 'pass',
          lengthValue: spec.feet + readings.slackFeet,
          lengthUnit: 'ft',
          nextDb: readings[spec.result].nextDb,
          attenuationDb: readings[spec.result].attenuationDb,
          tester: 'Certifier CT-2 (sample)',
          notes: readings[spec.result].notes,
        }),
      );
    }
  }
}

/** The clinic: its rooms, networks, MDF, devices, runs, checklist, and a note. */
async function buildClinic(
  db: D1Database,
  organizationId: string,
  client: Client,
  actor: ChecklistActor,
): Promise<Property> {
  const { clinic } = DEMO_DENTAL;
  const property = await createProperty(
    db,
    client.id,
    z.parse(propertyInputSchema, {
      name: clinic.name,
      kind: 'business',
      addressLine1: clinic.address.line1,
      addressLine2: clinic.address.line2,
      city: clinic.address.city,
      region: clinic.address.region,
      postalCode: clinic.address.postalCode,
      ...clinic.access,
    }),
    NOWHERE,
  );
  await createContact(db, 'property', property.id, z.parse(contactInputSchema, clinic.siteContact));
  const rooms = await clinicRooms(db, property.id);
  await clinicNetworks(db, client.id, property.id);
  const { panel, ends } = await clinicDevices(db, rooms);
  await clinicRuns(db, rooms, panel, ends);
  const commissioning = await getChecklistTemplateByKey(db, organizationId, 'commissioning');
  await createChecklist(db, {
    ...actor,
    propertyId: property.id,
    name: commissioning?.name ?? 'Commissioning',
    template: commissioning,
    dueOn: dayFromNow(days.checklistDue),
  });
  await createNote(db, {
    nodeType: 'property',
    nodeId: property.id,
    ...actor,
    body: 'This is the sample client. Look around, change anything, and remove it from the Clients page when you are done.',
    level: 'info',
    pinned: false,
  });
  return property;
}

/**
 * Make the organization's sample client under the account that asked; answers
 * the client and its clinic. Its checklist starts from the organization's own
 * commissioning procedure.
 */
export async function createSampleClient(
  db: D1Database,
  organizationId: string,
  actor: ChecklistActor,
): Promise<{ client: Client; property: Property }> {
  const client = await createClient(
    db,
    organizationId,
    { name: SAMPLE_CLIENT_NAME },
    undefined,
    true,
  );
  for (const person of [DEMO_DENTAL.manager, ...DEMO_DENTAL.contacts]) {
    await createContact(db, 'client', client.id, z.parse(contactInputSchema, person));
  }
  const { circuit } = DEMO_DENTAL;
  await createCircuit(
    db,
    client.id,
    z.parse(circuitInputSchema, {
      provider: circuit.provider,
      reference: circuit.reference,
      bandwidthDownMbps: circuit.down,
      bandwidthUpMbps: circuit.up,
      handoff: circuit.handoff,
      aEnd: 'Carrier point of presence',
      zEnd: circuit.z,
      supportPhone: '555-0142',
      accountNumber: 'ACCT-0000-SAMPLE',
      contractStart: dayFromNow(days.circuitStarted),
      contractEnd: dayFromNow(days.circuitContractEnds),
      notes: 'Sample circuit — not a real service.',
    }),
  );
  await createRecord(
    db,
    client.id,
    z.parse(recordInputSchema, {
      kind: 'domain',
      name: 'brightwater-dental.example',
      expiresOn: dayFromNow(days.domainExpires),
    }),
  );
  await createRecord(
    db,
    client.id,
    z.parse(recordInputSchema, {
      kind: 'ssl_certificate',
      name: 'portal.brightwater-dental.example',
      expiresOn: dayFromNow(days.certificateExpired),
    }),
  );
  await createArticle(
    db,
    client.id,
    null,
    z.parse(articleInputSchema, {
      title: 'Firewall change procedure',
      body: '## Before a change\n\n1. Export the running configuration and attach it to FW-EDGE.\n2. Tell the practice manager the window.\n\n## After\n\n1. Test the guest and staff networks.\n2. Note what changed on the device.',
      reviewBy: dayFromNow(days.runbookReviewWasDue),
    }),
    actor,
  );
  const property = await buildClinic(db, organizationId, client, actor);
  return { client, property };
}
