// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LABEL_FIELDS,
  detailLineCapacity,
  itemLabelRows,
  LABEL_STOCK_IDS,
  LABEL_STOCKS,
  labelLines,
  labelRows,
  labelsPerPage,
  pagesOf,
  rackLabelRows,
  roomLabelRows,
  singleItemLabelRow,
  wireLabelFacts,
  wireLabelRows,
} from './labels.ts';
import {
  dropFixture,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from './test-fixtures.ts';
import type { PropertyTree } from './schemas/responses.ts';

const RUN = dropFixture('d-01', 'office', 'CBL-0001', { label: 'D-01' });

/** A clinic: a closet with a rack (switch, panel, shelf), a wall panel, and an office beneath it with an AP and a run. */
function clinic(): PropertyTree {
  return propertyFixture('p', 'Clinic', [
    roomFixture('closet', {
      room: { ...roomFixture('closet').room, name: 'Server closet' },
      racks: [
        rackFixture('rack-1', 'closet', 'Rack 1', [
          itemFixture('core', 'switch', { name: 'Core', rackId: 'rack-1' }),
          itemFixture('panel', 'patch_panel', { name: 'Panel A', rackId: 'rack-1' }),
          itemFixture('shelf', 'shelf', { name: 'Shelf', rackId: 'rack-1' }),
        ]),
      ],
      items: [itemFixture('wall', 'wall_patch_panel', { name: 'Wall panel', roomId: 'closet' })],
      rooms: [
        roomFixture('office', {
          room: { ...roomFixture('office').room, name: 'Office', parentRoomId: 'closet' },
          items: [itemFixture('ap', 'access_point', { name: 'AP Front', roomId: 'office' })],
          drops: [RUN],
        }),
      ],
    }),
  ]);
}

/** The path a label prints for the row named `name`. */
function pathOf(rows: readonly { name: string; path: string }[], name: string) {
  return rows.find((row) => row.name === name)?.path;
}

describe('labelRows', () => {
  it('ends a rack device label with its U position, in the numbering of its rack', () => {
    const sized = (numbering: 'bottom' | 'top') => {
      const tree = clinic();
      const closet = tree.rooms[0];
      const rack = closet?.racks[0];
      if (closet === undefined || rack === undefined) {
        throw new Error('The clinic fixture has a closet with a rack');
      }
      return labelRows({
        ...tree,
        rooms: [{ ...closet, racks: [{ ...rack, rack: { ...rack.rack, units: 12, numbering } }] }],
      });
    };
    // The core switch is the top unit of a 12U rack: U12 from the bottom, U1 from the top.
    expect(pathOf(sized('bottom'), 'Core')).toBe('Clinic › Server closet › Rack 1 › U12');
    expect(pathOf(sized('top'), 'Core')).toBe('Clinic › Server closet › Rack 1 › U1');
    expect(pathOf(sized('top'), 'Panel A')).toBe('Clinic › Server closet › Rack 1 › U2');
    // A rack with no height has no true U numbers, so its labels carry none.
    expect(pathOf(labelRows(clinic()), 'Core')).toBe('Clinic › Server closet › Rack 1');
  });

  it('lists the property, its rooms, racks, devices and panels, and runs with the path to each', () => {
    const rows = labelRows(clinic());
    expect(rows.map((row) => [row.kind, row.name, row.type, row.path])).toEqual([
      // The site's own sticker first, named by its address rather than a path.
      ['property', 'Clinic', 'Business', ''],
      // Then each room's, by its door, before the things inside it.
      ['room', 'Server closet', 'Room', 'Clinic'],
      ['rack', 'Rack 1', 'Rack', 'Clinic › Server closet'],
      ['device', 'Core', 'Switch', 'Clinic › Server closet › Rack 1'],
      ['panel', 'Panel A', 'Patch panel', 'Clinic › Server closet › Rack 1'],
      ['panel', 'Wall panel', 'Wall-mount patch panel', 'Clinic › Server closet'],
      // A sub-room's sticker says which room it is inside.
      ['room', 'Office', 'Room', 'Clinic › Server closet'],
      ['device', 'AP Front', 'Access point', 'Clinic › Server closet › Office'],
      ['run', 'D-01', 'Cat6', 'Clinic › Server closet › Office'],
    ]);
    expect(rows.map((row) => row.nodeType)).toEqual([
      'property',
      'room',
      'rack',
      'item',
      'item',
      'item',
      'room',
      'item',
      'drop',
    ]);
    // A shelf is a rack part, not a thing anyone labels.
    expect(rows.some((row) => row.name === 'Shelf')).toBe(false);
    expect(rows.map((row) => row.rackId)).toEqual([
      null,
      null,
      'rack-1',
      'rack-1',
      'rack-1',
      null,
      null,
      null,
      null,
    ]);
  });

  it('names a room by its floor when it has one, and a property by its address', () => {
    const upstairs = propertyFixture('p', 'Clinic', [
      roomFixture('loft', {
        room: { ...roomFixture('loft').room, name: 'Loft', floor: '2' },
      }),
    ]);
    const addressed = {
      ...upstairs,
      property: { ...upstairs.property, addressLine1: '1 Main St', city: 'Springfield' },
    };
    const rows = labelRows(addressed);
    expect(rows[0]).toMatchObject({ kind: 'property', path: '1 Main St, Springfield' });
    expect(rows[1]).toMatchObject({ kind: 'room', name: 'Loft', type: 'Room · floor 2' });
  });

  it('offers only the property’s own sticker when it has no rooms', () => {
    const rows = labelRows(propertyFixture('p', 'Empty', []));
    expect(rows.map((row) => [row.kind, row.name])).toEqual([['property', 'Empty']]);
  });
});

describe('rackLabelRows', () => {
  it('keeps the rack and what it holds, nothing from the rooms', () => {
    expect(rackLabelRows(clinic(), 'rack-1').map((row) => row.name)).toEqual([
      'Rack 1',
      'Core',
      'Panel A',
    ]);
    expect(rackLabelRows(clinic(), 'rack-2')).toEqual([]);
  });
});

describe('roomLabelRows', () => {
  it('keeps the room, what is in it, and the rooms inside it, each with its whole path', () => {
    const rows = roomLabelRows(clinic(), 'closet');
    expect(rows.map((row) => row.name)).toEqual([
      'Server closet',
      'Rack 1',
      'Core',
      'Panel A',
      'Wall panel',
      'Office',
      'AP Front',
      'D-01',
    ]);
    expect(pathOf(rows, 'AP Front')).toBe('Clinic › Server closet › Office');
  });

  it('leaves out the room around it, and has nothing for a room that is not there', () => {
    const rows = roomLabelRows(clinic(), 'office');
    expect(rows.map((row) => row.name)).toEqual(['Office', 'AP Front', 'D-01']);
    expect(pathOf(rows, 'Office')).toBe('Clinic › Server closet');
    expect(roomLabelRows(clinic(), 'elsewhere')).toEqual([]);
  });
});

/** A clinic whose run lands on the AP and comes from the panel by free text. */
function wired(): PropertyTree {
  const run = {
    ...RUN,
    cableId: 'CBL-0007',
    fromLocationText: 'Rack 1 patch panel',
    toNode: { type: 'item' as const, id: 'ap', port: 3 },
  };
  return propertyFixture('p', 'Clinic', [
    roomFixture('office', {
      room: { ...roomFixture('office').room, name: 'Office' },
      items: [itemFixture('ap', 'access_point', { name: 'AP Front', roomId: 'office' })],
      drops: [run],
    }),
  ]);
}

describe('wireLabelRows', () => {
  it('makes a flag for each end, each naming the cable ID and where the other end lands', () => {
    const flags = wireLabelRows(wired());
    expect(flags.map((flag) => [flag.end, flag.cableId, flag.toText])).toEqual([
      ['near', 'CBL-0007', '→ AP Front port 3'],
      ['far', 'CBL-0007', '→ Rack 1 patch panel'],
    ]);
    // Two flags for one run never share a key, and both open the run.
    expect(new Set(flags.map((flag) => flag.id)).size).toBe(2);
    expect(flags.every((flag) => flag.dropId === RUN.id)).toBe(true);
  });

  it('can narrow to a single run', () => {
    expect(wireLabelRows(wired(), 'nope')).toEqual([]);
    expect(wireLabelRows(wired(), RUN.id)).toHaveLength(2);
  });
});

/** How close a computed edge must land to the page's, in mm: well under a printer's registration. */
const REGISTER_MM = 0.1;

describe('label stock', () => {
  it('fills each sheet with its grid, the margins the same on both sides', () => {
    const misfit = (stock: (typeof LABEL_STOCKS)[keyof typeof LABEL_STOCKS], left: number) => {
      if (stock.kind === 'roll') {
        return false;
      }
      const across =
        2 * left + stock.columns * stock.labelWidthMm + (stock.columns - 1) * stock.columnGapMm;
      const down =
        2 * stock.marginTopMm +
        stock.rows * stock.labelHeightMm +
        (stock.rows - 1) * stock.rowGapMm;
      return (
        Math.abs(across - stock.pageWidthMm) >= REGISTER_MM ||
        Math.abs(down - stock.pageHeightMm) >= REGISTER_MM
      );
    };
    expect(
      LABEL_STOCK_IDS.filter((id) => {
        const stock = LABEL_STOCKS[id];
        return misfit(stock, stock.kind === 'sheet' ? stock.marginLeftMm : 0);
      }),
    ).toEqual([]);
    // The check has teeth: the L7160 with 7.5 mm side margins overruns its page by half a millimeter.
    expect(misfit(LABEL_STOCKS['avery-l7160'], 7.5)).toBe(true);
  });

  it('holds the grid’s count on a sheet and one label on a roll, and cuts rows into pages', () => {
    expect(LABEL_STOCK_IDS.map((id) => labelsPerPage(LABEL_STOCKS[id]))).toEqual([
      30, 21, 65, 1, 1, 1, 1,
    ]);
    const rows = Array.from({ length: 31 }, (_, index) => index);
    expect(pagesOf(rows, LABEL_STOCKS['avery-5160']).map((page) => page.length)).toEqual([30, 1]);
    expect(pagesOf(rows, LABEL_STOCKS['avery-l7160']).map((page) => page.length)).toEqual([21, 10]);
    expect(pagesOf(rows, LABEL_STOCKS['avery-l7651'])).toEqual([rows]);
    expect(pagesOf([1, 2, 3], LABEL_STOCKS['tape-12'])).toEqual([[1], [2], [3]]);
    expect(pagesOf([], LABEL_STOCKS['avery-5160'])).toEqual([]);
  });

  it('has room for as many lines under the name as the label is tall', () => {
    expect(LABEL_STOCK_IDS.map((id) => detailLineCapacity(LABEL_STOCKS[id]))).toEqual([
      7, 11, 5, 2, 4, 6, 7,
    ]);
  });

  it('prints the chosen lines in a fixed order, skips what a node lacks, and names what does not fit', () => {
    const core = labelRows(
      propertyFixture('p', 'Clinic', [
        roomFixture('closet', {
          items: [
            itemFixture('core', 'switch', {
              name: 'Core',
              roomId: 'closet',
              identifier: 'SW01',
              serial: 'FDO2134X0AB',
              ipAddress: '10.0.0.2',
            }),
          ],
        }),
      ]),
    ).find((row) => row.kind === 'device');
    if (core === undefined) {
      throw new Error('the clinic has a device');
    }
    const chosen = ['ipAddress', 'serial', 'identifier', 'type', 'cableId'] as const;
    // Clicked in any order, printed in one; a device has no cable ID, so it takes no line.
    expect(labelLines(core, chosen, LABEL_STOCKS['avery-l7160'])).toEqual({
      lines: [
        { field: 'type', text: 'Switch' },
        { field: 'identifier', text: 'SW01' },
        { field: 'serial', text: 'S/N FDO2134X0AB' },
        { field: 'ipAddress', text: 'IP 10.0.0.2' },
      ],
      leftOff: [],
    });
    // 12 mm tape has room for two lines; the rest are named, not squeezed in.
    expect(labelLines(core, chosen, LABEL_STOCKS['tape-12'])).toEqual({
      lines: [
        { field: 'type', text: 'Switch' },
        { field: 'identifier', text: 'SW01' },
      ],
      leftOff: ['serial', 'ipAddress'],
    });
    expect(labelLines(core, [], LABEL_STOCKS['tape-24'])).toEqual({ lines: [], leftOff: [] });
  });

  it('gives a run its cable ID and far end, and a wire flag its end and where the other lands', () => {
    const run = labelRows(wired()).find((row) => row.kind === 'run');
    if (run === undefined) {
      throw new Error('the office has a run');
    }
    expect(run).toMatchObject({ cableId: 'CBL-0007', farEnd: '→ AP Front port 3' });
    expect(
      labelLines(run, ['cableId', ...DEFAULT_LABEL_FIELDS], LABEL_STOCKS['avery-5160']).lines.map(
        (line) => line.text,
      ),
    ).toEqual(['Cat6', 'Clinic › Office', 'Cable CBL-0007', '→ AP Front port 3']);
    const [near] = wireLabelRows(wired());
    expect(near === undefined ? null : wireLabelFacts(near)).toMatchObject({
      type: 'Near end',
      farEnd: '→ AP Front port 3',
      cableId: '',
    });
  });

  it('builds a single-device label row and excludes rack-only parts', () => {
    const sw = itemFixture('sw-1', 'switch', {
      rackId: 'rk-1',
      name: 'Edge switch',
      serial: 'SN-EDGE',
      ipAddress: '10.0.1.5',
    });
    const shelf = itemFixture('sh-1', 'shelf', { rackId: 'rk-1', name: 'Tray' });
    const prop = propertyFixture('p-1', 'Clinic', [
      roomFixture('rm-1', { racks: [rackFixture('rk-1', 'rm-1', 'MDF', [sw, shelf])] }),
    ]);

    expect(itemLabelRows(prop, 'sw-1')).toEqual([
      expect.objectContaining({
        id: 'sw-1',
        name: 'Edge switch',
        serial: 'SN-EDGE',
        ipAddress: '10.0.1.5',
      }),
    ]);
    expect(itemLabelRows(prop, 'sh-1')).toEqual([]);
    expect(singleItemLabelRow(shelf, 'Clinic › MDF')).toBeNull();
    expect(singleItemLabelRow(sw, 'Clinic › MDF')).toMatchObject({
      kind: 'device',
      id: 'sw-1',
      path: 'Clinic › MDF',
    });
  });
});
