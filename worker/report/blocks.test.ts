// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { EVERY_SECTION } from '../../shared/report-settings.ts';
import { readZipStored, zipEntryText } from '../../shared/zip.ts';
import { docxDocument } from '../office/docx.ts';
import { reportBlocks } from './blocks.ts';
import { formatGeneratedAt } from './html.ts';
import {
  AT,
  customTypeFixture,
  DANTE_ROUTE,
  first,
  fixture,
  IDS,
  note,
  item,
  recordFixture,
  workOrderFixture,
} from './report-fixture.ts';
import type { DocxBlock } from '../office/docx.ts';

// The Word blocks carry the same facts as the HTML page: the title, the
// glance, each property with its contacts, VLANs, rooms, racks, devices with
// positions and links, drops, notes, and files; the pictures are counted or
// named rather than drawn; and a client's copy carries nothing internal.

/** Every string in the blocks, for containment checks. */
function text(blocks: readonly DocxBlock[]): string {
  return JSON.stringify(blocks);
}

function headings(blocks: readonly DocxBlock[]): string[] {
  return blocks.flatMap((block) => (block.kind === 'heading' ? [block.text] : []));
}

/** A pinned danger note, as the loader would hand it over. */
function pinned(nodeId: string, type: 'rack' | 'drop', body: string) {
  return { ...note(nodeId, type, body, 'Randy'), level: 'danger' as const, pinned: true };
}

describe('reportBlocks', () => {
  it('turns the report into headings, tables, and lists with the same facts', () => {
    const blocks = reportBlocks(fixture());
    expect(blocks[0]).toEqual({ kind: 'heading', level: 1, text: 'Acme <Dental>' });
    const titles = headings(blocks);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Acme <Dental>',
        'Clinic & Lab',
        '<script>alert(1)</script> closet',
        'Under the desk',
        'Cable IDs and labels',
      ]),
    );
    expect(titles.some((title) => title.startsWith('Rack: Rack A'))).toBe(true);
    const all = text(blocks);
    // Contacts, the VLAN table, the device row with its rack position, the link, the drop.
    expect(all).toContain('Dr <Ana> Ruiz (preferred)');
    expect(all).toContain('Cameras <&>');
    expect(all).toContain('"Core switch"');
    expect(all).toContain('CBL-0001');
    expect(all).toContain('Randy: Main & co');
    expect(all).toContain('Files: Switch <manual>, running-config.cfg');
    const links = blocks.find(
      (block) =>
        block.kind === 'list' && block.items.some((item) => item.startsWith('Core switch: ')),
    );
    expect(links).toBeDefined();
    expect(text(links === undefined ? [] : [links])).toContain('Panel');
    // The photo is counted, not embedded; nothing on the page is drawn here.
    expect(all).toContain('1 photo recorded under this property');
    expect(all).not.toContain('base64');
    expect(all).not.toContain('Drawn on the page');
    expect(all).toContain('Rooms');
    expect(all).toContain('Cable used');
    // The moment it was made reads as the page's does, never as the raw timestamp.
    expect(all).toContain(`Generated ${formatGeneratedAt(AT)} by `);
    expect(all).not.toContain(AT);
  });

  it('gives an access point a mounting line rather than a column on every device', () => {
    const blocks = reportBlocks(fixture());
    expect(text(blocks)).toContain('AP-1 mounting: Above the <desk> · 3 m · Omni · Down (ceiling)');
    // The switch has nothing mounted for coverage, so it gets no line.
    expect(text(blocks)).not.toContain('Core switch mounting:');
    // The device table keeps its columns; the line is not one of them.
    const table = blocks.find((block) => block.kind === 'table' && block.header.includes('Device'));
    expect(table?.kind === 'table' ? table.header : []).not.toContain('Mounting');
  });

  it('puts a device’s other MACs in its MAC cell after the main one', () => {
    const input = fixture();
    const property = first(input.properties, 'property');
    const closet = first(property.rooms, 'room');
    const nas = item(IDS.switch, 'server_nas', 'Backup NAS', {
      macAddress: 'aa:bb:cc:00:00:01',
      extraMacs: [{ mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' }],
    });
    const blocks = reportBlocks({
      ...input,
      properties: [
        {
          ...property,
          rooms: [{ ...closet, racks: [{ rack: first(closet.racks, 'rack').rack, items: [nas] }] }],
        },
      ],
    });
    expect(text(blocks)).toContain('aa:bb:cc:00:00:01, aa:bb:cc:00:00:02 (NIC 2)');
    expect(text(reportBlocks(input))).not.toContain('(NIC 2)');
  });

  it('names what is only drawn when the page draws it', () => {
    const blocks = reportBlocks(fixture({ topology: '<svg/>', wiring: '<svg/>' }));
    expect(text(blocks)).toContain(
      'Drawn on the page and in the PDF, not here: the topology map, the wiring map.',
    );
    expect(text(blocks)).not.toContain('<svg/>');
  });

  it('gives a client audience no notes, files, access facts, or inventory', () => {
    const internal = text(reportBlocks(fixture()));
    const client = text(reportBlocks(fixture({ audience: 'client' })));
    expect(client).not.toContain('lockbox');
    expect(client).not.toContain('Main & co');
    expect(client).not.toContain('Files:');
    expect(internal).toContain('lockbox');
    // The facts a client is owed stay.
    expect(client).toContain('Dr <Ana> Ruiz (preferred)');
    expect(client).toContain('Cameras <&>');
    expect(client).toContain('"Core switch"');
  });

  it('gives a client audience a Dante route’s flow without the team’s notes on it', () => {
    const input = fixture({ danteRoutes: new Map([[IDS.property, [DANTE_ROUTE]]]) });
    expect(text(reportBlocks(input))).toContain(
      'Flow: 239.69.1.10 — Installer left the lock PIN at 1234',
    );
    const client = text(reportBlocks({ ...input, audience: 'client' }));
    expect(client).toContain('239.69.1.10');
    expect(client).not.toContain('Installer left');
  });

  it('puts a node’s pinned flags first under its heading, a run’s after its table, never for a client', () => {
    const input = fixture({
      notes: new Map([
        [IDS.rack, [pinned(IDS.rack, 'rack', 'Do not power-cycle')]],
        [IDS.drop, [pinned(IDS.drop, 'drop', 'Asbestos above')]],
      ]),
    });
    const lines = text(reportBlocks(input));
    expect(lines).toContain('Danger flag (Randy): Do not power-cycle');
    expect(lines).toContain('Danger flag (Randy): Asbestos above');
    const rack = lines.indexOf('Rack: Rack A');
    expect(lines.indexOf('Danger flag (Randy): Do not power-cycle')).toBeGreaterThan(rack);
    const client = text(reportBlocks({ ...input, audience: 'client' }));
    expect(client).not.toContain('Danger flag');
  });

  it('carries the branding as paragraphs and leaves out a section turned off', () => {
    const branded = reportBlocks(
      fixture({
        branding: {
          company: 'Acme Networks',
          cover: 'Prepared for the site owner',
          footer: 'Confidential',
          logoDataUri: '',
        },
        sections: { ...EVERY_SECTION, cabling: false },
      }),
    );
    expect(branded[0]).toEqual({ kind: 'paragraph', text: 'Acme Networks', muted: false });
    expect(branded[1]).toEqual({ kind: 'heading', level: 1, text: 'Acme <Dental>' });
    const all = text(branded);
    expect(all).toContain('by Acme Networks');
    expect(all).toContain('Prepared for the site owner');
    expect(branded.at(-1)).toEqual({ kind: 'paragraph', text: 'Confidential', muted: true });
    expect(headings(branded)).not.toContain('Cable IDs and labels');
    expect(headings(reportBlocks(fixture()))).toContain('Cable IDs and labels');
  });

  it('ends a Free plan’s Word report “Made with” the deployment’s name, after its own footer', () => {
    const free = reportBlocks(
      fixture({
        madeWith: true,
        branding: { company: '', cover: '', footer: 'Confidential', logoDataUri: '' },
      }),
    );
    expect(free.at(-2)).toEqual({ kind: 'paragraph', text: 'Confidential', muted: true });
    expect(free.at(-1)).toEqual({
      kind: 'paragraph',
      text: 'Made with Northwind Docs.',
      muted: true,
    });
    expect(text(reportBlocks(fixture()))).not.toContain('Made with');
  });

  it('escapes on the way into the document', () => {
    const entries = readZipStored(docxDocument(reportBlocks(fixture())));
    const document = zipEntryText(entries, 'word/document.xml') ?? '';
    expect(document).toContain('Acme &lt;Dental&gt;');
    expect(document).toContain('Cameras &lt;&amp;&gt;');
    expect(document).not.toContain('<Dental>');
  });
});

describe('reportBlocks: work orders, records, and the copy’s own words', () => {
  it('lists work orders with their lines and records with their kind on the internal copy, nothing for a client', () => {
    const input = fixture({
      banner: 'Shared <copy>',
      workOrders: new Map([
        [
          IDS.property,
          [
            workOrderFixture(),
            {
              ...workOrderFixture({ id: '00000000-0000-4000-8000-0000000000bb', title: 'Bare' }),
              lines: [],
            },
          ],
        ],
      ]),
      records: [recordFixture()],
      customTypes: [customTypeFixture()],
    });
    const internal = reportBlocks(input);
    const all = text(internal);
    // The banner follows the title and the generated line, as on the page.
    expect(internal[2]).toEqual({ kind: 'paragraph', text: 'Shared <copy>', muted: true });
    expect(headings(internal)).toContain('Work orders');
    expect(all).toContain('Fit-out <phase 2> — In progress — 2026-09-20 — Sam — 1 of 3 done');
    expect(all).toContain('["✓","Device","Core switch","Rack it at U10"]');
    expect(all).toContain('["","Cable run","Drop 1",""]');
    expect(all).toContain('Bare — In progress');
    expect(headings(internal)).toContain('Records');
    expect(all).toContain(
      '["SSL certificate","clinic.example <wildcard>","SHA-1 ab:cd","2027-01-31","Auto-renews via <acme>"]',
    );
    const client = text(reportBlocks({ ...input, audience: 'client' }));
    expect(client).not.toContain('Work orders');
    expect(client).not.toContain('Records');
    expect(client).not.toContain('Rack it at U10');
  });

  it('names an external location, a rack’s short ID, and a run’s length only when recorded', () => {
    const base = fixture();
    const property = first(base.properties, 'property');
    const closet = first(property.rooms, 'room');
    const rack = first(closet.racks, 'rack');
    const drop = first(closet.drops, 'drop');
    const input = {
      ...base,
      properties: [
        {
          ...property,
          rooms: [
            {
              ...closet,
              room: { ...closet.room, spaceType: 'external' as const },
              racks: [{ ...rack, rack: { ...rack.rack, identifier: 'RK01', units: null } }],
              drops: [{ ...drop, lengthValue: null }],
            },
            ...property.rooms.slice(1),
          ],
        },
      ],
    };
    const all = text(reportBlocks(input));
    expect(all).toContain('external location');
    expect(all).toContain('Rack: Rack A (RK01)');
    expect(all).not.toContain('50 ft');
  });
});
