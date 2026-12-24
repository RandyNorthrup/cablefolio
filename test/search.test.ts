// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS, SEARCH_RESULT_LIMIT } from '../shared/constants.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { createSite, photoForm, type Site } from './site.ts';
import type { SearchResponse, SearchResult } from '../shared/schemas/search.ts';

// Search against the real Worker: one query finds nodes of every kind by the
// text people remember, says which field matched, and carries the path down
// to the node's container.

const PHOTO_EDGE = 64;

let api: ApiClient;
let site: Site;

async function find(query: string): Promise<SearchResponse> {
  return await api<SearchResponse>(`/api/search?q=${encodeURIComponent(query)}`);
}

function names(result: SearchResult): string[] {
  return result.path.map((entry) => entry.name);
}

/** The one result a query has, or a failure naming the query. */
async function only(query: string): Promise<SearchResult> {
  const { results } = await find(query);
  expect(results).toHaveLength(1);
  const [result] = results;
  if (result === undefined) {
    throw new Error(`no result for ${query}`);
  }
  return result;
}

async function matches(query: string): Promise<string[]> {
  const { results } = await find(query);
  return results.map((result) => result.matched);
}

beforeAll(async () => {
  api = apiClient(await login());
  site = await createSite(api, {
    client: 'Harbor Dental',
    property: 'Harbor Clinic',
    room: 'Closet',
    rack: 'Rack A',
    item: 'Core switch',
  });
  await api(
    `/api/racks/${site.rack}/items`,
    {
      method: 'POST',
      json: {
        type: 'switch',
        name: 'Edge switch',
        make: 'Netgear',
        model: 'GS324',
        serial: 'SN-4471',
        ipAddress: '10.0.0.2',
        macAddress: '',
        firmware: '',
        locationNote: '',
        supplier: 'Ingram Micro',
        orderRef: 'PO-4471',
        details: {
          portCount: 24,
          ports: [
            { number: 1, label: 'Uplink to ISP', vlan: '', connectedTo: '', poe: false },
            // The optic in the uplink cage, found by its part and serial.
            {
              number: 2,
              label: '',
              vlan: '',
              connectedTo: '',
              poe: false,
              connector: 'SFP+',
              module: {
                standard: '10GBASE-LR',
                partNumber: 'FTLX1471',
                serial: 'XQ7Y0021',
                wavelength: '1310 nm',
                vendor: 'Finisar',
              },
            },
          ],
        },
        extras: [{ key: 'Asset tag', value: 'HD-0042' }],
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/items`,
    {
      method: 'POST',
      json: {
        type: 'access_point',
        name: 'Lobby AP',
        make: '',
        model: '',
        serial: '',
        ipAddress: '',
        // Stored the way it was typed, hyphens and capitals, so a search in any
        // other format has to compare digits to find it.
        macAddress: 'A4-5E-60-12-34-56',
        firmware: '',
        locationNote: '',
        details: {
          radios: [
            { band: '2.4 GHz', channel: '6', width: '20', txPower: '' },
            { band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' },
          ],
        },
        extras: [],
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/items`,
    {
      method: 'POST',
      json: {
        type: 'router',
        name: 'Edge router',
        make: '',
        model: '',
        serial: '',
        ipAddress: '',
        macAddress: '',
        // A second WAN port's own address.
        extraMacs: [{ mac: '00-1B-44-11-3A-B7', label: 'WAN 2' }],
        firmware: '',
        locationNote: '',
        details: {
          wans: [
            {
              label: 'Fiber',
              isp: 'Quantum Fiber',
              mode: 'PPPoE',
              ipAddress: '203.0.113.10',
              gateway: '',
              vlan: '201',
              interfaceName: '',
              accountNumber: '8841-2207',
              supportPhone: '800-555-0199',
            },
          ],
        },
        extras: [],
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-07',
        lengthValue: null,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: 'Patch panel rear',
        fromNode: null,
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-08',
        cableId: 'TRK-4410',
        lengthValue: null,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: 'Wall plate 3',
        fromNode: null,
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/notes`,
    { method: 'POST', json: { body: 'Key is in the lockbox\nunder the ceiling tile' } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/notes`,
    { method: 'POST', json: { body: 'Ceiling tile replaced' } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/clients/${site.client}/notes`,
    { method: 'POST', json: { body: 'Harbor Dental moved to the new building' } },
    HTTP_STATUS.CREATED,
  );
  // A tagged photo on the rack, and an archived one whose tag must not be found.
  await api(
    `/api/racks/${site.rack}/photos`,
    {
      method: 'POST',
      body: photoForm(
        jpegHeader(PHOTO_EDGE, PHOTO_EDGE),
        jpegHeader(PHOTO_EDGE, PHOTO_EDGE),
        'Rack A from the door',
        'image/jpeg',
        { tags: '["rack rear","damage"]' },
      ),
    },
    HTTP_STATUS.CREATED,
  );
  const { photo } = await api<{ photo: { id: string } }>(
    `/api/rooms/${site.room}/photos`,
    {
      method: 'POST',
      body: photoForm(
        jpegHeader(PHOTO_EDGE, PHOTO_EDGE),
        jpegHeader(PHOTO_EDGE, PHOTO_EDGE),
        'Old closet',
        'image/jpeg',
        { tags: '["retired"]' },
      ),
    },
    HTTP_STATUS.CREATED,
  );
  await api(`/api/photos/${photo.id}/archive`, {
    method: 'POST',
    json: { reason: 'Closet rebuilt' },
  });
});

describe('GET /api/search', () => {
  it('needs a session and at least two characters', async () => {
    const anonymous = await call('/api/search?q=harbor');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const short = await api<{ message: string }>('/api/search?q=h', {}, HTTP_STATUS.BAD_REQUEST);
    expect(short.message).toContain('at least 2 characters');
    const blank = await api<{ message: string }>(
      '/api/search?q=%20%20',
      {},
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(blank.message).toContain('at least 2 characters');
  });

  it('finds clients and properties by name, regardless of case, with the path above them', async () => {
    const { results, truncated } = await find('HARBOR');
    expect(truncated).toBe(false);
    expect(results).toContainEqual({
      type: 'client',
      id: site.client,
      name: 'Harbor Dental',
      matched: 'Name Harbor Dental',
      path: [],
      // Nothing here is archived; test/archive.test.ts finds one that is.
      archived: false,
    });
    const property = results.find((result) => result.type === 'property');
    expect(property?.matched).toBe('Name Harbor Clinic');
    expect(property === undefined ? [] : names(property)).toEqual(['Harbor Dental']);
  });

  it('finds devices by address, serial, port label and extra, down to the rack', async () => {
    const byAddress = await only('10.0.0');
    expect(byAddress.matched).toBe('IP 10.0.0.2');
    expect(byAddress.name).toBe('Edge switch');
    expect(names(byAddress)).toEqual(['Harbor Dental', 'Harbor Clinic', 'Closet', 'Rack A']);

    expect(await matches('sn-447')).toEqual(['Serial SN-4471']);
    expect(await matches('uplink')).toEqual(['Port 1 label Uplink to ISP']);
    // The module in a port's cage: its serial and its part number.
    expect(await matches('xq7y0')).toEqual(['Port 2 module serial XQ7Y0021']);
    expect(await matches('ftlx14')).toEqual(['Port 2 module part number FTLX1471']);
    expect(await matches('hd-0042')).toEqual(['Asset tag HD-0042']);
    // A WAN link's cells are searchable and named after the link.
    expect(await matches('203.0.113')).toEqual(['Fiber IP 203.0.113.10']);
    expect(await matches('quantum')).toEqual(['Fiber ISP Quantum Fiber']);
    expect(await matches('8841-22')).toEqual(['Fiber account number 8841-2207']);
    // So are the supplier and the order reference, and each radio's cells.
    expect(await matches('ingram')).toEqual(['Supplier Ingram Micro']);
    expect(await matches('po-4471')).toEqual(['Order PO-4471']);
    expect(await matches('20 dbm')).toEqual(['Radio 2 TX power 20 dBm']);
  });

  it('opens a match on a port at the part of the device that lists its ports', async () => {
    const byPort = await only('uplink');
    expect(byPort.href).toBe(`/items/${byPort.id}/connections`);
    const byModule = await only('xq7y0');
    expect(byModule.href).toBe(byPort.href);
    // What the overview shows opens the overview.
    const byAddress = await only('10.0.0');
    const byProvider = await only('quantum');
    expect([byAddress.href, byProvider.href]).toEqual([undefined, undefined]);
  });

  it('finds cable runs by label and origin, inside their room', async () => {
    const byLabel = await only('d-07');
    expect([byLabel.type, byLabel.matched]).toEqual(['drop', 'Label D-07']);
    expect(names(byLabel)).toEqual(['Harbor Dental', 'Harbor Clinic', 'Closet']);
    expect(await matches('panel rear')).toEqual(['From Patch panel rear']);
  });

  it('finds a run by its cable ID', async () => {
    const byCableId = await only('trk-4410');
    expect([byCableId.type, byCableId.name, byCableId.matched]).toEqual([
      'drop',
      'D-08',
      'Cable ID TRK-4410',
    ]);
    expect(names(byCableId)).toEqual(['Harbor Dental', 'Harbor Clinic', 'Closet']);
    expect(await matches('trk-44')).toEqual(['Cable ID TRK-4410']);
    expect(await matches('trk-4411')).toEqual([]);
  });

  it('finds a device by its MAC whatever separators the query and the record use', async () => {
    const bare = await only('A45E60123456');
    expect([bare.type, bare.name, bare.matched]).toEqual([
      'item',
      'Lobby AP',
      'MAC A4-5E-60-12-34-56',
    ]);
    expect(await matches('a4:5e:60:12:34:56')).toEqual(['MAC A4-5E-60-12-34-56']);
    expect(await matches('a45e.6012.3456')).toEqual(['MAC A4-5E-60-12-34-56']);
    // The tail of a sticker is enough once it carries three octets.
    expect(await matches('12:34:56')).toEqual(['MAC A4-5E-60-12-34-56']);
    // One digit off, or too short to be told from a word, finds nothing.
    expect(await matches('a45e60123457')).toEqual([]);
    expect(await matches('5e:60')).toEqual([]);
  });

  it('finds a device by one of its other MACs, or the port it names, never the list’s own keys', async () => {
    const byDigits = await only('001B44113AB7');
    expect([byDigits.name, byDigits.matched]).toEqual([
      'Edge router',
      'MAC 00:1b:44:11:3a:b7 (WAN 2)',
    ]);
    expect(await matches('00:1b:44:11:3a')).toEqual(['MAC 00:1b:44:11:3a:b7 (WAN 2)']);
    expect(await matches('wan 2')).toEqual(['MAC 00:1b:44:11:3a:b7 (WAN 2)']);
    expect(await matches('001b44113ab8')).toEqual([]);
    expect(await matches('"mac"')).toEqual([]);
  });

  it('finds a node by its notes, once, with the newest matching note’s first line', async () => {
    // Two notes on the closet mention the ceiling: one hit, from the newer note.
    const byNote = await only('ceiling');
    expect([byNote.type, byNote.name, byNote.matched]).toEqual([
      'room',
      'Closet',
      'Note Ceiling tile replaced',
    ]);
    expect(names(byNote)).toEqual(['Harbor Dental', 'Harbor Clinic']);
    // A multi-line note is matched anywhere but shown by its first line.
    expect(await matches('lockbox')).toEqual(['Note Key is in the lockbox']);
    // A node found by its own columns is not listed a second time for its note.
    const { results } = await find('harbor dental');
    expect(results.filter((result) => result.type === 'client')).toHaveLength(1);
    expect(results.find((result) => result.type === 'client')?.matched).toBe('Name Harbor Dental');
    expect(await matches('new building')).toEqual(['Note Harbor Dental moved to the new building']);
  });

  it('finds a node by a tag on one of its current photos', async () => {
    const byTag = await only('rack rear');
    expect([byTag.type, byTag.name, byTag.matched]).toEqual([
      'rack',
      'Rack A',
      'Photo tag rack rear',
    ]);
    expect(names(byTag)).toEqual(['Harbor Dental', 'Harbor Clinic', 'Closet']);
    // The tag that actually matched is named, not the first one on the photo.
    expect(await matches('damage')).toEqual(['Photo tag damage']);
    // An archived photo's tags are not a way to find anything.
    expect(await matches('retired')).toEqual([]);
    // Punctuation of the stored JSON array is not a tag, so no photo hit
    // comes back for it (other tables match it in their own JSON columns).
    const punctuation = await matches('","');
    expect(punctuation.filter((matched) => matched.startsWith('Photo tag'))).toEqual([]);
  });

  it('names a device’s own type, however it was found, and no other node’s', async () => {
    // Found by its own column: the list draws a switch, not a generic device.
    const switchHit = await only('10.0.0');
    expect(switchHit.itemType).toBe('switch');
    const apHit = await only('A45E60123456');
    expect(apHit.itemType).toBe('access_point');
    // Found by a note on it: the type is asked after the hits are gathered.
    await api(
      `/api/items/${site.item}/notes`,
      { method: 'POST', json: { body: 'Fan bearing whines under load' } },
      HTTP_STATUS.CREATED,
    );
    const byNote = await only('bearing whines');
    expect([byNote.type, byNote.name, byNote.itemType]).toEqual(['item', 'Core switch', 'switch']);
    // A room, a rack, a client, or a run is not a device and carries no type.
    const { results } = await find('harbor');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((result) => result.itemType === undefined)).toBe(true);
    const dropHit = await only('d-07');
    expect(dropHit.itemType).toBeUndefined();
  });

  it('finds notes and work orders by PSA ticket reference', async () => {
    await api(
      `/api/items/${site.item}/notes`,
      {
        method: 'POST',
        json: { body: 'Swapped SFP transceiver', ticketRef: 'HALO-7741' },
      },
      HTTP_STATUS.CREATED,
    );
    const noteHit = await only('halo-7741');
    expect(noteHit.type).toBe('item');
    expect(noteHit.id).toBe(site.item);
    expect(noteHit.matched).toContain('HALO-7741');

    await api(
      `/api/properties/${site.property}/work-orders`,
      {
        method: 'POST',
        json: { title: 'IDF tidy-up', ticketRef: 'SYNC-8820' },
      },
      HTTP_STATUS.CREATED,
    );
    const woHit = await only('sync-8820');
    expect(woHit.type).toBe('property');
    expect(woHit.id).toBe(site.property);
    expect(woHit.matched).toContain('Ticket SYNC-8820');
    expect(await matches('SYNC-9999')).toEqual([]);
  });

  it('finds circuit IDs, account numbers, outlet faceplate/jack labels, serials, and notes', async () => {
    await api(
      `/api/clients/${site.client}/circuits`,
      {
        method: 'POST',
        json: {
          provider: 'Lumen Fiber',
          reference: 'CKT-904821-DIA',
          bandwidthDownMbps: 1000,
          bandwidthUpMbps: 1000,
          accountNumber: 'ACCT-77312',
          handoff: 'RJ45 copper',
          aEnd: 'MDF Demarc B',
          zEnd: 'Suite 200',
          supportPhone: '800-555-0199',
          contractStart: '',
          contractEnd: '',
          notes: 'BGP peer ASN 64512',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const byCircuitId = await only('ckt-904821-dia');
    expect(byCircuitId.type).toBe('client');
    expect(byCircuitId.id).toBe(site.client);
    expect(byCircuitId.matched).toBe('Circuit Lumen Fiber · ID CKT-904821-DIA');
    expect(byCircuitId.href).toBe(`/clients/${site.client}/network`);
    const byAccount = await only('acct-77312');
    expect(byAccount.matched).toBe('Circuit Lumen Fiber · account ACCT-77312');
    const byDemarc = await only('mdf demarc b');
    expect(byDemarc.matched).toBe('Circuit Lumen Fiber · A-end MDF Demarc B');
    expect(await matches('CKT-000000-NONE')).toEqual([]);

    // Wall outlet faceplate & individual jack labels.
    const outlet = await api<{ item: { id: string } }>(
      `/api/rooms/${site.room}/items`,
      {
        method: 'POST',
        json: {
          type: 'outlet',
          name: 'Conf table box',
          make: '',
          model: '',
          serial: 'OUT-SN-3319',
          ipAddress: '',
          macAddress: '',
          firmware: '',
          locationNote: '',
          extras: [],
          details: {
            faceplate: 'FP-2B-WEST',
            ports: [
              { number: 1, label: 'JACK-2B-01', vlan: '', connectedTo: '', poe: false },
              { number: 2, label: 'JACK-2B-02', vlan: '', connectedTo: '', poe: false },
            ],
          },
        },
      },
      HTTP_STATUS.CREATED,
    );
    const byFaceplate = await only('fp-2b-west');
    expect(byFaceplate.id).toBe(outlet.item.id);
    const byJack = await only('jack-2b-02');
    expect(byJack.id).toBe(outlet.item.id);
    expect(byJack.matched).toContain('JACK-2B-02');
    const bySerial = await only('out-sn-3319');
    expect(bySerial.id).toBe(outlet.item.id);
  });

  it('finds a name past fifty bytes, whole and in any alphabet', async () => {
    const long = 'Maple Hollow Community Library and Learning Center, North Annex';
    const kana = '中央図書館ネットワーク機器室および倉庫';
    for (const name of [long, kana]) {
      await api(
        `/api/properties/${site.property}/rooms`,
        { method: 'POST', json: { name, floor: '' } },
        HTTP_STATUS.CREATED,
      );
      const hit = await only(name);
      expect(hit.name).toBe(name);
    }
  });

  it('treats LIKE wildcards as plain text', async () => {
    expect(await matches('d_07')).toEqual([]);
    expect(await matches('%%')).toEqual([]);
    expect(await matches('10.0.0.2%')).toEqual([]);
  });

  it('caps the list and says when more matched', async () => {
    const extra = SEARCH_RESULT_LIMIT + 1;
    for (let index = 0; index < extra; index += 1) {
      await api(
        `/api/properties/${site.property}/rooms`,
        { method: 'POST', json: { name: `Bulk room ${String(index)}`, floor: '' } },
        HTTP_STATUS.CREATED,
      );
    }
    const { results, truncated } = await find('bulk room');
    expect(results).toHaveLength(SEARCH_RESULT_LIMIT);
    expect(truncated).toBe(true);
    expect(results.every((result) => result.type === 'room')).toBe(true);
  });
});
