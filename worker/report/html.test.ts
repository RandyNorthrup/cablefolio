// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { EVERY_SECTION } from '../../shared/report-settings.ts';
import { FLOOR_PLAN_SCREEN_SCALE } from './drawings.ts';
import { escapeHtml } from './escape.ts';
import {
  buildReportHtml,
  formatGeneratedAt,
  type ReportChecklist,
  type ReportInput,
  type ReportPhoto,
} from './html.ts';
import {
  AT,
  customTypeFixture,
  DANTE_ROUTE,
  DEEP_ROOMS,
  first,
  fixture,
  IDS,
  item,
  note,
  recordFixture,
  room,
  workOrderFixture,
} from './report-fixture.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { ChecklistItem } from '../../shared/schemas/checklist.ts';
import type { Signoff } from '../../shared/schemas/signoff.ts';

/**
 * The page's words as a reader sees them: a date or an ID held on one line
 * on a screen (`escapeKeepingWords`) is in a span of its own in the markup.
 */
function wordsOf(html: string): string {
  return html.replaceAll(/<span class="nobr">([^<]*)<\/span>/gu, '$1');
}

/** A step of a checklist, open unless `doneBy` names who checked it. */
function step(
  id: string,
  text: string,
  doneBy: { username: string; displayName: string; at: string } | null = null,
  note = '',
): ChecklistItem {
  return {
    id,
    checklistId: 'cl',
    position: 0,
    text,
    done: doneBy !== null,
    na: false,
    doneBy: doneBy === null ? null : IDS.client,
    doneByUsername: doneBy?.username ?? '',
    doneByDisplayName: doneBy?.displayName ?? '',
    doneAt: doneBy?.at ?? null,
    note,
    requiresPhoto: false,
    allowNa: false,
    answerKind: 'none',
    unit: '',
    hint: '',
    answer: '',
    photoId: null,
    createdAt: AT,
  };
}

/** A commissioning list on the fixture property with one step checked and noted. */
function commissioning(overrides: Partial<ReportChecklist['checklist']> = {}): ReportChecklist {
  return {
    checklist: {
      id: 'cl',
      propertyId: IDS.property,
      name: 'Commissioning <phase 1>',
      template: 'c0ffee00-0094-4000-8000-000000000001',
      templateName: 'Commissioning',
      userId: IDS.client,
      username: 'randy',
      displayName: 'Randy N',
      createdAt: AT,
      updatedAt: AT,
      completedAt: null,
      dueOn: null,
      ...overrides,
    },
    items: [
      step(
        's1',
        'Label every run & test it',
        { username: 'sam', displayName: '', at: '2026-09-03T10:30:00.000Z' },
        'Runs 1–12 "OK"',
      ),
      step('s2', 'Photograph the rack'),
    ],
  };
}

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters and nothing else', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
    expect(escapeHtml('plain — text ✓')).toBe('plain — text ✓');
  });
});

describe('formatGeneratedAt', () => {
  it('shows the date and minute in UTC, and leaves anything unexpected alone', () => {
    expect(formatGeneratedAt('2026-09-03T03:53:58.294Z')).toBe('2026-09-03 03:53 UTC');
    expect(formatGeneratedAt('yesterday')).toBe('yesterday');
  });
});

describe('buildReportHtml', () => {
  it('escapes every piece of user text, including a script tag in a room name', () => {
    const html = buildReportHtml(fixture());
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; closet');
    expect(html).toContain('Acme &lt;Dental&gt;');
    expect(html).toContain('Main &amp; co');
    expect(html).toContain('Ceiling &lt;tile&gt;');
    expect(html).toContain('alt="Front &quot;view&quot;"');
  });

  it('lists each node’s notes log oldest first with the author and time, escaped, and none when empty', () => {
    const html = wordsOf(buildReportHtml(fixture()));
    // The client's note sits in the header; the author's display name wins over the username.
    expect(html).toContain(
      '<ul class="notes"><li><span class="by">Randy · 2026-09-02 00:00 UTC</span>Main &amp; co</li></ul>',
    );
    // An imported note has no author and reads as an earlier note; the newer one follows it.
    const room = html.indexOf('closet <span class="meta">(floor 2)</span></h3>');
    const imported = html.indexOf(
      '<li><span class="by">earlier note · 2026-09-02 00:00 UTC</span>Key in &quot;lockbox&quot;</li>',
    );
    const later = html.indexOf(
      '<li><span class="by">sam · 2026-09-03 10:30 UTC</span>Moved the key\nto the desk</li>',
    );
    expect(room).toBeGreaterThan(0);
    expect(imported).toBeGreaterThan(room);
    expect(later).toBeGreaterThan(imported);
    // A drop's notes sit in its table cell, after its files.
    expect(html).toContain('(Test result)</p><ul class="notes"><li><span class="by">Randy · ');
    expect(html).toContain('Blue jacket</li></ul></td>');
    // Nodes without notes get no log at all.
    expect(html).not.toContain('Rack A</h4><ul class="notes">');
    const bare = buildReportHtml(fixture({ notes: new Map() }));
    expect(bare).not.toContain('class="notes"');
  });

  it('prints a node’s pinned flags first under its heading, most serious first, and never for a client', () => {
    const flagged = (body: string, level: 'info' | 'warning' | 'danger', at = AT) => ({
      ...note(IDS.rack, 'rack', body, 'Randy', at),
      id: `${IDS.rack}-${level}`,
      level,
      pinned: true,
    });
    const input = fixture({
      notes: new Map([
        [
          IDS.rack,
          [
            flagged('Call <the> office', 'info'),
            flagged('Do not power-cycle', 'danger', '2026-09-01T00:00:00.000Z'),
            note(IDS.rack, 'rack', 'Just a note', 'sam'),
          ],
        ],
      ]),
    });
    const html = buildReportHtml(input);
    const heading = html.indexOf('>Rack: Rack A');
    const list = html.indexOf('<ul class="flags" aria-label="Flags">', heading);
    expect(heading).toBeGreaterThan(0);
    // The flags come straight after the heading, before the notes log.
    expect(html.slice(heading, list)).not.toContain('<ul class="notes">');
    const danger = html.indexOf('<li class="danger"><span class="by">Danger flag · Randy', list);
    const info = html.indexOf('<li class="info"><span class="by">Info flag · Randy', list);
    expect(danger).toBeGreaterThan(list);
    expect(info).toBeGreaterThan(danger);
    expect(html).toContain('Call &lt;the&gt; office</li>');
    // An unpinned note is in the log only.
    expect(html.indexOf('Just a note')).toBeGreaterThan(info);
    expect(html.slice(list, html.indexOf('</ul>', list))).not.toContain('Just a note');
    expect(buildReportHtml({ ...input, audience: 'client' })).not.toContain('class="flags"');
    expect(buildReportHtml(fixture())).not.toContain('class="flags"');
  });

  it('prints each property’s checklists with the check, who, when, and note per step, escaped', () => {
    const html = buildReportHtml(
      fixture({ checklists: new Map([[IDS.property, [commissioning()]]]) }),
    );
    // The section sits under the property's glance, named and described.
    const glance = html.indexOf('This property at a glance');
    const heading = html.indexOf('<h3>Checklists</h3>');
    expect(heading).toBeGreaterThan(glance);
    expect(wordsOf(html)).toContain(
      '<h4>Commissioning &lt;phase 1&gt; <span class="meta">(Commissioning · 1 of 2 done · made by Randy N 2026-09-02 00:00 UTC)</span></h4>',
    );
    expect(html).toContain(
      '<thead><tr><th class="tick">Done</th><th>Step</th><th>Answer</th><th>Photo</th><th>By</th><th>When</th><th>Note</th></tr></thead>',
    );
    // A checked step: the mark, whoever checked it (username when no display name), when, and the note.
    expect(html).toContain(
      '<tr><td class="tick" data-label="Done">✓</td><td data-label="Step">Label every run &amp; test it</td><td data-label="Answer"></td><td data-label="Photo"></td><td data-label="By">sam</td><td data-label="When"><span class="nobr">2026-09-03</span> 10:30 UTC</td><td data-label="Note">Runs 1–12 &quot;OK&quot;</td></tr>',
    );
    // An open step: nothing in the check, answer, photo, by, when, or note cells.
    expect(html).toContain(
      '<tr><td class="tick" data-label="Done"></td><td data-label="Step">Photograph the rack</td><td data-label="Answer"></td><td data-label="Photo"></td><td data-label="By"></td><td data-label="When"></td><td data-label="Note"></td></tr>',
    );
    expect(html).not.toContain('<phase 1>');
  });

  it('prints a step’s answer, an N/A, and the step’s photo, escaped', () => {
    const list = commissioning();
    const [ticked, open] = list.items;
    if (ticked === undefined || open === undefined) {
      throw new Error('the fixture list has two steps');
    }
    const answered: ReportChecklist = {
      ...list,
      items: [
        { ...ticked, answerKind: 'number', unit: 'min', answer: '42' },
        { ...open, done: true, na: true, doneByUsername: 'sam', doneAt: AT },
        {
          ...open,
          id: 's3',
          text: 'Photograph the <rack>',
          requiresPhoto: true,
          photoId: '00000000-0000-4000-8000-0000000000aa',
        },
      ],
    };
    const html = buildReportHtml(
      fixture({
        checklists: new Map([[IDS.property, [answered]]]),
        stepPhotos: new Map([
          [
            's3',
            {
              caption: 'Rack',
              takenAt: null,
              point: null,
              dataUri: 'data:image/jpeg;base64,BBBB',
              width: 320,
              height: 240,
            },
          ],
        ]),
      }),
    );
    expect(html).toContain(
      '<td data-label="Step">Label every run &amp; test it</td><td data-label="Answer">42 min</td>',
    );
    expect(html).toContain(
      '<tr><td class="tick" data-label="Done"><span class="na">N/A</span></td><td data-label="Step">Photograph the rack</td>',
    );
    expect(html).toContain(
      '<img class="step-photo" src="data:image/jpeg;base64,BBBB" alt="Taken for: Photograph the &lt;rack&gt;" width="320" height="240">',
    );
    // One of the two steps that apply is checked; the third was set aside.
    expect(html).toContain('(Commissioning · 1 of 2 done · 1 N/A · made by');
    // A step whose photo is not in the map prints no image.
    const without = buildReportHtml(fixture({ checklists: new Map([[IDS.property, [answered]]]) }));
    expect(without).not.toContain('class="step-photo"');
  });

  it('prints a checklist’s and a work order’s customer sign-off with the signature, and what was re-opened', () => {
    const base: Signoff = {
      id: 'so1',
      checklistId: 'cl',
      workOrderId: null,
      signerName: 'Ana <Ruiz>',
      signerRole: 'Site manager',
      method: 'drawn',
      contentType: 'image/png',
      width: 900,
      height: 300,
      signedAt: '2026-09-05T14:05:00.000Z',
      userId: IDS.client,
      username: 'randy',
      displayName: 'Randy N',
      reopenedAt: null,
      reopenedBy: null,
      reopenedByUsername: '',
      reopenedByDisplayName: '',
      reopenReason: '',
    };
    const order = workOrderFixture();
    const html = buildReportHtml(
      fixture({
        checklists: new Map([[IDS.property, [commissioning()]]]),
        workOrders: new Map([[IDS.property, [order]]]),
        signoffs: new Map([
          [
            'cl',
            [
              { signoff: base, dataUri: 'data:image/png;base64,CCCC' },
              {
                signoff: {
                  ...base,
                  id: 'so0',
                  method: 'typed',
                  contentType: null,
                  signerName: 'Ben',
                  signerRole: '',
                  signedAt: '2026-09-03T10:00:00.000Z',
                  reopenedAt: '2026-09-04T09:00:00.000Z',
                  reopenedByUsername: 'sam',
                  reopenedByDisplayName: '',
                  reopenReason: 'Missed <one> AP',
                },
                dataUri: '',
              },
            ],
          ],
          [
            order.workOrder.id,
            [{ signoff: { ...base, method: 'typed', contentType: null }, dataUri: '' }],
          ],
        ]),
      }),
    );
    expect(html).toContain(
      '<img class="signature" src="data:image/png;base64,CCCC" alt="Signature of Ana &lt;Ruiz&gt;" width="900" height="300">',
    );
    expect(wordsOf(html)).toContain(
      'Signed by hand: Ana &lt;Ruiz&gt;, Site manager · 2026-09-05 14:05 UTC · captured by Randy N',
    );
    expect(wordsOf(html)).toContain(
      '<li>Signed by typing their name: Ben · 2026-09-03 10:00 UTC · captured by Randy N — re-opened by sam 2026-09-04 09:00 UTC: Missed &lt;one&gt; AP</li>',
    );
    // A typed signature prints the name as the signature, under the work order.
    const orderAt = html.indexOf('Fit-out &lt;phase 2&gt;');
    expect(html.indexOf('<p class="typed">Ana &lt;Ruiz&gt;</p>', orderAt)).toBeGreaterThan(orderAt);
    expect(html).not.toContain('<Ruiz>');
    // Nothing signed prints no sign-off at all.
    const unsigned = buildReportHtml(
      fixture({ checklists: new Map([[IDS.property, [commissioning()]]]) }),
    );
    expect(unsigned).not.toContain('Customer sign-off');
  });

  it('puts a QR code to the live record beside every room, rack, and device heading, and none without an origin', () => {
    const html = buildReportHtml(fixture({ qrOrigin: 'https://map.example.test' }));
    // Two rooms, one rack, and three devices in the fixture: one code each.
    expect(html.match(/<svg class="qr" /gu)?.length ?? 0).toBe(6);
    expect(html).toMatch(
      /<section><div class="node-head"><h4>Rack: Rack A.*?<\/h4><svg class="qr" [^>]*aria-label="QR code to open Rack A"/u,
    );
    expect(html).toMatch(
      /<article class="item"><div class="node-head"><h\d>.*?Core switch.*?<\/h\d><svg class="qr" [^>]*aria-label="QR code to open Core switch"/u,
    );
    // A room's name is escaped in the code's name as everywhere else.
    expect(html).toContain(
      'aria-label="QR code to open &lt;script&gt;alert(1)&lt;/script&gt; closet"',
    );
    expect(html).not.toContain('open <script>');
    // A copy with no origin (a share link, a portal account) carries none.
    expect(buildReportHtml(fixture())).not.toContain('class="qr"');
    expect(buildReportHtml(fixture({ qrOrigin: '' }))).not.toContain('class="qr"');
  });

  it('puts each property’s documentation score and its gaps on the cover, escaped', () => {
    const named = fixture();
    const property = named.properties[0]?.property;
    if (property === undefined) {
      throw new Error('the fixture has a property');
    }
    const html = buildReportHtml(
      fixture({
        completeness: new Map([
          [
            property.id,
            {
              percent: 72,
              checks: [
                { key: 'address', done: 1, total: 1, missing: [] },
                { key: 'deviceSerial', done: 9, total: 12, missing: [] },
                { key: 'contacts', done: 0, total: 1, missing: [] },
              ],
            },
          ],
        ]),
      }),
    );
    const cover = html.slice(0, html.indexOf('</header>'));
    expect(cover).toContain(
      '<section class="completeness" aria-label="Documentation completeness"><p><strong>Clinic &amp; Lab: 72% documented</strong></p><ul><li>Devices without a serial: 3 of 12</li><li>No contact</li></ul></section>',
    );
    expect(cover).not.toContain('No street address');
    // Without a score (a client's copy never loads one), the cover says nothing of it.
    expect(buildReportHtml(fixture())).not.toContain('class="completeness"');
  });

  it('says when a checklist is complete, when it has no steps, and nothing when a property has none', () => {
    const complete = commissioning({
      completedAt: '2026-09-04T08:00:00.000Z',
      template: '',
      templateName: '',
    });
    const empty: ReportChecklist = {
      checklist: { ...complete.checklist, id: 'cl2', name: 'Punch list', completedAt: null },
      items: [],
    };
    const html = buildReportHtml(
      fixture({ checklists: new Map([[IDS.property, [complete, empty]]]) }),
    );
    expect(wordsOf(html)).toContain('(Custom · Complete 2026-09-04 08:00 UTC · made by Randy N');
    expect(html).toContain('<h4>Punch list <span class="meta">(Custom · No steps yet · made by');
    expect(html).toContain('No steps written yet.');
    // Lists keep the order they were given.
    expect(html.indexOf('Commissioning &lt;phase 1&gt;')).toBeLessThan(html.indexOf('Punch list'));
    const none = buildReportHtml(fixture());
    expect(none).not.toContain('Checklists');
    expect(none).not.toContain('class="checklist"');
    // A list on some other property is not printed under this one.
    const elsewhere = buildReportHtml(
      fixture({ checklists: new Map([['other-property', [commissioning()]]]) }),
    );
    expect(elsewhere).not.toContain('Checklists');
  });

  it('tables the client’s and each property’s contacts, escaped, the preferred one marked, and none when empty', () => {
    const html = buildReportHtml(fixture());
    // The client's contacts sit in the header, before its notes.
    const header = html.indexOf('</header>');
    const clientTable = html.indexOf(
      '<p class="meta">Contacts</p><div class="scroll"><table class="stack contacts"><colgroup><col style="width: 28%"><col style="width: 24%"><col style="width: 18%"><col style="width: 30%"></colgroup><thead><tr><th>Name</th><th>Role</th><th>Phone</th><th>Email</th></tr></thead><tbody><tr><td data-label="Name">Dr &lt;Ana&gt; Ruiz <span class="meta">(preferred)</span></td><td data-label="Role">Owner</td><td data-label="Phone"></td><td data-label="Email"></td></tr></tbody></table></div>',
    );
    expect(clientTable).toBeGreaterThan(0);
    expect(clientTable).toBeLessThan(header);
    expect(clientTable).toBeLessThan(html.indexOf('Main &amp; co'));
    // The property's follow its heading, in the order given (the preferred one first is the loader's job).
    const property = html.indexOf('<h2>Clinic &amp; Lab</h2>');
    const front = html.indexOf(
      '<tr><td data-label="Name">Front desk</td><td data-label="Role"></td><td data-label="Phone"><span class="nobr">555-0100</span></td><td data-label="Email"></td></tr>',
    );
    expect(front).toBeGreaterThan(property);
    expect(html).toContain(
      '<tr><td data-label="Name">Sam Lee <span class="meta">(preferred)</span></td><td data-label="Role">Office manager</td><td data-label="Phone"></td><td data-label="Email">sam@x.test</td></tr>',
    );
    // A report with no contacts has no contacts table anywhere.
    expect(buildReportHtml(fixture({ contacts: new Map() }))).not.toContain('contacts"><colgroup>');
  });

  it('lists a property’s access facts in the clear, blanks left out, and no access block without any', () => {
    const html = buildReportHtml(fixture());
    expect(html).toContain(
      '<p class="meta">Access</p><dl class="facts prose"><div><dt>Parking</dt><dd>Lot behind the &lt;lab&gt;</dd></div><div><dt>Hours</dt><dd>Weekdays 8–5</dd></div></dl>',
    );
    expect(html).not.toContain('<dt>How to get in</dt>');
    const input = fixture();
    const property = input.properties[0];
    if (property === undefined) {
      throw new Error('fixture has a property');
    }
    const bare = buildReportHtml({
      ...input,
      properties: [
        { ...property, property: { ...property.property, parking: '', entry: '', hours: '' } },
      ],
    });
    expect(bare).not.toContain('<p class="meta">Access</p>');
    const entryOnly = buildReportHtml({
      ...input,
      properties: [
        {
          ...property,
          property: {
            ...property.property,
            parking: '',
            entry: 'Side door, ring twice',
            hours: '',
          },
        },
      ],
    });
    expect(entryOnly).toContain('<dt>How to get in</dt><dd>Side door, ring twice</dd>');
  });

  it('renders the tree: property address, rooms with floor, items, racks in order, drops, sub-rooms, photos', () => {
    const html = buildReportHtml(fixture());
    expect(wordsOf(html)).toContain('Generated 2026-09-02 00:00 UTC');
    expect(html).toContain('<h2>At a glance</h2>');
    expect(html).toContain('Devices &amp; parts <strong>3</strong>');
    expect(html).toContain('Cable used <strong>50 ft (15.2 m)</strong>');
    expect(html).toContain('<li>Access point <strong>1</strong></li>');
    expect(html).toContain('This property at a glance');
    expect(html).toContain('<h2>Clinic &amp; Lab</h2>');
    expect(html).toContain('Springfield, OR, 97477');
    expect(html).toContain('(floor 2)');
    expect(html).toContain('AP-1');
    // The WLANs an access point broadcasts print as their SSIDs.
    expect(html).toContain('<dt>WLANs broadcast</dt><dd>Guest</dd>');
    expect(html).toContain('<dt>PoE powered</dt><dd>Yes</dd>');
    expect(html).toContain('<dt>IP address</dt><dd>10.0.0.5</dd>');
    expect(html).toContain('Rack: Rack A <span class="meta">(18 in · Wall)</span>');
    expect(html.indexOf('<span class="position">1</span>Panel')).toBeGreaterThan(0);
    expect(html.indexOf('<span class="position">2</span>Core switch')).toBeGreaterThan(
      html.indexOf('<span class="position">1</span>Panel'),
    );
    expect(html).toContain(
      '<td data-label="Label">Uplink</td><td data-label="VLAN">10</td><td data-label="Connected to">ISP</td><td data-label="PoE">No</td>',
    );
    expect(html).toContain(
      '<li class="coloured"><span class="swatch" role="img" aria-label="Blue" title="Blue" style="background:#2457d6"></span><span class="nobr">PP1-12</span> · Port 1 → Panel port 12 · RJ45 · Rack A <span class="meta">(Cat6, 25 ft)</span></li>',
    );
    expect(html).toContain('<td data-label="Label">Drop 1</td><td data-label="Length">50 ft</td>');
    expect(html).toContain('Above the desk — Rack A');
    expect(html).toContain('Under the desk');
    expect(html).toContain('Nothing recorded in this room.');
    expect(html).toContain('<img src="data:image/jpeg;base64,AAAA"');
    expect(html).toContain('<figcaption>Front &quot;view&quot;</figcaption>');
    // The date the picture was taken sits under its caption.
    expect(wordsOf(html)).toContain(
      '<figcaption>Front &quot;view&quot;</figcaption><p class="taken">Taken 2026-09-03 14:12</p>',
    );
    expect(html).not.toContain('<script');
  });

  it('names the U range of every racked device, and none for a device in a room', () => {
    const html = buildReportHtml(fixture());
    // The fixture rack has no height, so its two 1U parts are U2 then U1.
    expect(html.indexOf('<dt>Rack position</dt><dd>U2</dd>')).toBeGreaterThan(0);
    expect(html.indexOf('<dt>Rack position</dt><dd>U1</dd>')).toBeGreaterThan(
      html.indexOf('<dt>Rack position</dt><dd>U2</dd>'),
    );
    // AP-1 hangs in the room, so it gets no position at all.
    expect(html.match(/<dt>Rack position<\/dt>/gu)).toHaveLength(2);
  });

  it('names each node’s files with their kind, escaped, and never their bytes or a link', () => {
    const html = buildReportHtml(fixture());
    // The title stands in for the file name; a file without one goes by its name.
    expect(html).toContain(
      '<p class="files"><span class="meta">Files:</span>Switch &lt;manual&gt; (Manual) · running-config.cfg (Config)</p>',
    );
    expect(html).toContain('D-01 &quot;cert&quot;.flw (Test result)');
    expect(html).not.toContain('/api/attachments');
    expect(html).not.toContain('<a ');
    // Nodes without files get no line at all.
    expect(html).not.toContain('Rack A</h4><p class="files">');
    expect(buildReportHtml(fixture({ files: new Map() }))).not.toContain('class="files"');
  });

  it('draws a room’s floor plan with numbered markers over it and a legend beneath', () => {
    const html = buildReportHtml(
      fixture({
        plans: new Map([
          [
            IDS.room,
            [
              {
                name: 'Ground <floor>',
                dataUri: 'data:image/png;base64,BBBB',
                pins: [
                  { name: 'Core "switch"', x: 0.25, y: 0.5 },
                  { name: 'AP Lobby', x: 0.75, y: 0.125 },
                ],
              },
            ],
          ],
        ]),
      }),
    );
    expect(html).toContain('<p class="meta">Floor plan</p>');
    expect(html).toContain(
      '<img src="data:image/png;base64,BBBB" alt="Floor plan: Ground &lt;floor&gt;">',
    );
    // Percentages, not pixels, so the markers land right at any printed size.
    expect(html).toContain('<circle cx="25%" cy="50%" r="9"></circle>');
    expect(html).toContain('<text x="75%" y="12.5%" dy="0.35em" text-anchor="middle">2</text>');
    expect(html).toContain(
      '<figcaption>Ground &lt;floor&gt; — 1 Core &quot;switch&quot; · 2 AP Lobby</figcaption>',
    );
    expect(html).not.toContain('<script');
  });

  it('names a plan too large to print instead of embedding it, and prints nothing without one', () => {
    const html = buildReportHtml(
      fixture({
        plans: new Map([
          [
            IDS.property,
            [{ name: 'Whole <site>', dataUri: '', pins: [{ name: 'AP', x: 0, y: 0 }] }],
          ],
        ]),
      }),
    );
    expect(html).toContain('<p class="meta">Plan: Whole &lt;site&gt; (too large to print)</p>');
    expect(html).not.toContain('<circle');
    expect(html).not.toContain('<figure class="plan">');
    // A plan with no pins is still drawn; it just has no legend after its name.
    const bare = buildReportHtml(
      fixture({
        plans: new Map([
          [IDS.room, [{ name: 'Bare', dataUri: 'data:image/png;base64,CCCC', pins: [] }]],
        ]),
      }),
    );
    expect(bare).toContain('<figcaption>Bare</figcaption>');
    expect(bare).not.toContain('<circle');
    // Nothing at all when no node has a plan.
    expect(buildReportHtml(fixture())).not.toContain('Floor plan');
  });

  it('states a run’s test in its own column, and hangs its photos and the client’s beneath', () => {
    const base = fixture();
    const property = first(base.properties, 'property');
    const room = first(property.rooms, 'room');
    const drop = first(room.drops, 'drop');
    const tested: CableDrop = {
      ...drop,
      testedOn: '2026-09-01',
      testResult: 'pass',
      measuredLength: 42,
    };
    const photo: ReportPhoto = {
      caption: 'Jack',
      takenAt: null,
      point: null,
      dataUri: 'data:image/jpeg;base64,BBBB',
      width: 320,
      height: 240,
    };
    const html = buildReportHtml(
      fixture({
        properties: [{ ...property, rooms: [{ ...room, drops: [tested] }] }],
        photos: new Map([
          [IDS.drop, [photo]],
          [IDS.client, [{ ...photo, caption: 'Signed contract' }]],
        ]),
      }),
    );
    expect(html).toContain('<th>Test</th>');
    expect(html).toContain(
      '<td data-label="Test">Tested <span class="nobr">2026-09-01</span> · Pass · measured 42 ft</td>',
    );
    expect(html).toContain('<p class="meta">Photos: Drop 1</p><ul class="photos">');
    expect(html).toContain('<figcaption>Jack</figcaption>');
    // The client's photos sit in the header; an untested run has an empty cell and no gallery.
    expect(html.indexOf('Signed contract')).toBeLessThan(html.indexOf('<main>'));
    const untested = buildReportHtml(fixture());
    expect(untested).toContain(
      '<td data-label="Test"></td><td data-label="Files and notes"><p class="files">',
    );
    expect(untested).not.toContain('Photos: Drop 1');
  });

  it('says a photo’s date is unknown rather than leaving the line off', () => {
    const input = fixture();
    const photos = new Map(
      [...input.photos].map(([nodeId, list]) => [
        nodeId,
        list.map((photo) => ({ ...photo, caption: '', takenAt: null })),
      ]),
    );
    const html = buildReportHtml({ ...input, photos });
    expect(html).toContain('<p class="taken">Date unknown</p>');
    expect(html).not.toContain('<figcaption>');
  });

  it('prints where a photo was taken, and prints nothing for one with no position', () => {
    const input = fixture();
    expect(buildReportHtml(input)).toContain('37.77493, -122.41942 ±12 m');
    const unplaced = new Map(
      [...input.photos].map(([nodeId, list]) => [
        nodeId,
        list.map((photo) => ({ ...photo, point: null })),
      ]),
    );
    const html = buildReportHtml({ ...input, photos: unplaced });
    expect(html).not.toContain('±12 m');
    expect(html).not.toContain('Location not recorded');
  });

  it('marks an external location in the report', () => {
    const input = fixture();
    const property = input.properties[0];
    const first = property?.rooms[0];
    if (property === undefined || first === undefined) {
      throw new Error('fixture has a room');
    }
    const html = buildReportHtml({
      ...input,
      properties: [
        { ...property, rooms: [{ ...first, room: { ...first.room, spaceType: 'external' } }] },
      ],
    });
    expect(html).toContain('(external location)');
  });

  it('tables a gateway\u2019s WAN links, escaped, with the tag beside the address', () => {
    const input = fixture();
    const property = input.properties[0];
    const first = property?.rooms[0];
    if (property === undefined || first === undefined) {
      throw new Error('fixture has a room');
    }
    const router = item('rt', 'router', 'Edge', {
      details: {
        wans: [
          {
            label: 'Fiber <1>',
            isp: 'Quantum',
            mode: 'Static',
            ipAddress: '203.0.113.10/30',
            gateway: '203.0.113.9',
            vlan: '201',
            interfaceName: 'WAN1',
            accountNumber: '8841-<2207>',
            supportPhone: '800-555-0199',
          },
          {
            label: '',
            isp: 'LTE',
            mode: '',
            ipAddress: '',
            gateway: '',
            vlan: '',
            interfaceName: '',
          },
        ],
      },
    });
    const html = buildReportHtml({
      ...input,
      properties: [{ ...property, rooms: [{ ...first, items: [router] }] }],
    });
    expect(html).toContain(
      '<p class="meta">WAN links</p><div class="scroll"><table class="stack"><colgroup><col style="width: 10%"><col style="width: 12%"><col style="width: 9%"><col style="width: 15%"><col style="width: 12%"><col style="width: 7%"><col style="width: 10%"><col style="width: 12%"><col style="width: 13%"></colgroup><thead><tr><th>WAN</th><th>ISP</th><th>Mode</th><th>WAN IP</th><th>Gateway</th><th>VLAN</th><th>Interface</th><th>Account</th><th>Support</th>',
    );
    expect(html).toContain(
      '<td data-label="WAN">Fiber &lt;1&gt;</td><td data-label="ISP">Quantum</td><td data-label="Mode">Static</td><td data-label="WAN IP">203.0.113.10/30</td><td data-label="Gateway">203.0.113.9</td><td data-label="VLAN">201</td><td data-label="Interface">WAN1</td><td data-label="Account"><span class="nobr">8841-&lt;2207&gt;</span></td><td data-label="Support"><span class="nobr">800-555-0199</span></td>',
    );
    // A link from before the account fields has blank cells there, not "undefined".
    expect(html).toContain(
      '<td data-label="WAN">WAN 2</td><td data-label="ISP">LTE</td><td data-label="Mode"></td><td data-label="WAN IP"></td><td data-label="Gateway"></td><td data-label="VLAN"></td><td data-label="Interface"></td><td data-label="Account"></td>',
    );
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('[object Object]');
  });

  it('shows the lifecycle: a status chip when not installed, the dates and supplier when set', () => {
    const input = fixture();
    const property = input.properties[0];
    const first = property?.rooms[0];
    if (property === undefined || first === undefined) {
      throw new Error('fixture has a room');
    }
    const spare = item('sp', 'switch', 'Spare <8>', {
      status: 'spare',
      purchasedOn: '2026-08-15',
      warrantyEnds: '2029-08-15',
      supplier: 'Ingram & co',
      orderRef: 'PO-4471',
    });
    const html = buildReportHtml({
      ...input,
      properties: [{ ...property, rooms: [{ ...first, items: [spare] }] }],
    });
    expect(html).toContain(
      'Spare &lt;8&gt; <span class="meta">(Switch)</span> <span class="tag">Spare</span></h5>',
    );
    expect(html).toContain('<dt>Purchased</dt><dd><span class="nobr">2026-08-15</span></dd>');
    expect(html).toContain('<dt>Warranty ends</dt><dd><span class="nobr">2029-08-15</span></dd>');
    expect(html).toContain('<dt>Supplier</dt><dd>Ingram &amp; co</dd>');
    expect(html).toContain('<dt>Order reference</dt><dd><span class="nobr">PO-4471</span></dd>');
    expect(html).not.toContain('<dt>Installed on</dt>');
    expect(html).not.toContain('<dt>Support ends</dt>');
    // The installed items of the fixture carry no chip and no dates.
    const plain = buildReportHtml(input);
    expect(plain).not.toContain('class="tag"');
    expect(plain).not.toContain('<dt>Purchased</dt>');
  });

  it('prints a device’s model support end when it has none of its own, and the model’s end of sale', () => {
    const input = fixture();
    const property = input.properties[0];
    const first = property?.rooms[0];
    if (property === undefined || first === undefined) {
      throw new Error('fixture has a room');
    }
    const inherits = item('in', 'switch', 'Inherits', { make: 'Ubiquiti', model: 'USW-24' });
    const own = item('ow', 'switch', 'Own date', {
      make: 'ubiquiti',
      model: 'usw-24',
      supportEnds: '2030-01-31',
    });
    const html = buildReportHtml({
      ...input,
      models: new Map([['ubiquiti|usw-24', { saleEnds: '2023-06-30', supportEnds: '2024-06-30' }]]),
      properties: [{ ...property, rooms: [{ ...first, items: [inherits, own] }] }],
    });
    expect(html).toContain(
      '<dt>Support ends</dt><dd><span class="nobr">2024-06-30</span> (model)</dd>',
    );
    expect(html).toContain('<dt>Support ends</dt><dd><span class="nobr">2030-01-31</span></dd>');
    expect(html).not.toContain('<dd><span class="nobr">2030-01-31</span> (model)</dd>');
    expect(
      html.match(/<dt>End of sale<\/dt><dd><span class="nobr">2023-06-30<\/span><\/dd>/gu),
    ).toHaveLength(2);
    // Without the models' dates, a device with no date of its own prints none.
    const bare = buildReportHtml({
      ...input,
      properties: [{ ...property, rooms: [{ ...first, items: [inherits] }] }],
    });
    expect(bare).not.toContain('<dt>Support ends</dt>');
    expect(bare).not.toContain('<dt>End of sale</dt>');
  });

  it('tables an access point’s radios and a switch’s PoE draw against its budget', () => {
    const input = fixture();
    const property = input.properties[0];
    const first = property?.rooms[0];
    if (property === undefined || first === undefined) {
      throw new Error('fixture has a room');
    }
    const ap = item('ap2', 'access_point', 'AP-2', {
      details: {
        radios: [
          { band: '5 GHz', channel: '36', width: '80', txPower: '20 <dBm>' },
          { band: '', channel: '6', width: '', txPower: '' },
        ],
      },
    });
    const poe = item('sw2', 'switch', 'PoE switch', {
      details: {
        portCount: 8,
        poeBudgetWatts: 370,
        ports: [
          { number: 1, label: 'Cam', vlan: '', connectedTo: '', poe: true, poeWatts: 15.4 },
          { number: 2, label: 'AP', vlan: '', connectedTo: '', poe: true },
        ],
      },
    });
    const html = buildReportHtml({
      ...input,
      properties: [{ ...property, rooms: [{ ...first, items: [ap, poe] }] }],
    });
    expect(html).toContain(
      '<p class="meta">Radios</p><div class="scroll"><table class="stack"><colgroup><col style="width: 20%"><col style="width: 20%"><col style="width: 20%"><col style="width: 20%"><col style="width: 20%"></colgroup><thead><tr><th>Radio</th><th>Band</th><th>Channel</th><th>Width</th><th>TX power</th>',
    );
    expect(html).toContain(
      '<td data-label="Radio">Radio 1</td><td data-label="Band">5 GHz</td><td data-label="Channel">36</td><td data-label="Width">80 MHz</td><td data-label="TX power">20 &lt;dBm&gt;</td>',
    );
    expect(html).toContain(
      '<td data-label="Radio">Radio 2</td><td data-label="Band"></td><td data-label="Channel">6</td><td data-label="Width"></td><td data-label="TX power"></td>',
    );
    expect(html).toContain('<dt>PoE budget (W)</dt><dd>370</dd>');
    expect(html).toContain('<dt>PoE in use</dt><dd>15.4 of 370 W</dd>');
    expect(html).toContain('<th>PoE</th><th>PoE W</th>');
    expect(html).toContain(
      '<td data-label="Label">Cam</td><td data-label="VLAN"></td><td data-label="Connected to"></td><td data-label="PoE">Yes</td><td data-label="PoE W">15.4</td>',
    );
    expect(html).toContain(
      '<td data-label="Label">AP</td><td data-label="VLAN"></td><td data-label="Connected to"></td><td data-label="PoE">Yes</td><td data-label="PoE W"></td>',
    );
    // The fixture's plain switch has no budget and no draw: no line.
    expect(buildReportHtml(input)).not.toContain('<dt>PoE in use</dt>');
  });

  it('prints the module in a port’s cage in the port table, only when one is recorded', () => {
    const input = fixture();
    const property = input.properties[0];
    const first = property?.rooms[0];
    if (property === undefined || first === undefined) {
      throw new Error('fixture has a room');
    }
    const fitted = item('sw3', 'switch', 'Core', {
      details: {
        portCount: 8,
        ports: [
          { number: 1, label: 'Uplink', vlan: '', connectedTo: '', poe: false },
          {
            number: 8,
            label: 'Fiber',
            vlan: '',
            connectedTo: '',
            poe: false,
            module: {
              standard: '10GBASE-LR',
              partNumber: '<SFP-LR>',
              serial: 'F2210',
              wavelength: '1310 nm',
              vendor: '',
            },
          },
        ],
      },
    });
    const html = buildReportHtml({
      ...input,
      properties: [{ ...property, rooms: [{ ...first, items: [fitted] }] }],
    });
    expect(html).toContain('<th>PoE W</th><th>Module</th>');
    // Escaped like every other cell; a port without one leaves the cell blank.
    expect(html).toContain(
      '<td data-label="Module"><span class="nobr">10GBASE-LR</span> · 1310 nm · <span class="nobr">&lt;SFP-LR&gt;</span> · S/N F2210</td>',
    );
    expect(html).toContain(
      '<td data-label="Label">Uplink</td><td data-label="VLAN"></td><td data-label="Connected to"></td><td data-label="PoE">No</td><td data-label="PoE W"></td><td data-label="Module"></td></tr>',
    );
    // A table where no port has one keeps its columns as they were.
    expect(buildReportHtml(input)).not.toContain('<th>Module</th>');
  });

  it('prints the purchase details, the vendor contact, and the invoice name', () => {
    const input = fixture();
    const property = input.properties[0];
    const closet = property?.rooms[0];
    if (property === undefined || closet === undefined) {
      throw new Error('fixture has a room');
    }
    const vendor = first(input.contacts.get(IDS.client) ?? [], 'client contact');
    const bought = item(IDS.switch, 'switch', 'Core switch', {
      supplier: 'Ingram',
      supplierContactId: vendor.id,
      operationStart: '2026-02-01',
      decommissionedOn: '2031-02-01',
      costCents: 129_900,
      poNumber: 'PO-4471',
    });
    const purchasedInput = {
      ...input,
      properties: [
        {
          ...property,
          rooms: [{ ...closet, racks: [{ rack: closet.racks[0]!.rack, items: [bought] }] }],
        },
      ],
      files: new Map([
        [IDS.switch, [{ kind: 'invoice' as const, title: '', filename: 'inv-4471.pdf' }]],
      ]),
    };
    const html = buildReportHtml(purchasedInput);
    expect(html).toContain('<dt>In service from</dt><dd><span class="nobr">2026-02-01</span></dd>');
    expect(html).toContain('<dt>Decommissioned</dt><dd><span class="nobr">2031-02-01</span></dd>');
    expect(html).toContain('<dt>PO number</dt><dd><span class="nobr">PO-4471</span></dd>');
    expect(html).toContain('<dt>Cost</dt><dd>$1,299.00</dd>');
    expect(buildReportHtml({ ...purchasedInput, currency: 'EUR', locale: 'en' })).toContain(
      '<dt>Cost</dt><dd>€1,299.00</dd>',
    );
    expect(buildReportHtml({ ...purchasedInput, locale: 'ar' })).toContain(
      '<html lang="ar" dir="rtl">',
    );
    expect(html).toContain('<dt>Invoice</dt><dd><span class="nobr">inv-4471.pdf</span></dd>');
    // The vendor reads as the contact's own name, with the free text beside it.
    expect(html).toContain('<dt>Supplier</dt><dd>Dr &lt;Ana&gt; Ruiz (Ingram)</dd>');
    // A client's copy says nothing of the purchase: who sold it, on which papers, or for how much.
    const clientCopy = buildReportHtml({ ...purchasedInput, audience: 'client' });
    expect(clientCopy).toContain('<dt>In service from</dt>');
    for (const label of ['Supplier', 'Order reference', 'PO number', 'Cost', 'Invoice']) {
      expect(clientCopy).not.toContain(`<dt>${label}</dt>`);
    }
  });

  it('prints a device’s other MACs beside the main one, escaped, and none when it has none', () => {
    const input = fixture();
    const property = input.properties[0];
    const closet = property?.rooms[0];
    if (property === undefined || closet === undefined) {
      throw new Error('fixture has a room');
    }
    const nas = item(IDS.switch, 'server_nas', 'Backup NAS', {
      macAddress: 'aa:bb:cc:00:00:01',
      extraMacs: [
        { mac: 'aa:bb:cc:00:00:02', label: 'NIC <2>' },
        { mac: 'aa:bb:cc:00:00:03', label: '' },
      ],
    });
    const html = buildReportHtml({
      ...input,
      properties: [
        {
          ...property,
          rooms: [{ ...closet, racks: [{ rack: closet.racks[0]!.rack, items: [nas] }] }],
        },
      ],
    });
    expect(html).toContain('<dt>MAC address</dt><dd>aa:bb:cc:00:00:01</dd>');
    expect(html).toContain(
      '<dt>Other MACs</dt><dd>aa:bb:cc:00:00:02 (NIC &lt;2&gt;), aa:bb:cc:00:00:03</dd>',
    );
    expect(buildReportHtml(input)).not.toContain('<dt>Other MACs</dt>');
  });

  it('prints a device’s service history, and never in a client’s copy', () => {
    const input = fixture();
    const service = new Map([
      [
        IDS.ap,
        [
          {
            id: 'sv1',
            itemId: IDS.ap,
            kind: 'deficiency' as const,
            status: 'open' as const,
            occurredOn: '2026-09-01',
            summary: 'Bent <bracket>',
            notes: 'Needs a new arm',
            technician: 'Sam',
            userId: null,
            username: 'sam',
            displayName: '',
            createdAt: AT,
            updatedAt: AT,
          },
        ],
      ],
    ]);
    const html = buildReportHtml({ ...input, service });
    expect(html).toContain('<p class="meta">Service history</p>');
    expect(wordsOf(html)).toContain('Deficiency · open · 2026-09-01 · Sam');
    expect(html).toContain('Bent &lt;bracket&gt; — Needs a new arm');
    expect(html).not.toContain('<bracket>');
    // It is what a technician wrote on site, so a client's copy never has it.
    expect(buildReportHtml({ ...input, service, audience: 'client' })).not.toContain(
      'Service history',
    );
  });

  it('names an AV run’s medium on the device’s link line', () => {
    const input = fixture();
    const html = buildReportHtml({
      ...input,
      links: new Map([
        [
          IDS.ap,
          [
            {
              ...first(input.links.get(IDS.switch) ?? [], 'link'),
              id: 'av1',
              medium: 'speaker',
              mediumLabel: 'Speaker wire',
              localPort: null,
              otherPort: null,
              otherName: 'Lobby speaker',
              detail: '',
              label: '',
              cableTypeLabel: 'Speaker 16/2',
            },
          ],
        ],
      ]),
    });
    expect(html).toContain('Speaker wire');
    expect(html).toContain('Lobby speaker');
  });

  it('prints how an access point is mounted as one line, not a fact per key', () => {
    const html = buildReportHtml(fixture());
    expect(html).toContain(
      '<dt>Mounting</dt><dd>Above the &lt;desk&gt; · 3 m · Omni · Down (ceiling)</dd>',
    );
    // The keys the line is made of are not repeated beside it.
    expect(html).not.toContain('<dt>Mount location</dt>');
    expect(html).not.toContain('<dt>Mount height</dt>');
    expect(html).not.toContain('<dt>Height unit</dt>');
    expect(html).not.toContain('<dt>Antenna</dt>');
    // A device with nothing recorded gets no line at all.
    expect(html).not.toContain('<dt>Mounting</dt><dd></dd>');
  });

  it('tables a source’s outlets, names each device’s outlet, and says what a UPS takes down', () => {
    const input = fixture();
    const property = input.properties[0];
    const first = property?.rooms[0];
    if (property === undefined || first === undefined) {
      throw new Error('fixture has a room');
    }
    const ups = item('ups', 'ups', 'UPS <1>', { details: { outlets: 2 } });
    const html = buildReportHtml({
      ...input,
      properties: [{ ...property, rooms: [{ ...first, items: [ups] }] }],
      power: new Map([
        [
          'ups',
          {
            outlets: [
              { outlet: 1, feedId: 'f1', fedItemId: IDS.switch, fedName: 'Core switch' },
              { outlet: 2, feedId: null, fedItemId: null, fedName: '' },
            ],
            fedBy: '',
            dependents: ['Core switch', 'AP-1'],
            load: {
              drawn: 950,
              capacity: { watts: 900, from: 'va' as const },
              devices: 2,
              unrecorded: 1,
            },
          },
        ],
        [IDS.switch, { outlets: [], fedBy: 'UPS <1>, outlet 1', dependents: [], load: null }],
      ]),
    });
    // Two columns read on a phone as they stand: the table is not set as cards.
    expect(html).toContain(
      '<p class="meta">Outlets</p><div class="scroll"><table><colgroup><col style="width: 15%"><col style="width: 85%"></colgroup><thead><tr><th>Outlet</th><th>Feeds</th></tr></thead>',
    );
    expect(html).toContain('<td data-label="Outlet">1</td><td data-label="Feeds">Core switch</td>');
    expect(html).toContain(
      '<td data-label="Outlet">2</td><td data-label="Feeds"><span class="empty">Free</span></td>',
    );
    expect(html).toContain('If this UPS fails: Core switch, AP-1');
    // Its load against its capacity, what the capacity rests on, and what is
    // not counted.
    expect(html).toContain(
      '<p class="meta">Load: 950 of 900 W · from the VA rating at 0.6 · 1 device records no draw · over capacity</p>',
    );
    expect(html).toContain('<dt>Power</dt><dd>UPS &lt;1&gt;, outlet 1</dd>');
    // Nothing plugged in anywhere: no outlet table, no power fact.
    expect(buildReportHtml(input)).not.toContain('Outlets');
    expect(buildReportHtml(input)).not.toContain('<dt>Power</dt>');
  });

  it('prints a property’s drawn floor plans under a heading, and nothing when it has none', () => {
    const drawn = buildReportHtml(
      fixture({
        floorPlans: new Map([
          [
            IDS.property,
            [
              {
                name: 'Ground',
                svg: '<svg xmlns="http://www.w3.org/2000/svg" aria-label="Floor plan: Ground"></svg>',
              },
            ],
          ],
        ]),
      }),
    );
    expect(drawn).toContain('<h3>Floor plans</h3>');
    expect(drawn).toContain('<figure class="floorplan">');
    expect(drawn).toContain('aria-label="Floor plan: Ground"');
    expect(drawn).toContain('<figcaption>Ground</figcaption>');
    expect(buildReportHtml(fixture())).not.toContain('<h3>Floor plans</h3>');
  });

  it('says so when a client has no properties and when photos were left out', () => {
    const mapped = buildReportHtml(
      fixture({ topology: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }),
    );
    expect(mapped).toContain(
      '<section class="topology"><h2>Topology</h2><div class="scroll drawing"><svg',
    );
    const empty = buildReportHtml(fixture({ properties: [], omittedPhotos: 3 }));
    expect(empty).toContain('No properties recorded.');
    expect(empty).toContain('3 more photos are in the app but not in this report.');
    expect(buildReportHtml(fixture())).not.toContain('more photo');
  });

  it('carries the company, logo, cover, and footer, escaped, and leaves out a section turned off', () => {
    const plain = buildReportHtml(fixture());
    expect(plain).not.toContain('class="brand"');
    expect(plain).not.toContain('class="cover"');
    expect(plain).toContain('<h2>Cable IDs and labels</h2>');
    const branded = buildReportHtml(
      fixture({
        branding: {
          company: 'Acme <Networks>',
          cover: 'Prepared for the <owner>',
          footer: 'Confidential & private',
          logoDataUri: 'data:image/png;base64,AAAA',
        },
        sections: { ...EVERY_SECTION, cabling: false },
      }),
    );
    expect(branded).toContain(
      '<img class="logo" src="data:image/png;base64,AAAA" alt="Acme &lt;Networks&gt;">',
    );
    expect(branded).toContain('<span class="company">Acme &lt;Networks&gt;</span>');
    expect(branded).toContain('<p class="cover">Prepared for the &lt;owner&gt;</p>');
    expect(branded).toContain('Acme &lt;Networks&gt; report for');
    expect(branded).toContain('Confidential &amp; private</footer>');
    expect(branded).not.toContain('<h2>Cable IDs and labels</h2>');
  });

  it('ends a Free plan’s report “Made with” the deployment’s name, and no other plan’s', () => {
    const free = buildReportHtml(fixture({ madeWith: true }));
    expect(free).toContain('<span class="made-with">Made with Northwind Docs.</span></footer>');
    // Beside the organization's own footer, never instead of it.
    const branded = buildReportHtml(
      fixture({
        madeWith: true,
        branding: { company: '', cover: '', footer: 'Confidential', logoDataUri: '' },
      }),
    );
    expect(branded).toContain(
      'Confidential <span class="made-with">Made with Northwind Docs.</span></footer>',
    );
    expect(buildReportHtml(fixture({ madeWith: false }))).not.toContain('Made with');
    expect(buildReportHtml(fixture())).not.toContain('Made with');
  });

  it('leaves out what is not recorded: no address, floor, length, origin, or rack contents', () => {
    const input = fixture();
    const property = input.properties[0];
    const first = property?.rooms[0];
    if (property === undefined || first === undefined) {
      throw new Error('fixture has a room');
    }
    const sparse: ReportInput = {
      ...input,
      properties: [
        {
          property: {
            ...property.property,
            city: '',
            region: '',
            postalCode: '',
          },
          rooms: [
            {
              ...first,
              room: { ...first.room, floor: '' },
              items: [],
              racks: [
                {
                  rack: {
                    identifier: '',
                    ...first.racks[0]?.rack,
                    id: IDS.rack,
                    roomId: IDS.room,
                    name: 'Empty rack',
                    depth: '',
                    mountType: '',
                    kind: '',
                    role: '',
                    units: null,
                    numbering: 'bottom' as const,
                    sortOrder: 0,
                    createdAt: AT,
                    updatedAt: AT,
                  },
                  items: [],
                },
              ],
              drops: first.drops.map((drop) => ({
                ...drop,
                lengthValue: null,
                fromNode: null,
                toNode: null,
                color: null,
                status: 'active',
                fromLocationText: '',
              })),
              rooms: [],
            },
          ],
        },
      ],
      photos: new Map(),
      notes: new Map([
        [IDS.property, [note(IDS.property, 'property', 'Gate code 1234', 'Randy')]],
        [IDS.rack, [note(IDS.rack, 'rack', 'Spare', 'randy')]],
      ]),
    };
    const html = buildReportHtml(sparse);
    expect(html).toContain('Gate code 1234');
    expect(wordsOf(html)).toContain(
      '<span class="by">randy · 2026-09-02 00:00 UTC</span>Spare</li>',
    );
    expect(html).not.toContain('(floor');
    expect(html).toContain('Rack: Empty rack</h4>');
    expect(html).toContain('Nothing mounted.');
    expect(html).toContain('<td data-label="Label">Drop 1</td><td data-label="Length"></td>');
    expect(html).not.toContain('Nothing recorded in this room.');
    expect(html).not.toContain('<img');
  });

  it('caps heading levels at h6 however deep rooms nest', () => {
    let deepest = room(IDS.subRoom, 'Deepest');
    for (let depth = 0; depth < DEEP_ROOMS; depth += 1) {
      deepest = room(`${IDS.subRoom}${String(depth)}`, `Level ${String(depth)}`, {
        rooms: [deepest],
      });
    }
    const input = fixture();
    const property = input.properties[0];
    if (property === undefined) {
      throw new Error('fixture has a property');
    }
    const html = buildReportHtml({ ...input, properties: [{ ...property, rooms: [deepest] }] });
    expect(html).toContain('<h6>Deepest</h6>');
    expect(html).not.toMatch(/<h[7-9]/u);
  });
});

describe('buildReportHtml: the header tables, work orders, records, and the shared copy', () => {
  it('tables the client’s WLANs and circuits in the header, naming the VLAN a WLAN lands on', () => {
    const base = fixture();
    const cameras = first(base.vlans.get(IDS.property) ?? [], 'vlan');
    const html = buildReportHtml(
      fixture({
        wlans: [
          ...(base.wlans ?? []),
          {
            ...first(base.wlans ?? [], 'wlan'),
            id: '00000000-0000-4000-8000-0000000000aa',
            ssid: 'Cams <2>',
            vlanId: cameras.id,
            hidden: true,
          },
        ],
      }),
    );
    expect(html).toContain('<p class="meta">WLANs</p>');
    expect(html).toContain(
      '<td data-label="SSID">Guest</td><td data-label="Band">5 GHz</td><td data-label="Security">WPA2 Personal</td><td data-label="VLAN"></td>',
    );
    expect(html).toContain('<td data-label="SSID">Cams &lt;2&gt;</td>');
    expect(html).toContain(
      `<td data-label="VLAN">${String(cameras.tag)} · Cameras &lt;&amp;&gt;</td>`,
    );
    expect(html).toContain('<p class="meta">Circuits</p>');
    expect(html).toContain(
      '<td data-label="Provider">Quantum</td><td data-label="Reference"><span class="nobr">QF-2201</span></td>',
    );
    // Without either table there is no heading for it.
    const bare = buildReportHtml(fixture({ wlans: [], circuits: [] }));
    expect(bare).not.toContain('<p class="meta">WLANs</p>');
    expect(bare).not.toContain('<p class="meta">Circuits</p>');
  });

  it('prints each work order’s standing, lines, materials, and notes, and none on a client’s copy', () => {
    const orders = new Map([
      [
        IDS.property,
        [
          workOrderFixture(),
          {
            ...workOrderFixture({
              id: '00000000-0000-4000-8000-0000000000bb',
              title: 'Done job',
              state: 'done',
              scheduledOn: null,
              assignee: '',
              notes: '',
              completedAt: '2026-09-21T09:00:00.000Z',
            }),
            lines: [],
          },
        ],
      ],
    ]);
    const html = buildReportHtml(fixture({ workOrders: orders }));
    expect(html).toContain('<h3>Work orders</h3>');
    expect(wordsOf(html)).toContain(
      '<h4>Fit-out &lt;phase 2&gt; <span class="meta">(In progress · scheduled 2026-09-20 · assigned to Sam · 1 of 3 done · made by Randy N 2026-09-02 00:00 UTC)</span></h4>',
    );
    expect(html).toContain('<p>Bring the &lt;long&gt; ladder</p>');
    expect(html).toContain(
      '<td class="tick" data-label="Done">✓</td><td data-label="Kind">Device</td><td data-label="What">Core switch</td><td data-label="Note">Rack it at U10</td>',
    );
    expect(html).toContain(
      '<td class="tick" data-label="Done"></td><td data-label="Kind">Cable run</td><td data-label="What">Drop 1</td><td data-label="Note"></td>',
    );
    // The material list groups the device by make and model and the run by cable.
    expect(html).toContain('<li>Ubiquiti USW-24 × 1 — Switch</li>');
    expect(html).toContain('Cat6');
    // A finished order with no lines says so, and when it was completed.
    expect(wordsOf(html)).toContain('completed 2026-09-21 09:00 UTC');
    expect(html).toContain('<p class="empty">Nothing listed yet.</p>');
    expect(buildReportHtml(fixture({ workOrders: orders, audience: 'client' }))).not.toContain(
      'Work orders',
    );
  });

  it('prints a property’s records with their custom fields on the internal copy alone', () => {
    const input = fixture({
      records: [
        recordFixture(),
        recordFixture({
          id: '00000000-0000-4000-8000-0000000000cc',
          propertyId: null,
          name: 'Elsewhere',
        }),
      ],
      customTypes: [customTypeFixture()],
    });
    const html = buildReportHtml(input);
    expect(html).toContain('<h3>Records</h3>');
    expect(html).toContain('<h4>clinic.example &lt;wildcard&gt;</h4>');
    expect(html).toContain('<dt>Type</dt><dd>Certificate &lt;details&gt;</dd>');
    expect(html).toContain('<dt>Issuer</dt><dd>Let&#39;s &lt;Encrypt&gt;</dd>');
    expect(html).toContain('<dt>Wildcard</dt><dd>Yes</dd>');
    // A blank custom value is left out; a record of no property is not this property's.
    expect(html).not.toContain('<dt>Renewed</dt>');
    expect(html).not.toContain('Elsewhere');
    // A record whose type is gone falls back to its kind.
    const typeless = buildReportHtml(fixture({ records: [recordFixture()] }));
    expect(typeless).toContain('<dt>Type</dt><dd>ssl_certificate</dd>');
    expect(buildReportHtml({ ...input, audience: 'client' })).not.toContain('Records');
  });

  it('carries the banner, the gallery link, and the layer-3 map when the copy has them', () => {
    const html = buildReportHtml(
      fixture({
        banner: 'Shared copy — expires <soon>',
        galleryHref: '/s/abc123/gallery',
        layer3: '<svg class="l3"/>',
      }),
    );
    expect(html).toContain(
      '<p class="banner">Shared copy — expires &lt;soon&gt; · <a href="/privacy">Privacy notice</a> · <a href="/accessibility">Accessibility</a></p>',
    );
    expect(html).toContain(
      '<p class="meta gallery"><a href="/s/abc123/gallery">Photo gallery</a></p>',
    );
    expect(html).toContain(
      '<section class="topology"><h2>Layer 3 map</h2><div class="scroll drawing"><svg class="l3"/></div></section>',
    );
    const plain = buildReportHtml(fixture());
    expect(plain).not.toContain('class="banner"');
    expect(plain).not.toContain('Photo gallery');
    expect(plain).not.toContain('Layer 3 map');
  });

  it('names a run’s far end with its port, tags a run’s short ID, and skips the empty sections', () => {
    const base = fixture();
    const property = first(base.properties, 'property');
    const closet = first(property.rooms, 'room');
    const drop = first(closet.drops, 'drop');
    const input: ReportInput = {
      ...base,
      nodeNames: new Map([...base.nodeNames, [IDS.switch, 'Core switch']]),
      properties: [
        {
          ...property,
          rooms: [
            {
              ...closet,
              drops: [
                {
                  ...drop,
                  identifier: 'D01',
                  toNode: { type: 'item', id: IDS.switch, port: 3 },
                },
              ],
            },
            ...property.rooms.slice(1),
          ],
        },
      ],
    };
    const html = buildReportHtml(input);
    expect(html).toContain('Core switch port 3');
    expect(html).toContain('<code>D01</code>');
    // A copy with no properties at all still renders the header without a glance.
    const empty = buildReportHtml(fixture({ properties: [], wlans: [], circuits: [] }));
    expect(empty).not.toContain('at a glance');
  });
});

// How the document reads on a screen and on paper: every table in a box of its own that scrolls sideways on a phone, a
// readable column on a wide monitor, and a dark palette for a dark screen —
// all of it screen-only, so the printed page and the PDF are what they were.
/** The stylesheet split at its screen-only rules: what prints, and what only a screen reads. */
function stylesheet(html: string): { readonly paper: string; readonly screen: string } {
  const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  const at = style.indexOf('@media screen {');
  return { paper: style.slice(0, at), screen: style.slice(at) };
}

/** The line over a drawing that may scroll, saying so. */
const HINT = '<p class="hint">Scroll sideways to see the whole drawing.</p>';

describe('buildReportHtml: the page on a screen and on paper', () => {
  it('puts every table in its own sideways-scrolling box, and keeps words whole on a screen only', () => {
    const html = buildReportHtml(
      fixture({
        checklists: new Map([[IDS.property, [commissioning()]]]),
        workOrders: new Map([[IDS.property, [workOrderFixture()]]]),
      }),
    );
    const tables = html.match(/<table/gu)?.length ?? 0;
    expect(tables).toBeGreaterThan(5);
    expect(html.match(/<div class="scroll"><table/gu)?.length).toBe(tables);
    const { paper, screen } = stylesheet(html);
    // On a screen the box scrolls, a cell's words break only between words,
    // and a heading stays on one line.
    expect(screen).toContain('.scroll { margin: 6px 0 12px; overflow-x: auto;');
    expect(screen).toContain('td { overflow-wrap: break-word; }');
    expect(screen).toContain('th { white-space: nowrap; }');
    // On paper a cell may still break anywhere, so a wide table fits the page.
    expect(paper).toContain('vertical-align: top; overflow-wrap: anywhere; }');
    expect(paper).not.toContain('th { white-space: nowrap; }');
    expect(paper).not.toContain('td { overflow-wrap: break-word; }');
    // A hyphenated ID is held on one line on a screen, and may break on paper.
    expect(screen).toContain('.nobr { white-space: nowrap; }');
    expect(paper).not.toContain('.nobr');
  });

  it('sets a table of three columns or more as a card per row on a phone, each line named', () => {
    const html = buildReportHtml(
      fixture({
        checklists: new Map([[IDS.property, [commissioning()]]]),
        workOrders: new Map([[IDS.property, [workOrderFixture()]]]),
      }),
    );
    // Every cell names its column, so the card can say what each line is.
    const cells = html.match(/<td\b[^>]*>/gu) ?? [];
    expect(cells.length).toBeGreaterThan(10);
    expect(cells.filter((cell) => !cell.includes(' data-label="'))).toEqual([]);
    expect(html).toContain('<td class="tick" data-label="Done">');
    // A table of three columns or more is marked to stack; the header row stays for a screen reader.
    expect(html).toContain('<table class="stack"><colgroup>');
    expect(html.match(/<table class="stack"[^>]*>.*?<thead>/gsu)?.length).toBeGreaterThan(1);
    const { paper, screen } = stylesheet(html);
    const phone = screen.slice(screen.indexOf('@media screen and (width < 40rem)'));
    expect(phone).toContain('.scroll > .stack td::before { content: attr(data-label);');
    expect(phone).toContain(
      '.stack > thead { position: absolute; overflow: hidden; clip-path: inset(50%);',
    );
    // Nothing of it reaches paper or a wider screen.
    expect(paper).not.toContain('.stack');
    expect(screen.slice(0, screen.indexOf('@media screen and (width < 40rem)'))).not.toContain(
      '.stack',
    );
  });

  it('gives a table’s columns the same shares in every copy of it, so repeated tables line up', () => {
    const html = buildReportHtml(
      fixture({
        checklists: new Map([[IDS.property, [commissioning(), commissioning()]]]),
      }),
    );
    const groups =
      html.match(
        /<colgroup>(?:<col style="width: \d+%">)+<\/colgroup><thead><tr><th class="tick">Done<\/th><th>Step/gu,
      ) ?? [];
    expect(groups).toHaveLength(2);
    expect(groups[0]).toBe(groups[1]);
    expect(groups[0]).toContain('<col style="width: 32%">');
  });

  it('leaves the always-empty Files and notes column out of a client’s copy of the drops', () => {
    const input = fixture();
    expect(buildReportHtml(input)).toContain('<th>Test</th><th>Files and notes</th></tr></thead>');
    const client = buildReportHtml({ ...input, audience: 'client' });
    expect(client).toContain('<th>Test</th></tr></thead>');
    expect(client).not.toContain('Files and notes');
  });

  it('lists a device’s identity and its type’s own facts as one grid', () => {
    const html = buildReportHtml(fixture());
    const cards = html.match(/<article class="item">.*?<\/article>/gsu) ?? [];
    expect(cards.length).toBeGreaterThan(2);
    for (const card of cards) {
      expect((card.match(/<dl class="facts">/gu) ?? []).length).toBeLessThanOrEqual(1);
    }
    // The access point's address and the WLANs it broadcasts are in the same list.
    const ap = cards.find((card) => card.includes('<dt>WLANs broadcast</dt>')) ?? '';
    expect(ap).toMatch(
      /<dl class="facts">(?:(?!<\/dl>).)*<dt>IP address<\/dt>(?:(?!<\/dl>).)*<dt>WLANs broadcast<\/dt>/su,
    );
  });

  it('draws a topology at its own size in a framed box on a screen, past the column on a wide one, and fits it to paper', () => {
    const WIDTH = 1000;
    const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(WIDTH)}" height="400" viewBox="0 0 ${String(WIDTH)} 400"><rect width="10" height="10"/></svg>`;
    const html = buildReportHtml(fixture({ topology: drawing, wiring: drawing }));
    // Each drawing in its own box, shown at the width it was laid out at, with
    // the line that says it scrolls (shown only while it does).
    expect(html).toContain(`--shown-width: ${String(WIDTH)}px`);
    const box = `<div class="scroll drawing" style="--shown-width: ${String(WIDTH)}px">${HINT}`;
    expect(html).toContain(
      `<section class="topology"><h2>Topology</h2>${box}${drawing}</div></section>`,
    );
    expect(html).toContain(`<section class="topology"><h2>Wiring diagram</h2>${box}`);
    const { paper, screen } = stylesheet(html);
    // On a screen the drawing is that width and never shrunk; its framed box scrolls.
    expect(screen).toContain(
      '.drawing > svg { display: block; width: var(--shown-width, 100%); max-width: none;',
    );
    expect(screen).toContain('.drawing { width: min(var(--shown-width, 100%) + 2px, 100%);');
    // On a wide screen the box may run past the column, up to the screen's own width.
    const wide = screen.slice(screen.indexOf('@media screen and (width >= 80rem)'));
    expect(wide).toContain(
      '.topology > .drawing { width: min(var(--shown-width, 100%) + 2px, 100vw - 6rem);',
    );
    // On paper it shrinks to the page, whole, and nothing holds it wider.
    expect(paper).toContain('.topology svg { max-width: 100%; height: auto; }');
    expect(paper).not.toContain('--shown-width');
    expect(paper).not.toMatch(/\.scroll \{/u);
    expect(paper).not.toContain('.drawing');
    // The line is hidden on paper, and on a screen shown only while the box scrolls.
    expect(paper).toContain('.hint { display: none; }');
    const tied = screen.slice(screen.indexOf('@supports (container-type: scroll-state) {'));
    expect(tied).toContain('.drawing { container-type: scroll-state; }');
    expect(tied).toContain(
      '@container scroll-state(scrollable: inline) {\n        .drawing > .hint { display: block; position: sticky; left: 0;',
    );
    expect(screen.slice(0, screen.indexOf('@container'))).not.toMatch(
      /\.hint \{[^}]*display: block/u,
    );
  });

  it('draws a floor plan at the scale its words read at on a screen', () => {
    const WIDTH = 1600;
    const plan = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(WIDTH)}" height="900" viewBox="0 0 ${String(WIDTH)} 900"></svg>`;
    const html = buildReportHtml(
      fixture({ floorPlans: new Map([[IDS.property, [{ name: 'Ground', svg: plan }]]]) }),
    );
    const shown = Math.round(WIDTH * FLOOR_PLAN_SCREEN_SCALE);
    expect(shown).toBeLessThan(WIDTH);
    expect(html).toContain(
      `<figure class="floorplan"><div class="scroll drawing" style="--shown-width: ${String(shown)}px">${HINT}${plan}</div><figcaption>Ground</figcaption></figure>`,
    );
  });

  it('fades a scrolling box at the edge with more to show, only where the browser ties it to the scroll', () => {
    const { paper, screen } = stylesheet(buildReportHtml(fixture()));
    const cue = screen.slice(screen.indexOf('@supports (animation-timeline: scroll()) {'));
    expect(cue).toContain(
      '.scroll { mask-image: linear-gradient(to right, transparent, #000 var(--fade-start),',
    );
    expect(cue).toContain('animation-timeline: scroll(self inline);');
    // Without a scroll to tie it to, the fade is nothing: both edges start at zero.
    expect(paper).toContain(
      '@property --fade-start { syntax: "<length>"; inherits: false; initial-value: 0px; }',
    );
    expect(paper).toContain(
      '@property --fade-end { syntax: "<length>"; inherits: false; initial-value: 0px; }',
    );
    expect(paper).not.toContain('mask-image');
  });

  it('heads the Done column whole, in a column wide enough for the word', () => {
    const html = buildReportHtml(
      fixture({
        checklists: new Map([[IDS.property, [commissioning()]]]),
        workOrders: new Map([[IDS.property, [workOrderFixture()]]]),
      }),
    );
    expect(html.match(/<th class="tick">Done<\/th>/gu)?.length).toBe(2);
    expect(html).not.toContain('<th>Done</th>');
    expect(stylesheet(html).paper).toContain(
      '.checklist .tick { width: 3.5em; white-space: nowrap; overflow-wrap: normal;',
    );
  });

  it('sets a QR code in its heading’s row, and in a card beside the facts but never over the next card', () => {
    const html = buildReportHtml(fixture({ qrOrigin: 'https://map.example.test' }));
    expect(html.match(/<div class="node-head">/gu)?.length).toBe(6);
    const { paper } = stylesheet(html);
    expect(paper).toContain('.node-head { display: flex;');
    // In a device's card the code stands at the right of the heading and the
    // facts flow beside it, rather than starting below it; the card holds the
    // code, so it cannot hang over the next card.
    expect(paper).toContain('.item > .node-head > .qr { float: right;');
    expect(paper).toContain('.item { display: flow-root;');
    expect(paper.match(/float: right/gu)).toHaveLength(1);
    // Without codes a heading is the heading alone, as it always was.
    expect(buildReportHtml(fixture())).not.toContain('node-head"');
  });

  it('holds the page to a readable column on a wide screen, and not on paper', () => {
    const { paper, screen } = stylesheet(buildReportHtml(fixture()));
    expect(screen).toContain('body { max-width: 75rem; margin: 0 auto; }');
    expect(paper).not.toContain('75rem');
    expect(paper).toContain('@media print { body { padding: 0; }');
  });

  it('gives a photo’s caption the photo’s whole width', () => {
    expect(stylesheet(buildReportHtml(fixture())).paper).toContain('.photos figure { margin: 0; }');
  });

  it('labels each table and list as a heading over it, not a gray line glued to it', () => {
    const html = buildReportHtml(fixture());
    expect(html).toContain(
      '<div class="labelled"><p class="meta">Contacts</p><div class="scroll">',
    );
    expect(html).toContain('<div class="labelled"><p class="meta">Links</p><ul class="links">');
    expect(html).toContain(
      '<div class="labelled"><p class="meta">Contents, top to bottom</p><article class="item">',
    );
    expect(stylesheet(html).paper).toContain(
      '.labelled > .meta:first-child { margin: 0 0 4px; font-size: 12px; font-weight: 700;',
    );
  });

  it('names the company once, over the title, and the product where there is no company', () => {
    const branded = buildReportHtml(
      fixture({
        branding: { company: 'Acme <Networks>', cover: '', footer: '', logoDataUri: '' },
      }),
    );
    const header = branded.slice(0, branded.indexOf('</header>'));
    expect(header.match(/Acme &lt;Networks&gt;/gu)?.length).toBe(1);
    expect(wordsOf(header)).toMatch(/<p class="meta">Client: [^<]* · Generated [^<]* UTC<\/p>/u);
    const plain = buildReportHtml(fixture());
    expect(plain).toContain('<title>Acme &lt;Dental&gt; — Northwind Docs</title>');
    expect(wordsOf(plain)).toMatch(
      /<p class="meta">Client: [^<]* · Generated [^<]* UTC · Northwind Docs<\/p>/u,
    );
  });

  it('marks a colored link with its swatch alone and any other with its bullet alone', () => {
    const html = buildReportHtml(fixture());
    expect(html).toContain('<li class="coloured"><span class="swatch"');
    expect(html).not.toMatch(/<li><span class="swatch"/u);
    expect(stylesheet(html).paper).toContain('.links li.coloured { list-style: none; }');
  });

  it('paints in the light palette on paper and in the app’s dark one on a dark screen only', () => {
    const html = buildReportHtml(fixture());
    expect(html).toContain(':root { color-scheme: light; --text: #1c2430; --bg: #fff;');
    expect(html).toContain(
      '@media screen and (prefers-color-scheme: dark) {\n    :root { color-scheme: dark; --text: #e8ecf2; --bg: #151c26;',
    );
    // The page reads the palette rather than fixed colors.
    expect(html).toContain('color: var(--text); background: var(--bg); }');
    expect(html).not.toContain('@media (prefers-color-scheme: dark)');
  });

  it('prints the notes on a Dante route for the team alone, and its flow for both', () => {
    const input = fixture({ danteRoutes: new Map([[IDS.property, [DANTE_ROUTE]]]) });
    const internal = buildReportHtml(input);
    expect(internal).toContain('Flow / notes');
    expect(internal).toContain('Flow: 239.69.1.10 — Installer left the lock PIN at 1234');
    const client = buildReportHtml({ ...input, audience: 'client' });
    expect(client).toContain('Dante audio routing');
    expect(client).toContain('239.69.1.10');
    expect(client).not.toContain('Installer left');
    expect(client).not.toContain('Flow / notes');
  });

  it('prints PSA ticket refs on internal notes, flags, and work orders, never on client reports', () => {
    const base = fixture();
    const flaggedNote = {
      ...note(IDS.property, 'property', 'Replace UPS battery', 'Ana'),
      pinned: true,
      level: 'warning' as const,
      ticketRef: 'HALO-4821',
      ticketUrl: 'https://psa.example/tickets/4821',
    };
    const unsafeNote = {
      ...note(IDS.property, 'property', 'Check patch cord', 'Ana'),
      ticketRef: 'INC-99',
      ticketUrl: 'javascript:alert(1)',
    };
    const wo = workOrderFixture({
      ticketRef: 'SYNC-300',
      ticketUrl: 'https://syncro.example/tickets/300',
    });
    const input: ReportInput = {
      ...base,
      notes: new Map([[IDS.property, [flaggedNote, unsafeNote]]]),
      workOrders: new Map([[IDS.property, [wo]]]),
    };
    const internalHtml = buildReportHtml(input);
    expect(internalHtml).toContain(
      '<a href="https://psa.example/tickets/4821" rel="noopener noreferrer">HALO-4821</a>',
    );
    expect(internalHtml).toContain('Ticket INC-99');
    expect(internalHtml).not.toContain('javascript:alert');
    expect(internalHtml).toContain(
      '<a href="https://syncro.example/tickets/300" rel="noopener noreferrer">SYNC-300</a>',
    );

    const clientHtml = buildReportHtml({ ...input, audience: 'client' });
    expect(clientHtml).not.toContain('HALO-4821');
    expect(clientHtml).not.toContain('SYNC-300');
  });
});
