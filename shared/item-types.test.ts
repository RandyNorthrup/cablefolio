// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { LENGTH_UNITS } from './cable.ts';
import {
  ANTENNA_ORIENTATIONS,
  ANTENNA_TYPES,
  MOUNT_HEIGHT_MAX,
  PANEL_MAX_ZONES,
  PORT_POE_MAX_WATTS,
  RADIOS_MAX_ENTRIES,
  SCREEN_DIAGONAL_MAX_INCHES,
  SHORT_TEXT_MAX_LENGTH,
  SWITCH_POE_BUDGET_MAX_WATTS,
  DEVICE_DRAW_MAX_WATTS,
  POWER_CAPACITY_MAX_WATTS,
} from './constants.ts';
import {
  type Cassette,
  cassetteOfPort,
  cassettePortCount,
  connectorFamily,
  connectorsMate,
  converterConnectorAt,
  converterSideOfPort,
  declaresConverterSides,
  detailsSchemaFor,
  displayedPortNumber,
  DRAW_WATTS_FIELD,
  drawsPower,
  extrasSchema,
  hasTransceiver,
  isCassetteList,
  isMediaConverter,
  isPanel,
  isRackOnly,
  ITEM_TYPE_DEFINITIONS,
  ITEM_TYPES,
  PANEL_TYPES,
  panelCassetteCapacity,
  panelCassettes,
  panelNumbering,
  portEnabled,
  portLabel,
  portMode,
  portPoeMode,
  portPositions,
  RACK_ITEM_TYPES,
  RACK_ONLY_TYPES,
  rearFacingPort,
  transceiverText,
} from './item-types.ts';

describe('item type registry', () => {
  it('defines a label and fields for every type', () => {
    for (const type of ITEM_TYPES) {
      const definition = ITEM_TYPE_DEFINITIONS[type];
      expect(definition.label.length).toBeGreaterThan(0);
      const keys = definition.fields.map((field) => field.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('marks exactly the rack-mounted parts as rack-only', () => {
    expect([...RACK_ONLY_TYPES].toSorted()).toEqual(
      ['blank_panel', 'cable_manager', 'drawer', 'patch_panel', 'power_strip', 'shelf'].toSorted(),
    );
    expect(isRackOnly('switch')).toBe(false);
    expect(isRackOnly('shelf')).toBe(true);
  });

  it('offers a rack its own gear first, then every other type once', () => {
    expect(RACK_ITEM_TYPES.slice(0, 5)).toEqual([
      'switch',
      'patch_panel',
      'ups',
      'server_nas',
      'router',
    ]);
    expect([...RACK_ITEM_TYPES].toSorted()).toEqual([...ITEM_TYPES].toSorted());
    // No rack-only part is left behind the devices of a room.
    const firstOfARoom = RACK_ITEM_TYPES.indexOf('access_point');
    for (const type of RACK_ONLY_TYPES) {
      expect(RACK_ITEM_TYPES.indexOf(type)).toBeLessThan(firstOfARoom);
    }
  });

  it('treats racked and wall-mount patch panels alike, and only those, as panels', () => {
    expect([...PANEL_TYPES].toSorted()).toEqual(['patch_panel', 'wall_patch_panel']);
    expect(isPanel('wall_patch_panel')).toBe(true);
    expect(isPanel('switch')).toBe(false);
    // A wall panel hangs in a room, so it is not rack-only, but it records
    // the same ports a racked one does.
    expect(isRackOnly('wall_patch_panel')).toBe(false);
    expect(ITEM_TYPE_DEFINITIONS.wall_patch_panel.fields).toEqual(
      ITEM_TYPE_DEFINITIONS.patch_panel.fields,
    );
  });

  it('gives a telecom outlet jacks a run can land on', () => {
    const schema = detailsSchemaFor('outlet');
    expect(
      z.safeParse(schema, {
        faceplate: 'Desk 4',
        portCount: 2,
        ports: [{ number: 1, label: 'A', vlan: '', connectedTo: '', poe: false }],
      }).success,
    ).toBe(true);
    // Its jacks are ports, so it is a port-bearing type, and strays are still refused.
    expect(z.safeParse(schema, { bogus: 1 }).success).toBe(false);
  });

  it('gives endpoints their own details', () => {
    expect(
      z.safeParse(detailsSchemaFor('printer'), { printerKind: 'Laser', color: false }).success,
    ).toBe(true);
    expect(
      z.safeParse(detailsSchemaFor('computer'), { formFactor: 'Laptop', os: 'macOS' }).success,
    ).toBe(true);
    expect(z.safeParse(detailsSchemaFor('phone'), { extension: '200', poe: true }).success).toBe(
      true,
    );
    expect(z.safeParse(detailsSchemaFor('phone'), { portCount: 8 }).success).toBe(false);
  });

  it('gives the security and life-safety types their fields, each naming a zone', () => {
    expect(
      z.safeParse(detailsSchemaFor('access_control_panel'), {
        doors: 8,
        manages: 'Front and rear',
        zone: 'Front of house',
        poe: true,
      }).success,
    ).toBe(true);
    expect(
      z.safeParse(detailsSchemaFor('reader'), {
        readerKind: 'Card and keypad',
        door: 'Main entry',
        protocol: 'OSDP',
        zone: 'Front of house',
      }).success,
    ).toBe(true);
    expect(
      z.safeParse(detailsSchemaFor('door_strike'), {
        lockKind: 'Maglock',
        failMode: 'Fail safe',
        door: 'Main entry',
      }).success,
    ).toBe(true);
    expect(z.safeParse(detailsSchemaFor('fire_panel'), { zoneCount: 64 }).success).toBe(true);
    expect(z.safeParse(detailsSchemaFor('intrusion_panel'), { zoneCount: 32 }).success).toBe(true);
    expect(
      z.safeParse(detailsSchemaFor('horn_strobe'), {
        notificationKind: 'Horn/strobe',
        candela: '75',
      }).success,
    ).toBe(true);
    // A panel wider than any made is a typo, not a panel.
    expect(
      z.safeParse(detailsSchemaFor('fire_panel'), { zoneCount: PANEL_MAX_ZONES + 1 }).success,
    ).toBe(false);
    // Every one of them names a zone; so do the keypad and sensor J6 added,
    // which is why those two are not built twice.
    for (const type of [
      'access_control_panel',
      'reader',
      'door_strike',
      'horn_strobe',
      'keypad',
      'sensor',
    ] as const) {
      expect(
        ITEM_TYPE_DEFINITIONS[type].fields.some((field) => field.key === 'zone'),
        `${type} names no zone`,
      ).toBe(true);
    }
  });

  it('declares the two connector sides a converter or splitter mates', () => {
    const declared = { portCount: 2, sideAConnector: 'LC', sideBConnector: 'RJ45' };
    for (const type of ['media_converter', 'splitter'] as const) {
      expect(z.safeParse(detailsSchemaFor(type), declared).success).toBe(true);
      expect(isMediaConverter(type)).toBe(true);
    }
    // Port 1 is the A side; every higher port is a leg of the B side.
    expect(converterSideOfPort(1)).toBe('a');
    expect(converterSideOfPort(2)).toBe('b');
    expect(converterSideOfPort(9)).toBe('b');
    expect(converterConnectorAt(declared, 1)).toBe('LC');
    expect(converterConnectorAt(declared, 3)).toBe('RJ45');
    expect(declaresConverterSides(declared)).toBe(true);
    // A side that is unset, or set to something that is not a connector,
    // names no connector rather than a guessed one.
    expect(declaresConverterSides({ sideAConnector: 'LC' })).toBe(false);
    expect(converterConnectorAt({ sideAConnector: 'Banana' }, 1)).toBeNull();
    // The existing modem/ONT stays a media converter and declares no sides.
    expect(isMediaConverter('modem_ont')).toBe(true);
    expect(declaresConverterSides({})).toBe(false);
  });

  it('gives a screen, a laptop, and a 3D printer their own details', () => {
    expect(
      z.safeParse(detailsSchemaFor('screen'), {
        diagonalInches: 65,
        resolution: '3840x2160',
        screenMount: 'Wall',
        inputs: 'HDMI 1, HDMI 2',
      }).success,
    ).toBe(true);
    // A screen's diagonal is a whole number of inches within the ceiling.
    expect(
      z.safeParse(detailsSchemaFor('screen'), { diagonalInches: SCREEN_DIAGONAL_MAX_INCHES + 1 })
        .success,
    ).toBe(false);
    expect(
      z.safeParse(detailsSchemaFor('printer_3d'), { printProcess: 'FDM', buildVolume: '256mm³' })
        .success,
    ).toBe(true);
    // A laptop carries the desktop's facts: the shape of the box is the type,
    // so it takes no form factor of its own.
    expect(
      z.safeParse(detailsSchemaFor('laptop'), { hostname: 'mb-01', dock: 'CalDigit' }).success,
    ).toBe(true);
    expect(z.safeParse(detailsSchemaFor('laptop'), { formFactor: 'Laptop' }).success).toBe(false);
    // The power draw closes every powered type's list, so it follows the dock.
    expect(ITEM_TYPE_DEFINITIONS.laptop.fields.map((field) => field.key)).toEqual([
      ...ITEM_TYPE_DEFINITIONS.computer.fields
        .map((field) => field.key)
        .filter((key) => key !== 'formFactor' && key !== 'drawWatts'),
      'dock',
      'drawWatts',
    ]);
  });
});

describe('detailsSchemaFor', () => {
  it('accepts the fields of the type, all optional', () => {
    const schema = detailsSchemaFor('switch');
    expect(z.safeParse(schema, {}).success).toBe(true);
    const result = z.safeParse(schema, {
      portCount: 24,
      poe: true,
      managed: true,
      ports: [{ number: 1, label: 'Office AP', vlan: '10', connectedTo: 'AP-1', poe: true }],
    });
    expect(result.success).toBe(true);
  });

  it('rejects unknown keys and wrong kinds', () => {
    const schema = detailsSchemaFor('ups');
    expect(z.safeParse(schema, { va: 1500, bogus: 1 }).success).toBe(false);
    expect(z.safeParse(schema, { va: 'lots' }).success).toBe(false);
    expect(z.safeParse(schema, { va: -1 }).success).toBe(false);
    expect(z.safeParse(detailsSchemaFor('access_point'), { poe: 'yes' }).success).toBe(false);
  });

  it('validates port rows', () => {
    const schema = detailsSchemaFor('patch_panel');
    expect(
      z.safeParse(schema, {
        ports: [{ number: -1, label: '', vlan: '', connectedTo: '', poe: false }],
      }).success,
    ).toBe(false);
    expect(z.safeParse(schema, { ports: [{ number: 1 }] }).success).toBe(false);
  });

  it('records what a port draws and what a switch can supply, within reason', () => {
    const schema = detailsSchemaFor('switch');
    const port = { number: 1, label: '', vlan: '', connectedTo: '', poe: true };
    // Watts are optional on a port (older rows have none) and bounded when given.
    expect(z.safeParse(schema, { ports: [port] }).success).toBe(true);
    expect(z.safeParse(schema, { ports: [{ ...port, poeWatts: 15.4 }] }).success).toBe(true);
    expect(
      z.safeParse(schema, { ports: [{ ...port, poeWatts: PORT_POE_MAX_WATTS + 1 }] }).success,
    ).toBe(false);
    expect(z.safeParse(schema, { ports: [{ ...port, poeWatts: -1 }] }).success).toBe(false);
    // The budget is a whole number of watts up to the cap.
    expect(z.safeParse(schema, { poeBudgetWatts: 370 }).success).toBe(true);
    expect(z.safeParse(schema, { poeBudgetWatts: 0 }).success).toBe(true);
    expect(z.safeParse(schema, { poeBudgetWatts: 370.5 }).success).toBe(false);
    expect(z.safeParse(schema, { poeBudgetWatts: SWITCH_POE_BUDGET_MAX_WATTS + 1 }).success).toBe(
      false,
    );
    // Only a switch has a budget.
    expect(z.safeParse(detailsSchemaFor('router'), { poeBudgetWatts: 370 }).success).toBe(false);
  });

  it('records each radio of a Wi-Fi device as a row, and no longer a lone channel', () => {
    const radio = { band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' };
    for (const type of ['access_point', 'router'] as const) {
      const schema = detailsSchemaFor(type);
      expect(
        z.safeParse(schema, { radios: [radio, { ...radio, band: '', width: '' }] }).success,
      ).toBe(true);
      expect(z.safeParse(schema, { radios: [{ ...radio, band: '900 MHz' }] }).success).toBe(false);
      expect(z.safeParse(schema, { radios: [{ ...radio, width: '25' }] }).success).toBe(false);
      expect(z.safeParse(schema, { radios: [{ band: '5 GHz' }] }).success).toBe(false);
      expect(
        z.safeParse(schema, { radios: Array.from({ length: RADIOS_MAX_ENTRIES + 1 }, () => radio) })
          .success,
      ).toBe(false);
      // Two fields for one setting is a defect: the old key is refused.
      expect(z.safeParse(schema, { channel: '36' }).success).toBe(false);
      expect(ITEM_TYPE_DEFINITIONS[type].fields.some((field) => field.key === 'channel')).toBe(
        false,
      );
    }
    expect(z.safeParse(detailsSchemaFor('camera'), { radios: [radio] }).success).toBe(false);
  });

  it('records how high a Wi-Fi device hangs and which antenna faces where', () => {
    const mounting = {
      mountLocation: 'Above reception',
      mountHeight: 3,
      mountHeightUnit: 'm',
      antennaType: 'Omni',
      antennaOrientation: 'Down (ceiling)',
    };
    for (const type of ['access_point', 'router'] as const) {
      const schema = detailsSchemaFor(type);
      expect(z.safeParse(schema, mounting).success).toBe(true);
      // Every part is optional, so an access point recorded before J3 still reads.
      expect(z.safeParse(schema, { mountLocation: 'Ceiling' }).success).toBe(true);
      expect(z.safeParse(schema, { mountHeight: MOUNT_HEIGHT_MAX + 1 }).success).toBe(false);
      expect(z.safeParse(schema, { mountHeight: 2.5 }).success).toBe(false);
      expect(z.safeParse(schema, { mountHeight: -1 }).success).toBe(false);
      // The word fields offer their vocabulary, as every text choice does.
      const options = (key: string): readonly (number | string)[] =>
        ITEM_TYPE_DEFINITIONS[type].fields.find((field) => field.key === key)?.options ?? [];
      expect(options('mountHeightUnit')).toEqual(LENGTH_UNITS);
      expect(options('antennaType')).toEqual(ANTENNA_TYPES);
      expect(options('antennaOrientation')).toEqual(ANTENNA_ORIENTATIONS);
    }
    // A device with no radio has nothing to mount for coverage.
    expect(z.safeParse(detailsSchemaFor('camera'), { mountHeight: 3 }).success).toBe(false);
  });

  it('records WAN links per gateway, each with an 802.1Q tag in range', () => {
    const schema = detailsSchemaFor('router');
    const wan = {
      label: 'Fiber',
      isp: 'Quantum Fiber',
      mode: 'PPPoE',
      ipAddress: '203.0.113.10',
      gateway: '203.0.113.9',
      vlan: '201',
      interfaceName: 'WAN1',
    };
    expect(z.safeParse(schema, { wans: [wan, { ...wan, label: 'LTE', vlan: '' }] }).success).toBe(
      true,
    );
    expect(z.safeParse(schema, { wans: [{ ...wan, vlan: '4095' }] }).success).toBe(false);
    expect(z.safeParse(schema, { wans: [{ ...wan, vlan: '0' }] }).success).toBe(false);
    expect(z.safeParse(schema, { wans: [{ ...wan, vlan: 'ten' }] }).success).toBe(false);
    expect(z.safeParse(schema, { wans: [{ ...wan, mode: 'Magic' }] }).success).toBe(false);
    // The old single text field is gone; a stale client is told so.
    expect(z.safeParse(schema, { wan: 'Spectrum' }).success).toBe(false);
    expect(z.safeParse(detailsSchemaFor('firewall'), { wans: [wan] }).success).toBe(true);
    // The ISP account and its support number ride on the link; older links have neither.
    expect(
      z.safeParse(schema, {
        wans: [{ ...wan, accountNumber: '8841-2207', supportPhone: '800-555-0199' }],
      }).success,
    ).toBe(true);
    expect(
      z.safeParse(schema, {
        wans: [{ ...wan, accountNumber: 'x'.repeat(SHORT_TEXT_MAX_LENGTH + 1) }],
      }).success,
    ).toBe(false);
  });

  it('records a connector, speed, enabled flag, VLAN mode, tagged tags, and PoE mode per port', () => {
    const schema = detailsSchemaFor('switch');
    const base = { number: 1, label: '', vlan: '', connectedTo: '', poe: false };
    // A port may carry all of the new fields with values from their lists.
    expect(
      z.safeParse(schema, {
        ports: [
          {
            ...base,
            connector: 'RJ45',
            speed: '2.5G',
            duplex: 'full',
            enabled: false,
            mode: 'trunk',
            taggedVlans: '20, 30',
            poeMode: 'at',
          },
        ],
      }).success,
    ).toBe(true);
    // Each enum is closed: a value outside its list is refused.
    for (const bad of [
      { connector: 'RJ11' },
      { speed: '2G' },
      { duplex: 'simplex' },
      { mode: 'hybrid' },
      { poeMode: 'passive' },
      { enabled: 'yes' },
    ]) {
      expect(z.safeParse(schema, { ports: [{ ...base, ...bad }] }).success).toBe(false);
    }
  });

  it('reads a port recorded before the new fields at each field’s default', () => {
    // The old `poe` boolean migrates to a PoE mode; an absent flag is enabled; access is the default mode.
    expect(portPoeMode({ poe: true })).toBe('auto');
    expect(portPoeMode({ poe: false })).toBe('off');
    expect(portPoeMode({ poe: false, poeMode: 'bt' })).toBe('bt');
    expect(portEnabled({})).toBe(true);
    expect(portEnabled({ enabled: false })).toBe(false);
    expect(portMode({})).toBe('access');
    expect(portMode({ mode: 'trunk' })).toBe('trunk');
  });

  it('gives "other" no fields but still rejects strays', () => {
    expect(z.safeParse(detailsSchemaFor('other'), {}).success).toBe(true);
    expect(z.safeParse(detailsSchemaFor('other'), { anything: 1 }).success).toBe(false);
  });
});

describe('connector compatibility', () => {
  it('sorts connectors into copper, fiber, and cage families', () => {
    expect(connectorFamily('RJ45')).toBe('copper');
    expect(connectorFamily('console')).toBe('copper');
    expect(connectorFamily('LC')).toBe('fiber');
    expect(connectorFamily('MPO')).toBe('fiber');
    expect(connectorFamily('SFP+')).toBe('cage');
  });

  it('mates like with like and a cage with anything, but never copper with fiber', () => {
    expect(connectorsMate('RJ45', 'RJ45')).toBe(true);
    expect(connectorsMate('LC', 'SC')).toBe(true);
    // A cage takes a transceiver of either medium, so it mates both ways.
    expect(connectorsMate('SFP+', 'LC')).toBe(true);
    expect(connectorsMate('SFP', 'RJ45')).toBe(true);
    // Copper to fiber is the case the rule refuses, either way round.
    expect(connectorsMate('RJ45', 'LC')).toBe(false);
    expect(connectorsMate('SC', 'RJ45')).toBe(false);
  });

  it('knows which device types bridge media', () => {
    expect(isMediaConverter('modem_ont')).toBe(true);
    expect(isMediaConverter('switch')).toBe(false);
  });
});

describe('extrasSchema', () => {
  it('requires keys and trims them', () => {
    expect(z.parse(extrasSchema, [{ key: '  Warranty ', value: '2028' }])).toEqual([
      { key: 'Warranty', value: '2028' },
    ]);
    expect(z.safeParse(extrasSchema, [{ key: ' '.repeat(3), value: 'x' }]).success).toBe(false);
  });
});

describe('modular cassettes', () => {
  const cassettes: Cassette[] = [
    { id: 'a', name: 'Voice', portCount: 6, connector: 'RJ45' },
    { id: 'b', name: '', portCount: 12, connector: 'LC' },
  ];

  it('validates cassettes on a panel and refuses them on a switch', () => {
    const schema = detailsSchemaFor('patch_panel');
    expect(z.safeParse(schema, { cassettes }).success).toBe(true);
    // A cassette needs at least one port and no more than the cap.
    expect(z.safeParse(schema, { cassettes: [{ id: 'a', name: '', portCount: 0 }] }).success).toBe(
      false,
    );
    expect(z.safeParse(detailsSchemaFor('switch'), { cassettes }).success).toBe(false);
  });

  it('reads a panel’s cassettes and sums their ports for its capacity', () => {
    expect(isCassetteList(cassettes)).toBe(true);
    expect(isCassetteList([{ portCount: 6 }])).toBe(false);
    expect(panelCassettes({ cassettes })).toEqual(cassettes);
    expect(panelCassettes({})).toEqual([]);
    expect(cassettePortCount(cassettes)).toBe(18);
    expect(panelCassetteCapacity({ cassettes })).toBe(18);
    expect(panelCassetteCapacity({})).toBeNull();
  });

  it('places a port in the cassette that owns it, with its index within it', () => {
    // Ports 1–6 are the first cassette, 7–18 the second.
    expect(cassetteOfPort(cassettes, 1)).toEqual({ cassette: cassettes[0], ordinal: 1, within: 1 });
    expect(cassetteOfPort(cassettes, 6)).toEqual({ cassette: cassettes[0], ordinal: 1, within: 6 });
    expect(cassetteOfPort(cassettes, 7)).toEqual({ cassette: cassettes[1], ordinal: 2, within: 1 });
    expect(cassetteOfPort(cassettes, 18)?.within).toBe(12);
    expect(cassetteOfPort(cassettes, 19)).toBeNull();
  });
});

describe('panel numbering and layout', () => {
  it('reads the numbering, each field at its default', () => {
    expect(panelNumbering({})).toEqual({
      start: 1,
      step: 1,
      byCassette: false,
      rearMirrorsFront: false,
    });
    expect(panelNumbering({ numberStart: 101, numberStep: 2, numberByCassette: true })).toEqual({
      start: 101,
      step: 2,
      byCassette: true,
      rearMirrorsFront: false,
    });
  });

  it('numbers a port from the start by the step', () => {
    expect(displayedPortNumber({ numberStart: 101, numberStep: 1 }, 1)).toBe(101);
    expect(displayedPortNumber({ numberStart: 1, numberStep: 2 }, 3)).toBe(5);
    expect(portLabel({}, 4)).toBe('4');
    expect(portLabel({ numberStart: 100 }, 1)).toBe('100');
  });

  it('numbers within each cassette when asked, under the cassette name', () => {
    const details = {
      numberByCassette: true,
      cassettes: [
        { id: 'a', name: 'Voice', portCount: 4 },
        { id: 'b', name: '', portCount: 4 },
      ],
    };
    // Port 5 is the first port of the second cassette: it restarts at 1.
    expect(displayedPortNumber(details, 5)).toBe(1);
    expect(portLabel(details, 5)).toBe('Cassette 2 1');
    expect(portLabel(details, 1)).toBe('Voice 1');
  });

  it('mirrors the rear numbering only when the layout says so', () => {
    expect(rearFacingPort({}, 24, 1)).toBe(1);
    expect(rearFacingPort({ rearMirrorsFront: true }, 24, 1)).toBe(24);
    expect(rearFacingPort({ rearMirrorsFront: true }, 24, 24)).toBe(1);
  });
});

describe('multi-position ports', () => {
  it('accepts a bounded position count on a port and reads it back', () => {
    const schema = detailsSchemaFor('patch_panel');
    const base = { number: 1, label: '', vlan: '', connectedTo: '', poe: false };
    expect(z.safeParse(schema, { ports: [{ ...base, positions: 12 }] }).success).toBe(true);
    expect(z.safeParse(schema, { ports: [{ ...base, positions: 0 }] }).success).toBe(false);
    expect(z.safeParse(schema, { ports: [{ ...base, positions: 999 }] }).success).toBe(false);
    // Absent means a plain single-position jack.
    expect(portPositions({})).toBe(1);
    expect(portPositions({ positions: 12 })).toBe(12);
  });
});

describe('transceivers per port', () => {
  const base = { number: 49, label: '', vlan: '', connectedTo: '', poe: false };
  const module = {
    standard: '10GBASE-LR',
    partNumber: 'SFP-10GLR-31',
    serial: 'F2210',
    wavelength: '1310 nm',
    vendor: 'FS',
  };
  const blank = { standard: '', partNumber: '', serial: '', wavelength: '', vendor: '' };

  it('keeps a module on a port in the details, every field bounded', () => {
    const schema = detailsSchemaFor('switch');
    expect(z.safeParse(schema, { ports: [{ ...base, module }] }).success).toBe(true);
    // A port recorded before the field existed has none, and still reads.
    expect(z.safeParse(schema, { ports: [base] }).success).toBe(true);
    expect(
      z.safeParse(schema, {
        ports: [{ ...base, module: { ...module, serial: 'x'.repeat(SHORT_TEXT_MAX_LENGTH + 1) } }],
      }).success,
    ).toBe(false);
    // A module is the whole record or nothing: a half one is refused.
    expect(
      z.safeParse(schema, { ports: [{ ...base, module: { standard: '10GBASE-SR' } }] }).success,
    ).toBe(false);
  });

  it('reads a module on one line, its blanks left out, and nothing for none', () => {
    expect(transceiverText(module)).toBe('10GBASE-LR · 1310 nm · FS · SFP-10GLR-31 · S/N F2210');
    expect(transceiverText({ ...blank, serial: 'A1' })).toBe('S/N A1');
    expect(transceiverText(blank)).toBe('');
    expect(transceiverText()).toBe('');
    expect(hasTransceiver(module)).toBe(true);
    expect(hasTransceiver({ ...blank, vendor: '  ' })).toBe(false);
  });
});

describe('power draw and capacity', () => {
  it('records a draw on every powered type, last, and never on cabling, furniture, or a source', () => {
    for (const type of ITEM_TYPES) {
      const keys = ITEM_TYPE_DEFINITIONS[type].fields.map((field) => field.key);
      expect([type, keys.includes(DRAW_WATTS_FIELD)]).toEqual([type, drawsPower(type)]);
      // Where it is recorded, it is the last field of the type.
      expect([type, keys.indexOf(DRAW_WATTS_FIELD)]).toEqual([
        type,
        drawsPower(type) ? keys.length - 1 : -1,
      ]);
    }
    expect(drawsPower('switch')).toBe(true);
    expect(drawsPower('patch_panel')).toBe(false);
    expect(drawsPower('ups')).toBe(false);
    expect(z.safeParse(detailsSchemaFor('switch'), { drawWatts: 45 }).success).toBe(true);
    expect(z.safeParse(detailsSchemaFor('patch_panel'), { drawWatts: 45 }).success).toBe(false);
    expect(
      z.safeParse(detailsSchemaFor('switch'), { drawWatts: DEVICE_DRAW_MAX_WATTS + 1 }).success,
    ).toBe(false);
  });

  it('records a capacity in watts on a UPS, a PDU, and a power strip', () => {
    for (const type of ['ups', 'pdu', 'power_strip'] as const) {
      expect(z.safeParse(detailsSchemaFor(type), { capacityWatts: 900 }).success).toBe(true);
    }
    expect(z.safeParse(detailsSchemaFor('switch'), { capacityWatts: 900 }).success).toBe(false);
    expect(
      z.safeParse(detailsSchemaFor('ups'), { capacityWatts: POWER_CAPACITY_MAX_WATTS + 1 }).success,
    ).toBe(false);
  });
});
