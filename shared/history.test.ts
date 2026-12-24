// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { HISTORY_VALUE_MAX_LENGTH } from './constants.ts';
import {
  articleChanges,
  changedLabels,
  contactChanges,
  describeCounts,
  fieldChanges,
  recordChanges,
  showValue,
} from './history.ts';
import type { RecordInput } from './schemas/record.ts';

describe('fieldChanges', () => {
  it('compares only the fields the patch names, labeled as the forms label them', () => {
    const before = { id: 'r1', name: 'Closet', floor: '1', spaceType: 'interior' };
    expect(fieldChanges('room', before, { name: 'Server closet', spaceType: 'interior' })).toEqual([
      { label: 'Name', before: 'Closet', after: 'Server closet' },
    ]);
    expect(fieldChanges('room', before, {})).toEqual([]);
    expect(fieldChanges('rack', { units: null }, { units: 12 })).toEqual([
      { label: 'Height (U)', before: '', after: '12' },
    ]);
  });

  it('names a device’s other MACs as one line, port by port', () => {
    const before = { id: 'i1', extraMacs: [{ mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' }] };
    expect(
      fieldChanges('item', before, {
        extraMacs: [
          { mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' },
          { mac: 'aa:bb:cc:00:00:03', label: '' },
        ],
      }),
    ).toEqual([
      {
        label: 'Other MACs',
        before: 'aa:bb:cc:00:00:02 (NIC 2)',
        after: 'aa:bb:cc:00:00:02 (NIC 2), aa:bb:cc:00:00:03',
      },
    ]);
    // The same list again is no change, and an item stored before there were
    // other MACs reads as none.
    expect(fieldChanges('item', before, { extraMacs: before.extraMacs })).toEqual([]);
    expect(fieldChanges('item', { id: 'i1' }, { extraMacs: [] })).toEqual([]);
  });

  it('labels a property’s access facts the way the form does', () => {
    const before = { id: 'p1', parking: '', entry: 'Front door', hours: '' };
    expect(
      fieldChanges('property', before, { parking: 'Lot B', entry: 'Front door', hours: '9–5' }),
    ).toEqual([
      { label: 'Parking', before: '', after: 'Lot B' },
      { label: 'Hours', before: '', after: '9–5' },
    ]);
    expect(fieldChanges('property', before, { entry: 'Front door' })).toEqual([]);
  });

  it('shows dropdown values by their labels', () => {
    expect(
      fieldChanges(
        'drop',
        { cableType: 'cat6', terminationType: 'rj45_keystone' },
        {
          cableType: 'cat6a',
          terminationType: 'rj45_keystone',
        },
      ),
    ).toEqual([{ label: 'Cable', before: 'Cat6', after: 'Cat6a' }]);
    // A room's kind of space reads as its dropdown says it, not as the stored word.
    expect(fieldChanges('room', { spaceType: 'interior' }, { spaceType: 'external' })).toEqual([
      { label: 'Type', before: 'Interior room', after: 'External location' },
    ]);
    // A run's test: the result by its label, the day and length as written.
    expect(
      fieldChanges(
        'drop',
        { testedOn: null, testResult: '', measuredLength: null },
        { testedOn: '2026-09-01', testResult: 'fail', measuredLength: 42 },
      ),
    ).toEqual([
      { label: 'Tested on', before: '', after: '2026-09-01' },
      { label: 'Test result', before: 'Not recorded', after: 'Fail' },
      { label: 'Measured length', before: '', after: '42' },
    ]);
  });

  it('follows an item into its type, details, ports and extras', () => {
    const before = {
      type: 'switch',
      name: 'Core',
      details: {
        portCount: 24,
        ports: [
          { number: 1, label: 'WAN', vlan: '', connectedTo: '', poe: false },
          { number: 2, label: 'Old', vlan: '10', connectedTo: '', poe: true },
        ],
      },
      extras: [
        { key: 'Asset tag', value: 'A-1' },
        { key: 'Warranty', value: '2027' },
      ],
    };
    const after = {
      details: {
        portCount: 24,
        ports: [
          { number: 1, label: 'WAN', vlan: '', connectedTo: '', poe: false },
          { number: 3, label: 'Uplink', vlan: '', connectedTo: 'Panel A', poe: false },
        ],
      },
      extras: [{ key: 'Asset tag', value: 'A-2' }],
    };
    expect(fieldChanges('item', before, { type: 'router' })).toEqual([
      { label: 'Type', before: 'Switch', after: 'Router' },
    ]);
    expect(fieldChanges('item', before, after)).toEqual([
      { label: 'Port 2 label', before: 'Old', after: '' },
      { label: 'Port 2 VLAN', before: '10', after: '' },
      { label: 'Port 2 PoE', before: 'Yes', after: 'No' },
      { label: 'Port 3 label', before: '', after: 'Uplink' },
      { label: 'Port 3 connected to', before: '', after: 'Panel A' },
      { label: 'Asset tag', before: 'A-1', after: 'A-2' },
      { label: 'Warranty', before: '2027', after: '' },
    ]);
  });

  it('names a port’s module change as the one line it reads as', () => {
    const port = { number: 49, label: '', vlan: '', connectedTo: '', poe: false };
    const module = {
      standard: '10GBASE-LR',
      partNumber: '',
      serial: 'F2210',
      wavelength: '',
      vendor: '',
    };
    expect(
      fieldChanges(
        'item',
        { type: 'switch', details: { ports: [port] } },
        { details: { ports: [{ ...port, module }] } },
      ),
    ).toEqual([{ label: 'Port 49 module', before: '', after: '10GBASE-LR · S/N F2210' }]);
    // A swapped optic is a change of serial on the same line.
    expect(
      fieldChanges(
        'item',
        { type: 'switch', details: { ports: [{ ...port, module }] } },
        { details: { ports: [{ ...port, module: { ...module, serial: 'G0001' } }] } },
      ),
    ).toEqual([
      {
        label: 'Port 49 module',
        before: '10GBASE-LR · S/N F2210',
        after: '10GBASE-LR · S/N G0001',
      },
    ]);
  });

  it('compares WAN links one by one, named by their label', () => {
    const fiber = {
      label: 'Fiber',
      isp: 'Quantum',
      mode: 'Static',
      ipAddress: '203.0.113.10',
      gateway: '203.0.113.9',
      vlan: '201',
      interfaceName: 'WAN1',
    };
    const lte = { ...fiber, label: '', isp: 'T-Mobile', mode: 'DHCP', vlan: '', ipAddress: '' };
    expect(
      fieldChanges(
        'item',
        { type: 'router', details: { wans: [fiber] } },
        { details: { wans: [{ ...fiber, vlan: '202' }, lte] } },
      ),
    ).toEqual([
      { label: 'Fiber VLAN tag', before: '201', after: '202' },
      { label: 'WAN 2 ISP', before: '', after: 'T-Mobile' },
      { label: 'WAN 2 address mode', before: '', after: 'DHCP' },
      { label: 'WAN 2 gateway', before: '', after: '203.0.113.9' },
      { label: 'WAN 2 interface', before: '', after: 'WAN1' },
    ]);
    expect(
      fieldChanges('item', { type: 'router', details: { wans: [fiber] } }, { details: {} }),
    ).toEqual([
      { label: 'Fiber label', before: 'Fiber', after: '' },
      { label: 'Fiber ISP', before: 'Quantum', after: '' },
      { label: 'Fiber address mode', before: 'Static', after: '' },
      { label: 'Fiber WAN IP', before: '203.0.113.10', after: '' },
      { label: 'Fiber gateway', before: '203.0.113.9', after: '' },
      { label: 'Fiber VLAN tag', before: '201', after: '' },
      { label: 'Fiber interface', before: 'WAN1', after: '' },
    ]);
  });

  it('labels the lifecycle the way the form does, the status by its word', () => {
    const before = {
      type: 'switch',
      status: 'installed',
      warrantyEnds: null,
      supportEnds: '2027-01-01',
      supplier: '',
      orderRef: 'PO-1',
    };
    expect(
      fieldChanges('item', before, {
        status: 'spare',
        purchasedOn: '2026-08-15',
        warrantyEnds: '2028-03-01',
        supportEnds: null,
        supplier: 'Ingram',
        orderRef: 'PO-1',
      }),
    ).toEqual([
      { label: 'Status', before: 'Installed', after: 'Spare' },
      { label: 'Purchased', before: '', after: '2026-08-15' },
      { label: 'Warranty ends', before: '', after: '2028-03-01' },
      { label: 'Support ends', before: '2027-01-01', after: '' },
      { label: 'Supplier', before: '', after: 'Ingram' },
    ]);
    // An item's status words are its own: a drop's "active" is not an item's.
    expect(fieldChanges('drop', { status: 'active' }, { status: 'spare' })).toEqual([
      { label: 'Status', before: 'Active', after: 'Spare' },
    ]);
  });

  it('names a port’s PoE draw and a switch’s budget', () => {
    const port = { number: 1, label: 'Cam', vlan: '', connectedTo: '', poe: true };
    expect(
      fieldChanges(
        'item',
        { type: 'switch', details: { ports: [port] } },
        { details: { poeBudgetWatts: 370, ports: [{ ...port, poeWatts: 15 }] } },
      ),
    ).toEqual([
      { label: 'PoE budget (W)', before: '', after: '370' },
      { label: 'Port 1 PoE W', before: '', after: '15' },
    ]);
    // A port saved again without watts, from a row that had none, is no change.
    expect(
      fieldChanges(
        'item',
        { type: 'switch', details: { ports: [port] } },
        { details: { ports: [port] } },
      ),
    ).toEqual([]);
  });

  it('compares radios one by one, by position', () => {
    const radio = { band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' };
    expect(
      fieldChanges(
        'item',
        { type: 'access_point', details: { radios: [radio] } },
        {
          details: {
            radios: [
              { ...radio, channel: '44' },
              { ...radio, band: '2.4 GHz', channel: '6' },
            ],
          },
        },
      ),
    ).toEqual([
      { label: 'Radio 1 channel', before: '36', after: '44' },
      { label: 'Radio 2 band', before: '', after: '2.4 GHz' },
      { label: 'Radio 2 channel', before: '', after: '6' },
      { label: 'Radio 2 width', before: '', after: '80' },
      { label: 'Radio 2 TX power', before: '', after: '20 dBm' },
    ]);
    expect(
      fieldChanges('item', { type: 'access_point', details: { radios: [radio] } }, { details: {} }),
    ).toEqual([
      { label: 'Radio 1 band', before: '5 GHz', after: '' },
      { label: 'Radio 1 channel', before: '36', after: '' },
      { label: 'Radio 1 width', before: '80', after: '' },
      { label: 'Radio 1 TX power', before: '20 dBm', after: '' },
    ]);
  });

  it('names a WAN link’s account and support number', () => {
    const fiber = {
      label: 'Fiber',
      isp: 'Quantum',
      mode: 'Static',
      ipAddress: '',
      gateway: '',
      vlan: '',
      interfaceName: '',
    };
    expect(
      fieldChanges(
        'item',
        { type: 'router', details: { wans: [fiber] } },
        {
          details: {
            wans: [{ ...fiber, accountNumber: '8841-2207', supportPhone: '800-555-0199' }],
          },
        },
      ),
    ).toEqual([
      { label: 'Fiber account number', before: '', after: '8841-2207' },
      { label: 'Fiber support phone', before: '', after: '800-555-0199' },
    ]);
  });

  it('falls back for an unlabeled enum, a missing list, an unknown type, and junk extras', () => {
    // A dropdown value with no label reads as its raw value.
    expect(fieldChanges('property', { kind: 'business' }, { kind: 'mystery' })).toEqual([
      { label: 'Type', before: 'Business', after: 'mystery' },
    ]);
    // A WAN list added where the before had none compares against empty.
    const wan = {
      label: 'Fiber',
      isp: 'Quantum',
      mode: 'Static',
      ipAddress: '',
      gateway: '',
      vlan: '',
      interfaceName: '',
    };
    expect(
      fieldChanges('item', { type: 'router', details: {} }, { details: { wans: [wan] } }),
    ).toEqual([
      { label: 'Fiber label', before: '', after: 'Fiber' },
      { label: 'Fiber ISP', before: '', after: 'Quantum' },
      { label: 'Fiber address mode', before: '', after: 'Static' },
    ]);
    // A type that is not a known item type reads as its raw value, not a label.
    expect(fieldChanges('item', { type: 'gone' }, { type: 'switch' })).toEqual([
      { label: 'Type', before: 'gone', after: 'Switch' },
    ]);
    // Non-array extras are treated as none, so an existing extra reads as removed.
    expect(
      fieldChanges(
        'item',
        { type: 'switch', extras: [{ key: 'Asset', value: 'A-1' }] },
        { extras: 'junk' },
      ),
    ).toEqual([{ label: 'Asset', before: 'A-1', after: '' }]);
    // An unchanged extra is not a change.
    expect(
      fieldChanges(
        'item',
        { type: 'switch', extras: [{ key: 'Asset', value: 'A-1' }] },
        { extras: [{ key: 'Asset', value: 'A-1' }] },
      ),
    ).toEqual([]);
  });

  it('labels type details by the type registry, lists included', () => {
    expect(
      fieldChanges(
        'item',
        { type: 'server_nas', details: { roles: ['DNS server'] } },
        { details: { roles: ['DNS server', 'DHCP server'] } },
      ),
    ).toEqual([{ label: 'Roles', before: 'DNS server', after: 'DNS server, DHCP server' }]);
    expect(fieldChanges('item', { type: 'server_nas', details: 'junk' }, { details: {} })).toEqual(
      [],
    );
  });
});

describe('showValue', () => {
  it('reads booleans, numbers, lists and nothing as words', () => {
    expect(showValue(true)).toBe('Yes');
    expect(showValue(false)).toBe('No');
    expect(showValue(3)).toBe('3');
    expect(showValue(['a', 'b'])).toBe('a, b');
    expect(showValue(null)).toBe('');
    expect(showValue({ type: 'item' })).toBe('{"type":"item"}');
  });

  it('cuts long text with an ellipsis', () => {
    const long = 'x'.repeat(HISTORY_VALUE_MAX_LENGTH + 20);
    expect(showValue(long)).toHaveLength(HISTORY_VALUE_MAX_LENGTH);
    expect(showValue(long).endsWith('…')).toBe(true);
  });
});

describe('describeCounts and changedLabels', () => {
  it('counts what a delete takes, singular and plural, or nothing', () => {
    expect(
      describeCounts({
        properties: 0,
        rooms: 2,
        racks: 1,
        items: 3,
        drops: 1,
        photos: 0,
        checklists: 0,
      }),
    ).toBe('2 rooms, 1 rack, 3 devices, 1 cable run');
    expect(
      describeCounts({
        properties: 1,
        rooms: 0,
        racks: 0,
        items: 0,
        drops: 0,
        photos: 0,
        checklists: 2,
      }),
    ).toBe('1 property, 2 checklists');
    expect(
      describeCounts({
        properties: 0,
        rooms: 0,
        racks: 0,
        items: 0,
        drops: 0,
        photos: 0,
        checklists: 0,
      }),
    ).toBe('');
  });

  it('joins the changed labels for a list line', () => {
    expect(
      changedLabels([
        { label: 'Name', before: 'a', after: 'b' },
        { label: 'Notes', before: '', after: 'c' },
      ]),
    ).toBe('Name, Notes');
  });
});

describe('contactChanges', () => {
  it('names the changed fields of a contact in form order, the preferred flag as Yes/No', () => {
    const before = { name: 'Ana', role: '', phone: '555-0100', email: '', preferred: false };
    expect(
      contactChanges(before, { phone: '555-0199', preferred: true, email: 'ana@x.test' }),
    ).toEqual([
      { label: 'Phone', before: '555-0100', after: '555-0199' },
      { label: 'Email', before: '', after: 'ana@x.test' },
      { label: 'Preferred', before: 'No', after: 'Yes' },
    ]);
    // Fields the patch leaves out, or repeats unchanged, are not changes.
    expect(contactChanges(before, { name: 'Ana', role: '' })).toEqual([]);
    expect(contactChanges(before, {})).toEqual([]);
  });
});

describe('articleChanges', () => {
  it('names the changed fields of an article in editor order', () => {
    const before = {
      title: 'Runbook',
      body: 'Old',
      template: '',
      folder: '',
      reviewBy: null,
      draft: false,
    };
    expect(articleChanges(before, { title: 'Outage runbook', body: 'New' })).toEqual([
      { label: 'Title', before: 'Runbook', after: 'Outage runbook' },
      { label: 'Body', before: 'Old', after: 'New' },
    ]);
    expect(articleChanges(before, { title: 'Runbook' })).toEqual([]);
  });

  it('names a move between folders, a review date, and a draft published', () => {
    const before = {
      title: 'Runbook',
      body: '',
      template: '',
      folder: 'Network',
      reviewBy: '2026-01-31',
      draft: true,
    };
    expect(articleChanges(before, { folder: 'Runbooks', reviewBy: null, draft: false })).toEqual([
      { label: 'Folder', before: 'Network', after: 'Runbooks' },
      { label: 'Review by', before: '2026-01-31', after: '' },
      { label: 'Draft', before: 'Yes', after: 'No' },
    ]);
    expect(articleChanges(before, { folder: 'Network', draft: true })).toEqual([]);
  });
});

describe('recordChanges', () => {
  it('names the changed fields of a record and shows the kind by its label', () => {
    const before: RecordInput = {
      kind: 'ssl_certificate',
      name: 'star.example',
      identifier: '',
      expiresOn: '2027-01-01',
      renewalNotes: '',
    };
    expect(recordChanges(before, { kind: 'domain', name: 'star.example.com' })).toEqual([
      { label: 'Kind', before: 'SSL certificate', after: 'Domain' },
      { label: 'Name', before: 'star.example', after: 'star.example.com' },
    ]);
    // The kind unchanged, and fields the patch omits, are not changes.
    expect(recordChanges(before, { kind: 'ssl_certificate', identifier: '' })).toEqual([]);
  });

  it('skips a missing kind but compares the expiry and renewal notes it carries', () => {
    const before: RecordInput = {
      kind: 'ssl_certificate',
      name: 'star.example',
      identifier: '',
      expiresOn: '2027-01-01',
      renewalNotes: '',
    };
    // No kind in the patch: no kind change is reported.
    expect(recordChanges(before, { name: 'renamed' })).toEqual([
      { label: 'Name', before: 'star.example', after: 'renamed' },
    ]);
    // Expiry and renewal notes are compared when the patch carries them.
    expect(
      recordChanges(before, { expiresOn: '2028-01-01', renewalNotes: 'Auto-renew on' }),
    ).toEqual([
      { label: 'Expiry', before: '2027-01-01', after: '2028-01-01' },
      { label: 'Renewal notes', before: '', after: 'Auto-renew on' },
    ]);
  });
});
