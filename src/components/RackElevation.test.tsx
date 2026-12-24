// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { indexClient } from '../../shared/connections.ts';
import { ITEM_TYPES } from '../../shared/item-types.ts';
import { emptyLayout } from '../../shared/template.ts';
import { connection, IDS, panel, switchItem, tree } from '../test-utils/fixtures.ts';
import { insertedOrder, RackElevation, reorderedIds } from './RackElevation.tsx';
import type { ItemPreset } from '../../shared/schemas/item-preset.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ComponentProps } from 'react';

const SHELF_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const NVR_ID = 'abababab-abab-4bab-8bab-abababababab';
const core: Item = { ...switchItem, units: 2 };

/** A saved 1U switch preset the palette offers beside the types. */
function savedPreset(name: string, make: string, model: string): ItemPreset {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    name,
    type: 'switch',
    make,
    model,
    units: 1,
    details: {},
    extras: [],
    pictureUpdatedAt: null,
    saleEnds: null,
    supportEnds: null,
    createdBy: null,
    username: 'randy',
    displayName: '',
    createdAt: '2026-09-15T09:00:00.000Z',
    updatedAt: '2026-09-15T09:00:00.000Z',
  };
}
const shelf: Item = {
  ...panel,
  id: SHELF_ID,
  type: 'shelf',
  name: 'Shelf 1',
  units: 2,
  details: {},
};
const nvr: Item = {
  ...panel,
  id: NVR_ID,
  type: 'nvr',
  name: 'NVR',
  units: null,
  parentItemId: SHELF_ID,
  details: {},
};

function renderElevation(units: number | null, items: Item[], onReorder?: (ids: string[]) => void) {
  const { hook } = memoryLocation({ path: `/racks/${IDS.rack}` });
  return render(
    <Router hook={hook}>
      <RackElevation units={units} items={items} onReorder={onReorder} />
    </Router>,
  );
}

/** Render a live rack (with its links) so port state and highlighting are on. */
function renderRack(props: Partial<ComponentProps<typeof RackElevation>>) {
  return render(
    <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
      <RackElevation units={12} items={[switchItem, panel]} {...props} />
    </Router>,
  );
}

describe('RackElevation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders copied front and back layouts through the actual rack face', () => {
    const layout = emptyLayout();
    layout.front.groups.push({
      prefix: 'F',
      connector: 'LC',
      direction: 'ltr',
      rows: 1,
      cols: 2,
      startNumber: 3,
    });
    layout.front.texts.push({ text: 'Copied front' });
    layout.back.groups.push({
      prefix: 'R',
      connector: 'RJ45',
      direction: 'ttb',
      rows: 2,
      cols: 1,
      startNumber: 1,
    });
    layout.back.texts.push({ text: 'Copied rear' });
    renderElevation(12, [
      { ...core, fullDepth: true, details: { portCount: 48, templateLayout: layout } },
    ]);
    const front = screen.getByRole('img', { name: 'Core switch ports' });
    expect(
      front.querySelectorAll('[data-port]'),
      'Rack must draw the copied template layout',
    ).toHaveLength(2);
    expect(front.querySelector('[data-port="3"] circle')).not.toBeNull();
    expect(within(front).getByText('Copied front')).toBeInTheDocument();
    expect(within(front).queryByText('Copied rear')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    const rear = screen.getByRole('img', { name: 'Core switch ports' });
    expect(within(rear).getByText('Copied rear')).toBeInTheDocument();
    expect(rear.querySelector('[data-port="1"] rect')).not.toBeNull();
    expect(rear.querySelector('[data-port="3"]')).toBeNull();
  });

  it('draws each mounted item at its height and what a shelf holds inside it', () => {
    renderElevation(12, [core, panel, shelf, nvr]);
    const list = screen.getByRole('list', { name: 'Rack elevation' });
    expect(list.children).toHaveLength(3);
    // Blocks sit on a half-unit grid: two grid rows per rack unit, so a 2U
    // block spans four rows and a 1U block below it starts on row five.
    expect(screen.getByLabelText('Core switch, 2U, U12–11')).toHaveStyle({ gridRow: '1 / span 4' });
    expect(screen.getByLabelText('Panel A, 1U (height not set), U10')).toHaveStyle({
      gridRow: '5 / span 2',
    });
    expect(
      within(screen.getByRole('list', { name: 'Inside Shelf 1' })).getByText('NVR'),
    ).toHaveAttribute('href', `/items/${NVR_ID}`);
    // A holder that holds something says so, so its tray is drawn beneath
    // what sits on it rather than under the chips; an empty block does not.
    expect(screen.getByLabelText('Shelf 1, 2U, U9–8')).toHaveAttribute('data-holds', '');
    expect(screen.getByLabelText('Core switch, 2U, U12–11')).not.toHaveAttribute('data-holds');
    expect(screen.getByText(/5 of 12U in use/u)).toHaveTextContent('1 device has no height set');
  });

  it('numbers the blocks and the scale from the rack height down, and counts the free units', () => {
    renderElevation(12, [core, panel, shelf, nvr]);
    expect(
      within(screen.getByLabelText('Core switch, 2U, U12–11')).getByText('U12–11'),
    ).toBeVisible();
    expect(within(screen.getByLabelText('Shelf 1, 2U, U9–8')).getByText('U9–8')).toBeVisible();
    // The scale runs 12 down to 1 beside the blocks, not 1 down to 12.
    const numbers = screen.getByRole('list', { hidden: true, name: '' });
    expect(
      within(numbers)
        .getAllByRole('listitem', { hidden: true })
        .map((row) => row.textContent),
    ).toEqual(['12', '11', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1']);
    expect(screen.getByText(/5 of 12U in use/u)).toHaveTextContent('7U free at the bottom');
  });

  it('numbers the blocks, the scale, and the reservation bands from the top on a top-down rack', () => {
    render(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation
          units={12}
          numbering="top"
          items={[core, panel, shelf, nvr]}
          reservations={[
            {
              id: NVR_ID,
              rackId: IDS.rack,
              startUnit: 1,
              endUnit: 2,
              label: 'Future UPS',
              owner: '',
              sortOrder: 0,
              createdAt: '2026-11-10T00:00:00.000Z',
              updatedAt: '2026-11-10T00:00:00.000Z',
            },
          ]}
        />
      </Router>,
    );
    // The same 2U switch at the top is U1–2 counted from the top, not U12–11.
    expect(within(screen.getByLabelText('Core switch, 2U, U1–2')).getByText('U1–2')).toBeVisible();
    expect(screen.queryByLabelText('Core switch, 2U, U12–11')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Shelf 1, 2U, U4–5')).toBeInTheDocument();
    // The scale runs 1 down to 12.
    const numbers = screen.getByRole('list', { hidden: true, name: '' });
    expect(
      within(numbers)
        .getAllByRole('listitem', { hidden: true })
        .map((row) => row.textContent),
    ).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    // The bottom two units, stored 1..2, read U11–12 from the top.
    expect(screen.getByLabelText('Reserved U11–12: Future UPS')).toBeInTheDocument();
    expect(screen.getByText(/Units are numbered from the top/u)).toBeInTheDocument();
  });

  it('badges a stacked switch with its stack and its place in it', () => {
    const second: Item = { ...switchItem, id: NVR_ID, name: 'Core switch 2' };
    renderRack({
      items: [switchItem, second, panel],
      stacks: [
        {
          id: SHELF_ID,
          clientId: IDS.client,
          name: 'Core stack',
          members: [
            { itemId: switchItem.id, position: 1, master: true },
            { itemId: NVR_ID, position: 2, master: false },
          ],
          createdAt: switchItem.createdAt,
          updatedAt: switchItem.updatedAt,
        },
      ],
    });
    expect(screen.getByLabelText(/^Core switch, 1U/u)).toHaveTextContent('Core stack 1/2 · master');
    expect(screen.getByLabelText(/^Core switch 2, 1U/u)).toHaveTextContent('Core stack 2/2');
    // A device in no stack wears no badge.
    expect(screen.getByLabelText(/^Panel A, 1U/u)).not.toHaveTextContent('Core stack');
  });

  it('draws a half-U block at half a row and labels it by the whole U it sits in', () => {
    const half: Item = { ...panel, id: NVR_ID, name: 'Half', units: 0.5, details: {} };
    renderElevation(12, [core, half]);
    // The 2U switch spans four half-rows; the 0.5U block below it is one
    // half-row tall, starting where the switch leaves off (row 5).
    expect(screen.getByLabelText('Core switch, 2U, U12–11')).toHaveStyle({ gridRow: '1 / span 4' });
    const halfBlock = screen.getByLabelText('Half, 0.5U, U10');
    expect(halfBlock).toHaveStyle({ gridRow: '5 / span 1' });
    // Two blocks totaling 2.5U leave 9.5U free; the scale still reads whole units.
    expect(screen.getByText(/2\.5 of 12U in use/u)).toHaveTextContent('9.5U free at the bottom');
  });

  it('gives every device one 19-inch face width and says each block’s height for its picture', () => {
    renderElevation(12, [core, { ...panel, units: 1 }]);
    const switchBlock = screen.getByRole('listitem', { name: /^Core switch, 2U/u });
    const panelBlock = screen.getByRole('listitem', { name: /^Panel A, 1U/u });
    // EIA-310: 19 inches across, 1.75 inches a unit — set once, for every row.
    const grid = switchBlock.closest<HTMLElement>('[style*="--face-ratio"]');
    expect(Number(grid?.style.getPropertyValue('--face-ratio'))).toBeCloseTo(19 / 1.75);
    expect(switchBlock.style.getPropertyValue('--face-ratio')).toBe('');
    // The CSS picks a picture made for the block's height by it.
    expect(switchBlock).toHaveAttribute('data-units', '2');
    expect(panelBlock).toHaveAttribute('data-units', '1');
    // And sizes its face by them: a 19-inch front 2U tall, half as wide for its
    // height as a 1U one, rather than as tall as the block's rows.
    expect(switchBlock.style.getPropertyValue('--units')).toBe('2');
    expect(panelBlock.style.getPropertyValue('--units')).toBe('1');
    // Ports sit centered on their plate.
    expect(within(switchBlock).getByRole('img', { name: 'Core switch ports' })).toHaveAttribute(
      'preserveAspectRatio',
      'xMidYMid meet',
    );
  });

  it('says when the rack is too short or has no height', () => {
    renderElevation(3, [core, shelf]);
    expect(screen.getByText(/4 of 3U in use; 1U more than the rack holds/u)).toBeInTheDocument();
    expect(screen.queryByText(/free at the bottom/u)).not.toBeInTheDocument();
    renderElevation(null, [core]);
    const note = screen.getByText(/2 of 2U in use; rack height not set/u);
    expect(note).toHaveTextContent('Positions are counted from the top');
    expect(screen.getByLabelText('Core switch, 2U, U2–1')).toBeInTheDocument();
  });

  it('draws each device as an SVG faceplate colored by port state, with the key', () => {
    renderRack({ index: indexClient(tree), connections: [connection] });
    // Every ported device is drawn as an SVG face with a mark per port.
    const face = screen.getByRole('img', { name: 'Core switch ports' });
    expect(face.querySelectorAll('[data-port]')).toHaveLength(24);
    // The switch port patched to the panel ends at a passive hop: incomplete.
    expect(face.querySelector('[data-port="1"]')).toHaveAttribute('data-state', 'incomplete');
    // An untouched port is free.
    expect(face.querySelector('[data-port="24"]')).toHaveAttribute('data-state', 'none');
    expect(screen.getByRole('list', { name: 'Port state key' })).toHaveTextContent('Complete');
  });

  it('lights the whole chain when a port is hovered', () => {
    renderRack({ index: indexClient(tree), connections: [connection] });
    const switchFace = screen.getByRole('img', { name: 'Core switch ports' });
    const panelFace = screen.getByRole('img', { name: 'Panel A ports' });
    fireEvent.mouseEnter(switchFace.querySelector('[data-port="1"]')!);
    // The far end of the same connection lights up on the panel (port 12).
    expect(panelFace.querySelector('[data-port="12"]')?.getAttribute('class')).toContain('lit');
    // A port off the chain does not.
    expect(panelFace.querySelector('[data-port="1"]')?.getAttribute('class')).not.toContain('lit');
  });

  it('shows the shared card over a device, but not over the one whose settings are open', () => {
    const linked = { index: indexClient(tree), connections: [connection] };
    const { unmount } = renderRack(linked);
    fireEvent.mouseOver(screen.getByRole('link', { name: 'Core switch' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Core switch');
    unmount();
    renderRack({ ...linked, selectedId: core.id });
    fireEvent.mouseOver(screen.getByRole('link', { name: 'Core switch' }));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.mouseOver(screen.getByRole('link', { name: 'Panel A' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Panel A');
  });

  it('lights a VLAN’s ports on the drawing when one is selected', () => {
    renderRack({
      items: [switchItem],
      index: indexClient(tree),
      connections: [connection],
      vlanPorts: new Map([[IDS.switchItem, new Set([1])]]),
    });
    const face = screen.getByRole('img', { name: 'Core switch ports' });
    expect(face.querySelector('[data-port="1"]')?.getAttribute('class')).toContain('lit');
    expect(face.querySelector('[data-port="2"]')?.getAttribute('class')).not.toContain('lit');
  });

  it('offers a Front/Back switcher only when a rear device is present', () => {
    const back: Item = { ...panel, id: NVR_ID, name: 'Rear panel', face: 'back' };
    const { rerender } = renderElevation(12, [switchItem]);
    expect(screen.queryByRole('group', { name: 'Rack face' })).not.toBeInTheDocument();
    rerender(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation units={12} items={[switchItem, back]} />
      </Router>,
    );
    const faces = screen.getByRole('group', { name: 'Rack face' });
    // Front shows the switch, not the rear-only panel.
    expect(screen.getByRole('img', { name: 'Core switch ports' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Rear panel ports' })).not.toBeInTheDocument();
    fireEvent.click(within(faces).getByRole('button', { name: 'Back' }));
    // Back shows the rear panel, not the front-only switch.
    expect(screen.getByRole('img', { name: 'Rear panel ports' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Core switch ports' })).not.toBeInTheDocument();
  });

  it('draws a full-depth device at the same units on the back as on the front', () => {
    const nas: Item = {
      ...panel,
      id: SHELF_ID,
      type: 'server_nas',
      name: 'NAS',
      units: 2,
      fullDepth: true,
      details: {},
    };
    const pdu: Item = {
      ...panel,
      id: NVR_ID,
      type: 'pdu',
      name: 'PDU',
      units: 1,
      face: 'back',
      details: {},
    };
    render(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation units={12} items={[core, panel, nas, pdu]} onPlaceDevice={vi.fn()} />
      </Router>,
    );
    // Front: the 2U switch at U12–11 and the panel at U10, the NAS below them.
    expect(screen.getByLabelText('NAS, 2U, U9–8')).toHaveStyle({ gridRow: '7 / span 4' });
    const faces = screen.getByRole('group', { name: 'Rack face' });
    fireEvent.click(within(faces).getByRole('button', { name: 'Back' }));
    // Back: the very same units — not the top of the rack, where a back face
    // stacked on its own put it — with the rear PDU under it.
    expect(screen.getByLabelText('NAS, 2U, U9–8')).toHaveStyle({ gridRow: '7 / span 4' });
    expect(screen.queryByLabelText('NAS, 2U, U12–11')).not.toBeInTheDocument();
    expect(screen.getByLabelText('PDU, 1U, U7')).toHaveStyle({ gridRow: '11 / span 2' });
    expect(screen.queryByLabelText(/^Core switch/u)).not.toBeInTheDocument();
    // Both faces offer the same free space at the foot: the units below the deepest face.
    expect(screen.getByRole('button', { name: /Add a device here/u })).toHaveTextContent(
      '(6U free)',
    );
    fireEvent.click(within(faces).getByRole('button', { name: 'Front' }));
    expect(screen.getByRole('button', { name: /Add a device here/u })).toHaveTextContent(
      '(6U free)',
    );
  });

  it('numbers a full-depth device the same on both faces of a top-down rack', () => {
    const nas: Item = { ...switchItem, name: 'NAS', type: 'server_nas', units: 2, fullDepth: true };
    const front: Item = { ...panel, units: 3 };
    render(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation units={12} numbering="top" items={[front, nas]} />
      </Router>,
    );
    expect(screen.getByLabelText('NAS, 2U, U4–5')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('NAS, 2U, U4–5')).toBeInTheDocument();
    expect(screen.queryByLabelText('NAS, 2U, U1–2')).not.toBeInTheDocument();
  });

  it('marks the blocks sortable and works out the order after a drop', () => {
    renderElevation(12, [core, panel, shelf], vi.fn());
    const handle = within(screen.getByLabelText('Core switch, 2U, U12–11')).getByRole('button', {
      name: 'Drag Core switch',
    });
    expect(handle).toHaveAttribute('aria-roledescription', 'sortable');
    const ids = [IDS.switchItem, IDS.panel, SHELF_ID];
    expect(reorderedIds(ids, IDS.switchItem, SHELF_ID)).toEqual([
      IDS.panel,
      SHELF_ID,
      IDS.switchItem,
    ]);
    expect(reorderedIds(ids, SHELF_ID, IDS.switchItem)).toEqual([
      SHELF_ID,
      IDS.switchItem,
      IDS.panel,
    ]);
    expect(reorderedIds(ids, IDS.panel, IDS.panel)).toBeNull();
    expect(reorderedIds(ids, 'nope', IDS.panel)).toBeNull();
  });

  it('shows the device palette and adds a picked type at the bottom', () => {
    const onPlaceDevice = vi.fn();
    render(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation units={12} items={[core]} onPlaceDevice={onPlaceDevice} />
      </Router>,
    );
    const palette = screen.getByRole('toolbar', { name: 'Device palette' });
    // A tap or keyboard press adds the type at the bottom (beforeId null); the
    // drag path places it at the drop position (covered by insertedOrder).
    fireEvent.click(within(palette).getByRole('button', { name: 'Add Switch' }));
    expect(onPlaceDevice).toHaveBeenCalledWith({ kind: 'type', type: 'switch' }, null);
    // Rack-only fittings are offered too, since a rack holds them.
    expect(within(palette).getByRole('button', { name: 'Add Shelf' })).toBeInTheDocument();
    // No presets saved: no preset group.
    expect(within(palette).queryByRole('group', { name: 'Saved presets' })).toBeNull();
  });

  it('offers saved presets as chips, and the free space at the bottom picks from a sheet', () => {
    const onPlaceDevice = vi.fn();
    const preset = savedPreset('Core 24', 'Ubiquiti', 'USW-24-PoE');
    render(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation units={12} items={[core]} onPlaceDevice={onPlaceDevice} presets={[preset]} />
      </Router>,
    );
    const palette = screen.getByRole('toolbar', { name: 'Device palette' });
    fireEvent.click(within(palette).getByRole('button', { name: 'Add preset Core 24' }));
    expect(onPlaceDevice).toHaveBeenCalledWith({ kind: 'preset', id: preset.id }, null);
    // A 2U switch in a 12U rack leaves 10U free at the bottom, drawn as a button.
    fireEvent.click(screen.getByRole('button', { name: 'Add a device here (10U free)' }));
    const sheet = screen.getByRole('dialog', { name: 'Add to the rack' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add Shelf' }));
    expect(onPlaceDevice).toHaveBeenLastCalledWith({ kind: 'type', type: 'shelf' }, null);
    expect(screen.queryByRole('dialog', { name: 'Add to the rack' })).toBeNull();
  });

  it('finds a type or preset by name in the palette, and says when nothing matches', () => {
    const preset = savedPreset('48-port PoE switch — Contoso XS-48P', 'Contoso', 'XS-48P');
    render(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation units={12} items={[core]} onPlaceDevice={vi.fn()} presets={[preset]} />
      </Router>,
    );
    const palette = screen.getByRole('toolbar', { name: 'Device palette' });
    const find = within(palette).getByRole('searchbox', { name: 'Find a device type or preset' });
    // Every chip shows its whole name, presets and types alike.
    expect(
      within(palette).getByRole('button', { name: `Add preset ${preset.name}` }),
    ).toHaveTextContent(preset.name);
    expect(
      within(palette).getByRole('button', { name: 'Add Wall-mount patch panel' }),
    ).toHaveTextContent('Wall-mount patch panel');
    // Each group's word says how many it holds; nothing is read out until the box narrows them.
    expect(within(palette).getByRole('group', { name: 'Device types' })).toHaveTextContent(
      `Types ${String(ITEM_TYPES.length)}`,
    );
    expect(within(palette).getByRole('group', { name: 'Saved presets' })).toHaveTextContent(
      'Presets 1',
    );
    expect(within(palette).getByRole('status')).toBeEmptyDOMElement();
    // A word narrows both groups: "ups" leaves the UPS and drops the rest.
    fireEvent.change(find, { target: { value: 'ups' } });
    expect(within(palette).getByRole('button', { name: 'Add UPS' })).toBeInTheDocument();
    expect(within(palette).queryByRole('button', { name: 'Add Switch' })).toBeNull();
    expect(within(palette).queryByRole('group', { name: 'Saved presets' })).toBeNull();
    expect(within(palette).getByRole('status')).toHaveTextContent(
      `1 match of ${String(ITEM_TYPES.length + 1)}`,
    );
    expect(within(palette).getByRole('group', { name: 'Device types' })).toHaveTextContent(
      'Types 1',
    );
    // A preset is found by its model as well as its name.
    fireEvent.change(find, { target: { value: 'xs-48' } });
    expect(
      within(palette).getByRole('button', { name: `Add preset ${preset.name}` }),
    ).toBeInTheDocument();
    expect(within(palette).queryByRole('group', { name: 'Device types' })).toBeNull();
    fireEvent.change(find, { target: { value: 'zeppelin' } });
    expect(within(palette).getByText('Nothing matches “zeppelin”.')).toBeInTheDocument();
    expect(within(palette).queryAllByRole('button')).toHaveLength(0);
  });

  it('shows whole rows of each palette group, a last cell that shows the rest, and every chip in the sheet', () => {
    // jsdom lays nothing out, so each group's grid is said to be four
    // columns wide, the way a desktop lays the palette out.
    const real = window.getComputedStyle.bind(window);
    const fourAcross = document.createElement('div').style;
    fourAcross.gridTemplateColumns = '152px 152px 152px 152px';
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
      element.getAttribute('role') === 'group' ? fourAcross : real(element, pseudo),
    );
    const presets = [
      savedPreset('Core 24', 'Ubiquiti', 'USW-24-PoE'),
      { ...savedPreset('Edge 8', 'Ubiquiti', 'USW-8'), id: '78787878-7878-4878-8878-787878787878' },
      {
        ...savedPreset('Rack UPS', 'Eaton', '5P1500R'),
        id: '79797979-7979-4979-8979-797979797979',
      },
    ];
    render(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation units={12} items={[core]} onPlaceDevice={vi.fn()} presets={presets} />
      </Router>,
    );
    const inline = screen.getByRole('toolbar', { name: 'Device palette' });
    const types = within(inline).getByRole('group', { name: 'Device types' });
    const chips = () => within(types).getAllByRole('button', { name: /^Add /u });
    // Two rows of four: seven types and the cell that says how many more.
    const hidden = ITEM_TYPES.length - 7;
    expect(chips()).toHaveLength(7);
    expect(types).toHaveTextContent(`Types 7 of ${String(ITEM_TYPES.length)}`);
    const more = within(types).getByRole('button', { name: `${String(hidden)} more device types` });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    // Three presets fit their two rows whole: no cell, and the count is the whole.
    const saved = within(inline).getByRole('group', { name: 'Saved presets' });
    expect(within(saved).getAllByRole('button')).toHaveLength(presets.length);
    expect(saved).toHaveTextContent(`Presets ${String(presets.length)}`);
    // The cell shows every type and turns into the way back.
    fireEvent.click(more);
    expect(chips()).toHaveLength(ITEM_TYPES.length);
    expect(types).toHaveTextContent(`Types ${String(ITEM_TYPES.length)}`);
    fireEvent.click(within(types).getByRole('button', { name: 'Show fewer device types' }));
    expect(chips()).toHaveLength(7);
    // The sheet the free space opens is for choosing from all of them.
    fireEvent.click(screen.getByRole('button', { name: 'Add a device here (10U free)' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Add to the rack' })).getByRole(
      'toolbar',
      { name: 'Add to the rack' },
    );
    const sheetTypes = within(sheet).getByRole('group', { name: 'Device types' });
    expect(within(sheetTypes).getAllByRole('button')).toHaveLength(ITEM_TYPES.length);
    expect(within(sheetTypes).queryByRole('button', { name: /more device types/u })).toBeNull();
  });

  it('draws no free-space button when the rack is full or its height is unknown', () => {
    render(
      <Router hook={memoryLocation({ path: `/racks/${IDS.rack}` }).hook}>
        <RackElevation units={null} items={[core]} onPlaceDevice={vi.fn()} />
      </Router>,
    );
    expect(screen.queryByRole('button', { name: /Add a device here/u })).toBeNull();
  });

  it('hides the palette when the rack is read-only (no onPlaceDevice)', () => {
    renderElevation(12, [core]);
    expect(screen.queryByRole('toolbar', { name: 'Device palette' })).not.toBeInTheDocument();
  });
});

describe('insertedOrder', () => {
  it('places a dropped device before the block it landed on, at the bottom otherwise', () => {
    expect(insertedOrder(['a', 'b', 'c'], 'x', 'b')).toEqual(['a', 'x', 'b', 'c']);
    expect(insertedOrder(['a', 'b', 'c'], 'x', null)).toEqual(['a', 'b', 'c', 'x']);
    // A beforeId the rack no longer holds falls back to the bottom.
    expect(insertedOrder(['a', 'b', 'c'], 'x', 'gone')).toEqual(['a', 'b', 'c', 'x']);
    // A re-placed id is removed first, so it is never listed twice.
    expect(insertedOrder(['a', 'x', 'c'], 'x', 'c')).toEqual(['a', 'x', 'c']);
  });
});

describe('product pictures on the rack', () => {
  const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';

  it('wears a mounted device’s model picture in place of its type icon', () => {
    const { hook } = memoryLocation({ path: `/racks/${IDS.rack}` });
    render(
      <Router hook={hook}>
        <RackElevation
          units={12}
          items={[{ ...core, make: 'Ubiquiti', model: 'USW-24-PoE' }, shelf]}
          pictures={new Map([['ubiquiti|usw-24-poe', PICTURE]])}
        />
      </Router>,
    );
    const list = screen.getByRole('list', { name: 'Rack elevation' });
    const pictured = within(list).getByRole('listitem', { name: /Core switch/u });
    expect(pictured.querySelector('img[data-device="picture"]')).toHaveAttribute('src', PICTURE);
    // The shelf's model has no picture, so it keeps its line icon.
    const plain = within(list).getByRole('listitem', { name: /Shelf 1/u });
    expect(plain.querySelector('img[data-device="picture"]')).toBeNull();
    expect(plain.querySelector('svg[data-icon="shelf"]')).not.toBeNull();
  });
});
