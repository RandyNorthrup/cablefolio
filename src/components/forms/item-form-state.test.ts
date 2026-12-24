// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { ap, switchItem } from '../../test-utils/fixtures.ts';
import {
  EMPTY_PORT_ROW,
  EMPTY_TRANSCEIVER,
  fromPreset,
  initialItemState,
  retype,
  toItemInput,
  toPresetInput,
} from './item-form-state.ts';
import type { ItemPreset } from '../../../shared/schemas/item-preset.ts';

describe('item form state', () => {
  it('seeds every registry field for a new item', () => {
    const state = initialItemState('switch');
    expect(state.details).toEqual({
      // A switch always has ports: the required choice seeds the lowest count.
      portCount: '4',
      poe: false,
      poeBudgetWatts: '',
      managed: false,
      ports: [],
      // The power draw every powered type records, blank until typed.
      drawWatts: '',
    });
    expect(state.name).toBe('');
    // A new item is installed, with nothing known of its purchase or cover.
    expect(state.status).toBe('installed');
    expect(state.warrantyEnds).toBe('');
    expect(state.supplier).toBe('');
  });

  it('seeds from an existing item, stringifying numbers, ports, and dates', () => {
    const state = initialItemState('switch', {
      ...switchItem,
      status: 'spare',
      warrantyEnds: '2028-03-01',
      supplier: 'Ingram',
      details: {
        ...switchItem.details,
        poeBudgetWatts: 370,
        ports: [
          {
            number: 1,
            label: 'AP Lobby',
            vlan: '10',
            connectedTo: 'AP-1',
            poe: true,
            poeWatts: 15,
          },
        ],
      },
    });
    expect(state.details['portCount']).toBe('24');
    expect(state.details['poe']).toBe(true);
    expect(state.details['poeBudgetWatts']).toBe('370');
    expect(state.details['ports']).toEqual([
      {
        number: '1',
        label: 'AP Lobby',
        vlan: '10',
        connectedTo: 'AP-1',
        poe: true,
        poeWatts: '15',
        // The port carried no new fields, so each reads its default; a stored
        // poe:true (before C4) reads as the 'auto' PoE mode.
        connector: '',
        speed: '',
        duplex: '',
        enabled: true,
        mode: 'access',
        taggedVlans: '',
        poeMode: 'auto',
        positions: '',
        // No module in its cage: every field blank.
        module: EMPTY_TRANSCEIVER,
      },
    ]);
    expect(state.extras).toEqual([{ key: 'Warranty', value: '2028' }]);
    expect(state.status).toBe('spare');
    expect(state.warrantyEnds).toBe('2028-03-01');
    expect(state.purchasedOn).toBe('');
    expect(state.supplier).toBe('Ingram');
    // A port recorded before watts existed reads as blank, not as 0.
    expect(initialItemState('switch', switchItem).details['ports']).toEqual([
      {
        number: '1',
        label: 'AP Lobby',
        vlan: '10',
        connectedTo: 'AP-1',
        poe: true,
        poeWatts: '',
        connector: '',
        speed: '',
        duplex: '',
        enabled: true,
        mode: 'access',
        taggedVlans: '',
        poeMode: 'auto',
        positions: '',
        module: EMPTY_TRANSCEIVER,
      },
    ]);
  });

  it('converts back to the API shape, omitting empty numbers, text, and dates', () => {
    const input = toItemInput(initialItemState('switch', switchItem));
    expect(input.details).toEqual({
      portCount: 24,
      poe: true,
      managed: true,
      // A stored poe:true port now also carries the migrated PoE mode.
      ports: [
        {
          number: 1,
          label: 'AP Lobby',
          vlan: '10',
          connectedTo: 'AP-1',
          poe: true,
          poeMode: 'auto',
        },
      ],
    });
    expect(input).toMatchObject({
      status: 'installed',
      purchasedOn: null,
      installedOn: null,
      warrantyEnds: null,
      supportEnds: null,
      supplier: '',
      orderRef: '',
    });
    const blank = toItemInput(initialItemState('ups'));
    expect(blank.details).toEqual({});
    // Typed watts and dates go through as numbers and dates.
    const state = initialItemState('switch', switchItem);
    const filled = toItemInput({
      ...state,
      status: 'planned',
      installedOn: ' 2026-09-06 ',
      details: {
        ...state.details,
        poeBudgetWatts: '370',
        ports: [
          { ...EMPTY_PORT_ROW, number: '1', poeMode: 'auto', poe: true, poeWatts: '15.4' },
          { ...EMPTY_PORT_ROW, number: '2', label: 'Cam' },
        ],
      },
    });
    expect(filled.status).toBe('planned');
    expect(filled.installedOn).toBe('2026-09-06');
    expect(filled.details['poeBudgetWatts']).toBe(370);
    // `poe` is derived from the PoE mode; a port left at the defaults sends none of the new fields.
    expect(filled.details['ports']).toEqual([
      {
        number: 1,
        label: '',
        vlan: '',
        connectedTo: '',
        poe: true,
        poeWatts: 15.4,
        poeMode: 'auto',
      },
      { number: 2, label: 'Cam', vlan: '', connectedTo: '', poe: false },
    ]);
  });

  it('reads a port’s module into the form and sends it back trimmed, or not at all when blank', () => {
    const module = {
      standard: '10GBASE-LR',
      partNumber: 'SFP-10GLR-31',
      serial: 'F2210',
      wavelength: '1310 nm',
      vendor: 'FS',
    };
    const fitted = {
      ...switchItem,
      details: {
        portCount: 24,
        ports: [
          {
            number: 24,
            label: '',
            vlan: '',
            connectedTo: '',
            poe: false,
            connector: 'SFP+',
            module,
          },
        ],
      },
    };
    const state = initialItemState('switch', fitted);
    const rows = state.details['ports'];
    expect(Array.isArray(rows) ? rows[0] : undefined).toMatchObject({ number: '24', module });
    const sent = toItemInput({
      ...state,
      details: {
        ...state.details,
        ports: [
          { ...EMPTY_PORT_ROW, number: '24', module: { ...module, serial: ' F2210 ' } },
          { ...EMPTY_PORT_ROW, number: '23', label: 'Spare', module: EMPTY_TRANSCEIVER },
        ],
      },
    });
    expect(sent.details['ports']).toEqual([
      { number: 24, label: '', vlan: '', connectedTo: '', poe: false, module },
      { number: 23, label: 'Spare', vlan: '', connectedTo: '', poe: false },
    ]);
  });

  it('keeps shared field values across a type change and drops the rest', () => {
    const state = initialItemState('camera');
    const filled = { ...state, details: { ...state.details, poe: true, resolution: '4K' } };
    const asAp = retype(filled, 'access_point');
    expect(asAp.type).toBe('access_point');
    expect(asAp.details['poe']).toBe(true);
    expect(asAp.details['resolution']).toBeUndefined();
    expect(asAp.details['ssids']).toEqual([]);
    expect(asAp.details['radios']).toEqual([]);
  });

  it('carries radios as rows and leaves blank ones out of the payload', () => {
    const state = initialItemState('access_point', {
      ...ap,
      details: {
        ssids: ['0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d'],
        radios: [{ band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' }],
      },
    });
    expect(state.details['radios']).toEqual([
      { band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' },
    ]);
    const input = toItemInput({
      ...state,
      details: {
        ...state.details,
        radios: [
          { band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' },
          { band: '', channel: '', width: '', txPower: '' },
        ],
      },
    });
    expect(input.details['radios']).toEqual([
      { band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' },
    ]);
    // An access point with no radios sends none, rather than an empty list.
    expect(toItemInput(initialItemState('access_point')).details).toEqual({ poe: false });
  });

  it('reads a WAN link recorded before the account fields as blank there', () => {
    const state = initialItemState('router', {
      ...ap,
      type: 'router',
      details: {
        wans: [
          {
            label: 'Fiber',
            isp: 'Quantum',
            mode: 'Static',
            ipAddress: '',
            gateway: '',
            vlan: '',
            interfaceName: '',
          },
        ],
      },
    });
    expect(state.details['wans']).toEqual([
      {
        label: 'Fiber',
        isp: 'Quantum',
        mode: 'Static',
        ipAddress: '',
        gateway: '',
        vlan: '',
        interfaceName: '',
        accountNumber: '',
        supportPhone: '',
        // The circuit a link lands on is blank until one is chosen.
        circuitId: '',
      },
    ]);
  });

  it('round-trips a port connector, speed, enabled flag, VLAN mode, tags, and PoE mode', () => {
    const seeded = initialItemState('switch', {
      ...switchItem,
      details: {
        ...switchItem.details,
        ports: [
          {
            number: 1,
            label: '',
            vlan: '10',
            connectedTo: '',
            poe: false,
            connector: 'SFP+',
            speed: '10G',
            duplex: 'full',
            enabled: false,
            mode: 'trunk',
            taggedVlans: '20, 30',
            poeMode: 'bt',
          },
          // An access port with stray tags drops them; a bare port sends none of the new fields.
          {
            number: 2,
            label: '',
            vlan: '',
            connectedTo: '',
            poe: false,
            mode: 'access',
            taggedVlans: '99',
          },
          { number: 3, label: '', vlan: '', connectedTo: '', poe: false },
        ],
      },
    });
    expect(toItemInput(seeded).details['ports']).toEqual([
      {
        number: 1,
        label: '',
        vlan: '10',
        connectedTo: '',
        // `poe` is derived from the PoE mode; the disabled flag and trunk tags carry through.
        poe: true,
        connector: 'SFP+',
        speed: '10G',
        duplex: 'full',
        enabled: false,
        mode: 'trunk',
        taggedVlans: '20, 30',
        poeMode: 'bt',
      },
      { number: 2, label: '', vlan: '', connectedTo: '', poe: false },
      { number: 3, label: '', vlan: '', connectedTo: '', poe: false },
    ]);
  });
});

const AT = '2026-09-06T00:00:00.000Z';

const apPreset: ItemPreset = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'UniFi U6-Pro',
  type: 'access_point',
  make: 'Ubiquiti',
  model: 'U6-Pro',
  units: 2,
  // A preset is a model, never a site: migration 0058 left no SSIDs on one.
  details: { mountLocation: 'Ceiling' },
  extras: [{ key: 'Warranty', value: '5 years' }],
  pictureUpdatedAt: null,
  saleEnds: null,
  supportEnds: null,
  createdBy: null,
  username: 'randy',
  displayName: '',
  createdAt: AT,
  updatedAt: AT,
};

describe('starting a device from a preset', () => {
  it('fills in the model and leaves what names this one device alone', () => {
    const typed = {
      ...initialItemState('switch'),
      name: 'AP-7',
      serial: 'SN-1',
      ipAddress: '10.0.0.9',
      macAddress: 'aa:bb:cc:dd:ee:ff',
    };
    const seeded = fromPreset(typed, apPreset);
    expect(seeded.type).toBe('access_point');
    expect(seeded.make).toBe('Ubiquiti');
    expect(seeded.model).toBe('U6-Pro');
    expect(seeded.units).toBe('2');
    expect(seeded.details).toEqual({
      ssids: [],
      mountLocation: 'Ceiling',
      // The mounting fields J3 added start blank, like every other field the
      // preset does not name.
      mountHeight: '',
      mountHeightUnit: '',
      antennaType: '',
      antennaOrientation: '',
      radios: [],
      poe: false,
      // So does the power draw.
      drawWatts: '',
    });
    expect(seeded.extras).toEqual([{ key: 'Warranty', value: '5 years' }]);
    // Nothing the person already typed about this device is disturbed.
    expect(seeded.name).toBe('AP-7');
    expect(seeded.serial).toBe('SN-1');
    expect(seeded.ipAddress).toBe('10.0.0.9');
    expect(seeded.macAddress).toBe('aa:bb:cc:dd:ee:ff');
  });

  it('keeps a cost in whole cents and refuses a figure that is not one', () => {
    const state = initialItemState('switch');
    expect(toItemInput({ ...state, cost: '1299' }).costCents).toBe(129_900);
    expect(toItemInput({ ...state, cost: '12.34' }).costCents).toBe(1234);
    // Nothing typed, and text that is not a figure, are both "not recorded"
    // rather than zero: a device with no cost has not cost nothing.
    expect(toItemInput({ ...state, cost: '' }).costCents).toBeNull();
    expect(toItemInput({ ...state, cost: 'free' }).costCents).toBeNull();
    expect(toItemInput({ ...state, cost: '-5' }).costCents).toBeNull();
    // What comes back into the form is what went in.
    expect(initialItemState('switch', { costCents: 129_900 }).cost).toBe('1299.00');
    expect(initialItemState('switch', { costCents: null }).cost).toBe('');
  });

  it('leaves the height unset when the preset has none', () => {
    const seeded = fromPreset(initialItemState('switch'), { ...apPreset, units: null });
    expect(seeded.units).toBe('');
  });
});

describe('saving form state as a preset', () => {
  it('takes the model fields under the preset name and nothing that names a device', () => {
    const state = {
      ...initialItemState('switch', switchItem),
      name: 'Core switch',
      serial: 'SN-9',
      ipAddress: '10.0.0.2',
      units: '1',
    };
    // The device's own support end is its contract, never the model's.
    const dated = { ...state, supportEnds: '2026-01-31', warrantyEnds: '2026-02-28' };
    const input = toPresetInput('UniFi USW-24', dated, { saleEnds: '', supportEnds: '' });
    expect(input).toEqual({
      name: 'UniFi USW-24',
      type: 'switch',
      make: 'Ubiquiti',
      model: '',
      units: 1,
      details: {
        portCount: 24,
        poe: true,
        managed: true,
        ports: [
          {
            number: 1,
            label: 'AP Lobby',
            vlan: '10',
            connectedTo: 'AP-1',
            poe: true,
            poeMode: 'auto',
          },
        ],
      },
      extras: [{ key: 'Warranty', value: '2028' }],
      saleEnds: null,
      supportEnds: null,
    });
    expect(Object.keys(input)).not.toContain('serial');
  });

  it('takes the model’s vendor dates from the preset form’s own fields', () => {
    const state = { ...initialItemState('switch', switchItem), supportEnds: '2026-01-31' };
    const input = toPresetInput('UniFi USW-24', state, {
      saleEnds: '2025-06-30',
      supportEnds: ' 2029-12-31 ',
    });
    expect(input.saleEnds).toBe('2025-06-30');
    expect(input.supportEnds).toBe('2029-12-31');
    expect(input.supportEnds).not.toBe('2026-01-31');
  });
});
