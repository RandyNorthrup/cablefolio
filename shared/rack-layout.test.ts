// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { copyName } from './item-names.ts';
import {
  fitsInside,
  halfUnitRows,
  layoutNumbering,
  positionInRack,
  rackLayout,
  rackPositionLabel,
  rackScale,
  shownRange,
  shownUnit,
  storedRange,
  storedUnit,
} from './rack-layout.ts';
import { itemFixture } from './test-fixtures.ts';

const rackId = 'r-1';
const panel = itemFixture('i-panel', 'patch_panel', {
  name: 'Panel',
  rackId,
  roomId: null,
  units: 1,
});
const core = itemFixture('i-core', 'switch', { name: 'Core', rackId, roomId: null, units: 2 });
const shelf = itemFixture('i-shelf', 'shelf', { name: 'Shelf', rackId, roomId: null, units: 2 });
const nvr = itemFixture('i-nvr', 'nvr', {
  name: 'NVR',
  rackId,
  roomId: null,
  units: null,
  parentItemId: 'i-shelf',
});
const ups = itemFixture('i-ups', 'ups', { name: 'UPS', rackId, roomId: null, units: null });

describe('rackLayout', () => {
  it('stacks mounted items from the top, keeps shelf contents inside the shelf', () => {
    const layout = rackLayout(12, [panel, core, shelf, nvr, ups]);
    expect(layout.rows).toBe(12);
    expect(layout.slots.map((slot) => [slot.item.name, slot.top, slot.units])).toEqual([
      ['Panel', 1, 1],
      ['Core', 2, 2],
      ['Shelf', 4, 2],
      ['UPS', 6, 1],
    ]);
    expect(layout.slots[2]?.contents.map((item) => item.name)).toEqual(['NVR']);
    expect(layout.used).toBe(6);
    expect(layout.overflow).toBe(0);
    expect(layout.unsized).toBe(1);
  });

  it('grows past a rack that is too short and says by how much', () => {
    const layout = rackLayout(4, [panel, core, shelf]);
    expect(layout.rows).toBe(5);
    expect(layout.overflow).toBe(1);
  });

  it('draws what the contents need when the height is unknown, at least one row', () => {
    expect(rackLayout(null, [core, panel]).rows).toBe(3);
    expect(rackLayout(null, []).rows).toBe(1);
    expect(rackLayout(null, []).overflow).toBe(0);
  });

  it('lets devices but not other holders go inside a shelf', () => {
    expect(fitsInside(nvr)).toBe(true);
    expect(fitsInside(shelf)).toBe(false);
  });
});

describe('rack U numbering', () => {
  it('numbers from the bottom, the top block starting at the rack height', () => {
    const layout = rackLayout(12, [panel, core, shelf, nvr, ups]);
    expect(layout.slots.map((slot) => [slot.item.name, rackPositionLabel(slot.position)])).toEqual([
      ['Panel', 'U12'],
      ['Core', 'U11–10'],
      ['Shelf', 'U9–8'],
      ['UPS', 'U7'],
    ]);
    // Not counted from the top: the first block is U12, not U1.
    expect(layout.slots[0]?.position).toEqual({ topUnit: 12, bottomUnit: 12 });
    expect(layout.free).toBe(6);
  });

  it('gives an item inside a shelf the shelf position, and nothing to a stranger', () => {
    const layout = rackLayout(12, [panel, core, shelf, nvr, ups]);
    expect(positionInRack(layout, nvr.id)).toEqual({ topUnit: 9, bottomUnit: 8 });
    expect(positionInRack(layout, shelf.id)).toEqual({ topUnit: 9, bottomUnit: 8 });
    expect(positionInRack(layout, 'i-nowhere')).toBeNull();
  });

  it('counts from the sum of the heights when the rack size is unknown, and leaves nothing free', () => {
    const layout = rackLayout(null, [core, panel]);
    expect(layout.slots.map((slot) => rackPositionLabel(slot.position))).toEqual(['U3–2', 'U1']);
    expect(layout.free).toBe(0);
  });

  it('leaves nothing free when the rack overflows', () => {
    const layout = rackLayout(4, [panel, core, shelf]);
    expect(layout.free).toBe(0);
    expect(rackPositionLabel(layout.slots[0]?.position ?? { topUnit: 0, bottomUnit: 0 })).toBe(
      'U5',
    );
  });

  it('prints every unit on a short rack and every second one on a tall rack', () => {
    expect(rackScale(3)).toEqual([
      { unit: 3, label: '3' },
      { unit: 2, label: '2' },
      { unit: 1, label: '1' },
    ]);
    const tall = rackScale(42);
    expect(tall).toHaveLength(42);
    expect(tall[0]).toEqual({ unit: 42, label: '42' });
    expect(tall[1]).toEqual({ unit: 41, label: '' });
    expect(tall.at(-1)).toEqual({ unit: 1, label: '' });
    // The very top is always printed, even when the step would skip it.
    expect(rackScale(25)[0]).toEqual({ unit: 25, label: '25' });
  });
});

describe('half-unit heights', () => {
  const halfPanel = itemFixture('i-half', 'patch_panel', {
    name: 'Half panel',
    rackId,
    roomId: null,
    units: 0.5,
  });
  const device = itemFixture('i-dev', 'switch', {
    name: 'Device',
    rackId,
    roomId: null,
    units: 1.5,
  });

  it('stacks half-U blocks on half-unit boundaries and rounds the drawn rows up', () => {
    const layout = rackLayout(4, [halfPanel, device, core]);
    expect(layout.slots.map((slot) => [slot.item.name, slot.top, slot.units])).toEqual([
      ['Half panel', 1, 0.5],
      ['Device', 1.5, 1.5],
      ['Core', 3, 2],
    ]);
    expect(layout.rows).toBe(4);
    expect(layout.used).toBe(4);
    expect(layout.free).toBe(0);
    expect(layout.overflow).toBe(0);
  });

  it('labels a half-U block by the whole U it sits in, so the scale reads whole units', () => {
    const layout = rackLayout(4, [halfPanel, device, core]);
    expect(layout.slots.map((slot) => rackPositionLabel(slot.position))).toEqual([
      'U4', // the top half of U4
      'U4–3', // the bottom half of U4 through the top half of U3
      'U2–1',
    ]);
    // The scale is still whole units, top down.
    expect(rackScale(layout.rows).map((mark) => mark.label)).toEqual(['4', '3', '2', '1']);
  });

  it('counts a half unit that pushes past the rack as overflow, and rounds the drawing up', () => {
    const layout = rackLayout(2, [core, halfPanel]);
    expect(layout.used).toBe(2.5);
    expect(layout.overflow).toBe(0.5);
    expect(layout.free).toBe(0);
    // Two whole units are not enough to draw 2.5U, so a third row is drawn.
    expect(layout.rows).toBe(3);
  });

  it('places blocks and reservation bands on one grid of two rows per unit', () => {
    expect(halfUnitRows(1, 0.5)).toEqual({ row: 1, span: 1 });
    expect(halfUnitRows(1.5, 1.5)).toEqual({ row: 2, span: 3 });
    expect(halfUnitRows(3, 2)).toEqual({ row: 5, span: 4 });
    // A reservation band spanning whole units 1–1 (band.top rows-from-top) still
    // lands on whole half-unit boundaries.
    expect(halfUnitRows(2, 1)).toEqual({ row: 3, span: 2 });
  });
});

describe('rack faces', () => {
  const frontPanel = itemFixture('i-fp', 'patch_panel', { rackId, units: 1 });
  const frontSwitch = itemFixture('i-fs', 'switch', { rackId, units: 1 });
  const nas = itemFixture('i-nas', 'server_nas', { rackId, units: 2, fullDepth: true });
  const ups = itemFixture('i-ups2', 'ups', { rackId, units: 2, fullDepth: true });
  const rearPdu = itemFixture('i-pdu', 'pdu', { rackId, units: 1, face: 'back' });
  const rearPanel = itemFixture('i-rp', 'patch_panel', { rackId, units: 2, face: 'back' });

  it('gives a full-depth device the same units on both faces, below what the front holds', () => {
    // Two shallow front devices fill U12 and U11; nothing is on the back yet,
    // but the NAS is full depth, so it cannot rise past them on the back face.
    const layout = rackLayout(12, [frontPanel, frontSwitch, nas, ups]);
    expect(positionInRack(layout, nas.id)).toEqual({ topUnit: 10, bottomUnit: 9 });
    expect(positionInRack(layout, ups.id)).toEqual({ topUnit: 8, bottomUnit: 7 });
    // Not U12–11, where a back face stacked on its own would draw it.
    expect(positionInRack(layout, nas.id)).not.toEqual({ topUnit: 12, bottomUnit: 11 });
    expect(layout.used).toBe(6);
    expect(layout.free).toBe(6);
  });

  it('lets a rear device share a unit with a front one, and pushes a full-depth device below both', () => {
    const layout = rackLayout(12, [rearPdu, frontPanel, nas]);
    // The rear PDU and the front panel are both at the top, each on its own face.
    expect(positionInRack(layout, rearPdu.id)).toEqual({ topUnit: 12, bottomUnit: 12 });
    expect(positionInRack(layout, frontPanel.id)).toEqual({ topUnit: 12, bottomUnit: 12 });
    expect(positionInRack(layout, nas.id)).toEqual({ topUnit: 11, bottomUnit: 10 });
    // Three units hold something, not the four a single stack would count.
    expect(layout.used).toBe(3);
    expect(layout.free).toBe(9);
  });

  it('starts a full-depth device below the deeper face when the back holds more than the front', () => {
    // A 2U rear panel against a 1U front panel: the NAS needs the back clear too.
    const layout = rackLayout(12, [rearPanel, frontPanel, nas]);
    expect(positionInRack(layout, rearPanel.id)).toEqual({ topUnit: 12, bottomUnit: 11 });
    expect(positionInRack(layout, frontPanel.id)).toEqual({ topUnit: 12, bottomUnit: 12 });
    expect(positionInRack(layout, nas.id)).toEqual({ topUnit: 10, bottomUnit: 9 });
    expect(layout.used).toBe(4);
  });

  it('stacks a rear device after a full-depth one below it, on the back face only', () => {
    const layout = rackLayout(12, [frontPanel, nas, rearPdu, frontSwitch]);
    expect(positionInRack(layout, nas.id)).toEqual({ topUnit: 11, bottomUnit: 10 });
    // The PDU is on the back, under the NAS; the switch on the front, also under it.
    expect(positionInRack(layout, rearPdu.id)).toEqual({ topUnit: 9, bottomUnit: 9 });
    expect(positionInRack(layout, frontSwitch.id)).toEqual({ topUnit: 9, bottomUnit: 9 });
  });

  it('reads a full-depth device the same from either end on a top-down rack', () => {
    const layout = rackLayout(12, [frontPanel, frontSwitch, nas]);
    const position = positionInRack(layout, nas.id);
    expect(
      position === null ? '' : rackPositionLabel(position, layoutNumbering(layout, 'top')),
    ).toBe('U3–4');
  });
});

describe('copyName', () => {
  it('numbers a generated name afresh and marks any other name as a copy', () => {
    expect(copyName('switch', 'Switch 2', ['Switch 1', 'Switch 2', 'Switch 5'])).toBe('Switch 6');
    expect(copyName('switch', 'Core', ['Core'])).toBe('Core (copy)');
  });
});

describe('top-down U numbering', () => {
  const top42 = { from: 'top', rows: 42 } as const;
  const bottom42 = { from: 'bottom', rows: 42 } as const;

  it('maps a stored unit to the number printed on a rack counted from the top, and back', () => {
    // The top unit of a 42U rack is U42 counted from the bottom and U1 from the top.
    expect(shownUnit(42, top42)).toBe(1);
    expect(shownUnit(1, top42)).toBe(42);
    expect(shownUnit(30, top42)).toBe(13);
    // Typed on the rack's own rails, U13 is the stored unit 30.
    expect(storedUnit(13, top42)).toBe(30);
    // Every unit survives the round trip both ways.
    for (let unit = 1; unit <= top42.rows; unit += 1) {
      expect(storedUnit(shownUnit(unit, top42), top42)).toBe(unit);
      expect(shownUnit(storedUnit(unit, top42), top42)).toBe(unit);
    }
  });

  it('leaves a unit as stored on a rack counted from the bottom, or with no numbering given', () => {
    expect(shownUnit(42, bottom42)).toBe(42);
    expect(storedUnit(13, bottom42)).toBe(13);
    expect(shownUnit(7)).toBe(7);
    expect(storedUnit(7)).toBe(7);
  });

  it('turns a stored range into what is printed at its top and bottom, and typed numbers back', () => {
    // U5..U7 from the bottom is U36..U38 from the top of a 42U rack, U36 at its top.
    expect(shownRange({ startUnit: 5, endUnit: 7 }, top42)).toEqual({ first: 36, last: 38 });
    expect(shownRange({ startUnit: 5, endUnit: 7 }, bottom42)).toEqual({ first: 7, last: 5 });
    // Typed either way round on a top-down rack, U36 and U38 store as 5..7.
    expect(storedRange(36, 38, top42)).toEqual({ startUnit: 5, endUnit: 7 });
    expect(storedRange(38, 36, top42)).toEqual({ startUnit: 5, endUnit: 7 });
    expect(storedRange(5, 7, bottom42)).toEqual({ startUnit: 5, endUnit: 7 });
  });

  it('labels a block top first in the numbering of its rack, the stored position unchanged', () => {
    const layout = rackLayout(12, [panel, core]);
    const position = positionInRack(layout, core.id);
    expect(position).toEqual({ topUnit: 11, bottomUnit: 10 });
    expect(position === null ? '' : rackPositionLabel(position)).toBe('U11–10');
    expect(
      position === null ? '' : rackPositionLabel(position, layoutNumbering(layout, 'top')),
    ).toBe('U2–3');
    expect(
      position === null ? '' : rackPositionLabel(position, layoutNumbering(layout, 'bottom')),
    ).toBe('U11–10');
  });

  it('prints the scale from the top on a rack counted from the top, each row keyed as before', () => {
    expect(rackScale(3, 'top')).toEqual([
      { unit: 3, label: '1' },
      { unit: 2, label: '2' },
      { unit: 1, label: '3' },
    ]);
    const tall = rackScale(42, 'top');
    expect(tall[0]).toEqual({ unit: 42, label: '1' });
    expect(tall[1]).toEqual({ unit: 41, label: '2' });
    expect(tall[2]).toEqual({ unit: 40, label: '' });
    expect(tall.at(-1)).toEqual({ unit: 1, label: '42' });
  });
});
