// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DndContext } from '@dnd-kit/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type ClientIndex, indexClient } from '../../../shared/connections.ts';
import {
  connection,
  fixtureRooms,
  IDS,
  panel,
  rack,
  switchItem,
  tree,
} from '../../test-utils/fixtures.ts';
import { type PortHolder, portHolders } from './holders.ts';
import { PortFaceplate } from './PortFaceplate.tsx';
import type { Item } from '../../../shared/schemas/item.ts';

/**
 * The fixture client with one device swapped in. The hover card reads the
 * device out of the client index (one card, one source), so a test that changes
 * a device's ports has to change the tree it is indexed from.
 */
function indexWith(item: Item): ClientIndex {
  const { property, closet } = fixtureRooms();
  return indexClient({
    ...tree,
    properties: [{ ...property, rooms: [{ ...closet, racks: [{ rack, items: [item, panel] }] }] }],
  });
}

const linked: PortHolder = {
  text: 'Panel A port 12',
  links: [{ id: IDS.connection, side: '' }],
  open: false,
  ends: [{ side: '', itemId: IDS.panel, name: 'Panel A', dropLabel: null, linkId: IDS.connection }],
};

const landed: PortHolder = {
  text: 'Run D-01 to Reception',
  links: [],
  open: false,
  ends: [
    { side: '', itemId: null, name: 'Run D-01 to Reception', dropLabel: 'D-01', linkId: null },
  ],
};

describe('PortFaceplate', () => {
  it('lays odd ports over even ones, colors each by what holds it, and names the far end', () => {
    const holders = new Map<number, PortHolder>([
      [1, linked],
      [4, landed],
    ]);
    render(<PortFaceplate item={switchItem} capacity={8} holders={holders} />);
    const plate = screen.getByRole('group', { name: 'Core switch faceplate' });
    const squares = within(plate).getAllByRole('img');
    expect(squares).toHaveLength(8);
    // The tag the port carries is spoken bare while no VLAN table is given.
    expect(squares[0]).toHaveAccessibleName('Port 1: linked, Panel A port 12, VLAN 10');
    expect(squares[3]).toHaveAccessibleName(
      'Port 4: run landed, not linked, Run D-01 to Reception',
    );
    expect(squares[1]).toHaveAccessibleName('Port 2: free');
    // Odd ports on the top row, even beneath
    expect(squares[0]?.closest('[data-row]')).toHaveAttribute('data-row', 'top');
    expect(squares[1]?.closest('[data-row]')).toHaveAttribute('data-row', 'bottom');
    // The far device is a link beside its port; a run is named but not linked
    expect(within(plate).getByRole('link', { name: 'Panel A' })).toHaveAttribute(
      'href',
      `/items/${IDS.panel}`,
    );
    expect(within(plate).getByText('D-01')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Faceplate legend' })).toHaveTextContent('Free');
  });

  it('groups the ports in banks of twelve that wrap to the width, odd over even in each', () => {
    render(<PortFaceplate item={switchItem} capacity={30} holders={new Map()} />);
    const plate = screen.getByRole('group', { name: 'Core switch faceplate' });
    // 30 ports: two full banks of twelve and a last bank of six, each its own
    // grid inside the plate, so a narrow card stacks them instead of clipping
    // one long row of fifteen columns.
    const banks = [...plate.children];
    expect(banks).toHaveLength(3);
    expect(banks.map((bank) => within(bank as HTMLElement).getAllByRole('img').length)).toEqual([
      12, 12, 6,
    ]);
    expect((banks[0] as HTMLElement).style.gridTemplateColumns).toContain('repeat(6,');
    expect((banks[2] as HTMLElement).style.gridTemplateColumns).toContain('repeat(3,');
    // Port 13 opens the second bank in its first column, on the top row.
    const thirteen = within(banks[1] as HTMLElement).getAllByRole('img')[0];
    expect(thirteen).toHaveAccessibleName('Port 13: free');
    const cell = thirteen?.closest('[data-row]');
    expect(cell).toHaveAttribute('data-row', 'top');
    expect((cell as HTMLElement | null)?.style.gridColumn).toBe('1');
    // A small device is one bank.
    const { container } = render(
      <PortFaceplate item={{ ...switchItem, name: 'Edge' }} capacity={8} holders={new Map()} />,
    );
    expect(within(container).getByRole('group', { name: 'Edge faceplate' }).children).toHaveLength(
      1,
    );
  });

  it('keeps a far-end line in every cell once any port shows one, so a row of jacks is level', () => {
    const { rerender } = render(
      <PortFaceplate item={switchItem} capacity={8} holders={new Map([[1, linked]])} />,
    );
    const plate = screen.getByRole('group', { name: 'Core switch faceplate' });
    // Port 1 names its far end, so every cell keeps the line for one —
    // port 3, with nothing at its far end, sits level with port 1.
    expect(plate).toHaveAttribute('data-chips', '');
    // A plate where no port names a far end gives that line no height at all.
    rerender(<PortFaceplate item={switchItem} capacity={8} holders={new Map()} />);
    expect(screen.getByRole('group', { name: 'Core switch faceplate' })).not.toHaveAttribute(
      'data-chips',
    );
    // The compact plate draws neither line.
    rerender(
      <PortFaceplate item={switchItem} capacity={8} holders={new Map([[1, linked]])} compact />,
    );
    expect(screen.getByRole('group', { name: 'Core switch faceplate' })).not.toHaveAttribute(
      'data-chips',
    );
  });

  it('follows a panel’s numbering and names a breakout port’s legs and cassette (I2/I3/I4)', () => {
    const item: Item = {
      ...panel,
      type: 'patch_panel',
      name: 'MPO panel',
      details: {
        numberStart: 101,
        cassettes: [{ id: 'a', name: 'Voice', portCount: 4 }],
        ports: [{ number: 1, label: '', vlan: '', connectedTo: '', poe: false, positions: 4 }],
      },
    };
    render(<PortFaceplate item={item} capacity={4} holders={new Map<number, PortHolder>()} />);
    const plate = screen.getByRole('group', { name: 'MPO panel faceplate' });
    const squares = within(plate).getAllByRole('img');
    // Port 1 is numbered 101, a four-leg breakout, in the Voice cassette.
    expect(squares[0]).toHaveAccessibleName('Port 101: free, 4 positions, Voice');
    expect(squares[0]).toHaveTextContent('101');
    // The next port follows the numbering and stays a plain jack.
    expect(squares[1]).toHaveAccessibleName('Port 102: free, Voice');
  });

  it('names the VLAN of a port when the property’s table knows the tag', () => {
    render(
      <PortFaceplate
        item={switchItem}
        capacity={2}
        holders={new Map<number, PortHolder>()}
        vlanNames={new Map([['10', 'Staff']])}
      />,
    );
    const squares = within(
      screen.getByRole('group', { name: 'Core switch faceplate' }),
    ).getAllByRole('img');
    expect(squares[0]).toHaveAccessibleName('Port 1: free, VLAN 10 · Staff');
    // A port with no tag says nothing about VLANs.
    expect(squares[1]).toHaveAccessibleName('Port 2: free');
  });

  it('speaks a tag the property’s table does not hold, without a name', () => {
    render(
      <PortFaceplate
        item={switchItem}
        capacity={1}
        holders={new Map<number, PortHolder>()}
        vlanNames={new Map([['20', 'Cameras']])}
      />,
    );
    const [square] = within(
      screen.getByRole('group', { name: 'Core switch faceplate' }),
    ).getAllByRole('img');
    expect(square).toHaveAccessibleName('Port 1: free, VLAN 10');
  });

  it('offers each port as a button when asked, and marks a panel port with one side free', () => {
    const onSelect = vi.fn();
    const half: PortHolder = { ...linked, open: true };
    render(
      <PortFaceplate
        item={panel}
        capacity={4}
        holders={new Map([[1, half]])}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Port 3: free/u }));
    // A plain press links or traces the one port; Shift extends a range.
    expect(onSelect).toHaveBeenCalledWith(3, false);
    fireEvent.click(screen.getByRole('button', { name: /^Port 4: free/u }), { shiftKey: true });
    expect(onSelect).toHaveBeenCalledWith(4, true);
    expect(
      screen.getByRole('button', { name: /^Port 1: linked on one side/u }),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Faceplate legend' })).toHaveTextContent(
      'One side free',
    );
  });

  it('rings the ports picked into the bulk-edit range and speaks them as selected', () => {
    render(
      <PortFaceplate
        item={switchItem}
        capacity={4}
        holders={new Map<number, PortHolder>()}
        onSelect={vi.fn()}
        selected={new Set([2, 3])}
      />,
    );
    const plate = screen.getByRole('group', { name: 'Core switch faceplate' });
    expect(within(plate).getByRole('button', { name: /^Port 2: free, selected$/u })).toBeVisible();
    expect(within(plate).getByRole('button', { name: /^Port 3: free, selected$/u })).toBeVisible();
    expect(within(plate).getByRole('button', { name: /^Port 4: free$/u })).toBeVisible();
    expect(plate.querySelectorAll('[data-selected]')).toHaveLength(2);
  });

  it('colors by connection state and shows the shared key when links are known', () => {
    const index = indexClient(tree);
    const holders = portHolders(switchItem, index, [connection]);
    render(
      <PortFaceplate
        item={switchItem}
        capacity={24}
        holders={holders}
        index={index}
        connections={[connection]}
      />,
    );
    const group = screen.getByRole('group', { name: 'Core switch faceplate' });
    // Port 1 patches the panel, a passive hop with nothing beyond: incomplete.
    expect(within(group).getByLabelText(/^Port 1:/u)).toHaveAccessibleName(
      expect.stringContaining('incomplete'),
    );
    expect(within(group).getByLabelText(/^Port 2:/u)).toHaveAccessibleName(
      expect.stringContaining('free'),
    );
    // The one shared state key replaces the simpler legend.
    expect(screen.getByRole('list', { name: 'Port state key' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Faceplate legend' })).not.toBeInTheDocument();
    // The hover card names what is on the port.
    fireEvent.mouseOver(within(group).getByLabelText(/^Port 1:/u));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Panel A port 12');
  });

  it('shows link speed and a PoE marker on the port', () => {
    const withSpeed: Item = {
      ...switchItem,
      details: {
        portCount: 2,
        ports: [{ number: 1, label: '', vlan: '', connectedTo: '', poe: true, speed: '1G' }],
      },
    };
    render(<PortFaceplate item={withSpeed} capacity={2} holders={new Map<number, PortHolder>()} />);
    expect(screen.getAllByText('1G').length).toBeGreaterThan(0);
    expect(document.querySelector('[data-tooltip="PoE"]')).toBeInTheDocument();
  });

  it('says a port’s duplex in its spoken label and hover card', () => {
    const withDuplex: Item = {
      ...switchItem,
      details: {
        portCount: 2,
        ports: [
          {
            number: 1,
            label: '',
            vlan: '',
            connectedTo: '',
            poe: false,
            speed: '1G',
            duplex: 'full',
          },
        ],
      },
    };
    render(
      <PortFaceplate
        item={withDuplex}
        capacity={2}
        holders={new Map<number, PortHolder>()}
        index={indexWith(withDuplex)}
        connections={[]}
      />,
    );
    const [first, second] = within(
      screen.getByRole('group', { name: 'Core switch faceplate' }),
    ).getAllByRole('img');
    expect(first).toHaveAccessibleName(/1G, full duplex/u);
    expect(second).not.toHaveAccessibleName(/duplex/u);
    // The hover card names the fact rather than repeating the word.
    fireEvent.mouseOver(first!);
    const card = screen.getByRole('tooltip');
    expect(within(card).getByText('Duplex').nextElementSibling).toHaveTextContent('full');
  });

  it('shows a port’s history in its hover card', () => {
    const history = new Map([
      [1, [{ at: '2026-09-05', text: 'connected to: Printer → AP Lobby' }]],
    ]);
    render(
      <PortFaceplate
        item={switchItem}
        capacity={2}
        holders={new Map<number, PortHolder>()}
        index={indexWith(switchItem)}
        connections={[]}
        history={history}
      />,
    );
    fireEvent.mouseOver(screen.getAllByRole('img')[0]!);
    const card = screen.getByRole('tooltip');
    expect(card).toHaveTextContent('connected to: Printer → AP Lobby');
    expect(card).toHaveTextContent('2026-09-05');
  });

  it('draws the one shared card on each port: its kind line, path, and facts', () => {
    const index = indexClient(tree);
    render(
      <PortFaceplate
        item={switchItem}
        path="ACME/HQ/RM01/SW01"
        capacity={2}
        holders={portHolders(switchItem, index, [connection])}
        vlanNames={new Map([['10', 'Staff']])}
        index={index}
        connections={[connection]}
      />,
    );
    const [first, second] = screen.getAllByRole('img');
    // One card at a time, and none until a port is pointed at. The card says it
    // all, so the port has no tooltip of its own to stand on top of it.
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(first).toHaveAttribute('data-tooltip', '');
    fireEvent.mouseOver(first!);
    const card = screen.getByRole('tooltip');
    // The same card the map and the rack draw: a title, the kind line, then
    // the facts as a key/value grid — the first of them the port's state.
    expect(within(card).getByText('Port 1')).toBeInTheDocument();
    expect(within(card).getByText('Port')).toBeInTheDocument();
    const terms = within(card)
      .getAllByRole('term')
      .map((term) => term.textContent);
    expect(terms).toEqual(['State', 'Path', 'Far end', 'VLAN', 'PoE']);
    expect(within(card).getByText('State').nextElementSibling).toHaveTextContent('Incomplete');
    expect(within(card).getByText('Path').nextElementSibling).toHaveTextContent(
      'ACME/HQ/RM01/SW01/1',
    );
    expect(within(card).getByText('VLAN').nextElementSibling).toHaveTextContent('10 · Staff');
    // A port the device records nothing about shows only the facts it has.
    fireEvent.mouseOut(first!);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.focus(second!);
    expect(
      within(screen.getByRole('tooltip'))
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['State', 'Path']);
    fireEvent.blur(second!);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    // A patch being dragged across the plate keeps the ports beneath it in sight.
    fireEvent.mouseOver(first!, { buttons: 1 });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('keeps the compact form and an untraceable plate free of cards', () => {
    render(
      <PortFaceplate item={switchItem} capacity={2} holders={new Map<number, PortHolder>()} />,
    );
    const [first] = screen.getAllByRole('img');
    fireEvent.mouseOver(first!);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    // Its label is its tooltip instead.
    expect(first).toHaveAttribute('data-tooltip', first?.getAttribute('aria-label'));
  });

  it('makes each port a drag handle for patching when asked', () => {
    render(
      <DndContext>
        <PortFaceplate
          item={switchItem}
          capacity={4}
          holders={new Map<number, PortHolder>()}
          patch
        />
      </DndContext>,
    );
    const plate = screen.getByRole('group', { name: 'Core switch faceplate' });
    const buttons = within(plate).getAllByRole('button');
    expect(buttons).toHaveLength(4);
    // Each port is a real, labeled drag handle (a11y), not a bare square.
    expect(buttons[0]).toHaveAttribute('aria-roledescription', 'draggable');
    expect(buttons[0]).toHaveAccessibleName(expect.stringContaining('Port 1: free'));
    // No patching means no drag handles: the squares stay plain images.
    render(
      <PortFaceplate item={switchItem} capacity={4} holders={new Map<number, PortHolder>()} />,
    );
    expect(screen.getAllByRole('img')).toHaveLength(4);
  });

  it('keeps the compact form to the squares alone', () => {
    render(
      <PortFaceplate item={switchItem} capacity={2} holders={new Map([[1, linked]])} compact />,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Faceplate legend' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(2);
  });
});

describe('PortFaceplate port menu', () => {
  it('asks for a port’s menu at the pointer on a right-click, and to remove on Backspace', () => {
    const onMenu = vi.fn();
    const onRemove = vi.fn();
    const holders = new Map<number, PortHolder>([[1, linked]]);
    render(
      <PortFaceplate
        item={switchItem}
        capacity={4}
        holders={holders}
        onSelect={vi.fn()}
        onMenu={onMenu}
        onRemove={onRemove}
      />,
    );
    const port = screen.getByRole('button', { name: /^Port 1:/u });
    fireEvent.contextMenu(port, { clientX: 12, clientY: 34 });
    expect(onMenu).toHaveBeenCalledWith(1, { x: 12, y: 34 });
    fireEvent.keyDown(port, { key: 'Delete' });
    expect(onRemove).toHaveBeenCalledWith(1);
    // Other keys are left to the page.
    fireEvent.keyDown(port, { key: 'Enter' });
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
