// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { indexClient } from '../../shared/connections.ts';
import { createQueryClient } from '../App.tsx';
import { connection, fixtureRooms, IDS, switchItem, tree } from '../test-utils/fixtures.ts';
import { ToastProvider } from './Toast.tsx';
import {
  breakingLinks,
  flattenTree,
  guideLines,
  MoveConfirm,
  planMove,
  TreeView,
} from './TreeView.tsx';
import type { ClientTree } from '../../shared/schemas/responses.ts';

describe('flattenTree', () => {
  it('lists nodes depth-first with levels and parents', () => {
    const nodes = flattenTree(tree);
    expect(nodes.map((node) => `${String(node.depth)}:${node.kind}:${node.label}`)).toEqual([
      '0:Property:Clinic',
      '1:Room:Server closet',
      '2:Room:Under the desk',
      '3:Device:AP Lobby',
      '3:Cable run:D-01',
      '2:Rack:Rack 1',
      '3:Device:Core switch',
      '3:Device:Panel A',
    ]);
    expect(nodes[1]?.parentId).toBe(IDS.property);
    expect(nodes[1]?.hasChildren).toBe(true);
    expect(nodes[3]?.hasChildren).toBe(false);
  });

  it('lists the devices of a rack or room in hierarchy order: ONT, router, switch', () => {
    const { property, closet } = fixtureRooms();
    const rack = closet.racks[0];
    if (rack === undefined) {
      throw new Error('fixture rack');
    }
    const router = { ...switchItem, id: 'router-1', name: 'Gateway', type: 'router' as const };
    const ont = { ...switchItem, id: 'ont-1', name: 'ONT', type: 'modem_ont' as const };
    const reordered: ClientTree = {
      ...tree,
      properties: [
        {
          ...property,
          rooms: [{ ...closet, racks: [{ ...rack, items: [...rack.items, router, ont] }] }],
        },
      ],
    };
    const labels = flattenTree(reordered)
      .filter((node) => node.kind === 'Device')
      .map((node) => node.label);
    expect(labels).toEqual(['AP Lobby', 'ONT', 'Gateway', 'Core switch', 'Panel A']);
  });

  it('gives an external location its own icon', () => {
    const external: ClientTree = {
      ...tree,
      properties: tree.properties.map((property) => ({
        ...property,
        rooms: property.rooms.map((entry) => ({
          ...entry,
          room: { ...entry.room, spaceType: 'external' as const },
        })),
      })),
    };
    const closet = flattenTree(external).find((node) => node.label === 'Server closet');
    expect(closet?.icon).toBe('external');
  });

  it('knows where a dropped item would go, and only items move', () => {
    const nodes = flattenTree(tree);
    const byLabel = (label: string) => nodes.find((node) => node.label === label);
    expect(byLabel('Server closet')?.drop).toEqual({ roomId: IDS.room });
    expect(byLabel('Rack 1')?.drop).toEqual({ rackId: IDS.rack });
    expect(byLabel('AP Lobby')?.drop).toBeNull();
    expect(byLabel('AP Lobby')?.draggable).toBe(true);
    expect(byLabel('D-01')?.draggable).toBe(false);
    expect(byLabel('Rack 1')?.draggable).toBe(false);
  });
});

describe('guideLines', () => {
  it('carries a line past a row only while its ancestor has more children below', () => {
    // property > room > (rack > item, sub-room > item), room
    const rows = [
      { depth: 0 },
      { depth: 1 },
      { depth: 2 },
      { depth: 3 },
      { depth: 2 },
      { depth: 3 },
      { depth: 1 },
    ];
    expect(guideLines(rows)).toEqual([
      [],
      [true], // the property has a second room below
      [true, true], // the rack is followed by the sub-room
      [true, true, false], // the rack's only item: its line ends here
      [true, false], // the sub-room is the room's last child
      [true, false, false], // its item is last too; the room's line carries on to the second room
      [false], // the second room is the property's last child
    ]);
  });
});

describe('planMove', () => {
  const nodes = flattenTree(tree);
  it('moves an item onto a room or rack of the same property, never onto its own place', () => {
    expect(planMove(nodes, `drag:${IDS.ap}`, `drop:${IDS.room}`)).toMatchObject({
      destination: { roomId: IDS.room },
    });
    expect(planMove(nodes, `drag:${IDS.ap}`, `drop:${IDS.rack}`)).toMatchObject({
      destination: { rackId: IDS.rack },
    });
    // Its own sub-room, itself, a drop, or a rack item that holds nothing: no move.
    expect(planMove(nodes, `drag:${IDS.ap}`, `drop:${IDS.subRoom}`)).toBeNull();
    expect(planMove(nodes, `drag:${IDS.ap}`, `drop:${IDS.ap}`)).toBeNull();
    expect(planMove(nodes, `drag:${IDS.ap}`, `drop:${IDS.drop}`)).toBeNull();
    expect(planMove(nodes, `drag:${IDS.switchItem}`, `drop:${IDS.panel}`)).toBeNull();
    expect(planMove(nodes, `drag:${IDS.room}`, `drop:${IDS.rack}`)).toBeNull();
  });
});

describe('TreeView', () => {
  function renderTree(currentId: string | null = null) {
    const memory = memoryLocation({ path: '/', record: true });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <Router hook={memory.hook}>
            <TreeView tree={tree} currentId={currentId} />
          </Router>
        </ToastProvider>
      </QueryClientProvider>,
    );
    return memory;
  }

  it('renders an ARIA tree with one tab stop on the current node', () => {
    renderTree(IDS.rack);
    const items = screen.getAllByRole('treeitem');
    expect(items).toHaveLength(8);
    const current = screen.getByRole('treeitem', { name: /Rack 1/u });
    expect(current).toHaveAttribute('tabindex', '0');
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(items.filter((item) => item.getAttribute('tabindex') === '0')).toHaveLength(1);
  });

  it('writes a room’s story under its name, beside its short ID, not beside the name', () => {
    const { property, closet } = fixtureRooms();
    const onFloor: ClientTree = {
      ...tree,
      properties: [
        {
          ...property,
          rooms: [
            {
              ...closet,
              room: { ...closet.room, name: 'Open studio and model shop', floor: 'Floor 2' },
            },
          ],
        },
      ],
    };
    const memory = memoryLocation({ path: '/', record: true });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <Router hook={memory.hook}>
            <TreeView tree={onFloor} currentId={null} />
          </Router>
        </ToastProvider>
      </QueryClientProvider>,
    );
    const row = screen.getByRole('treeitem', { name: /Open studio and model shop/u });
    const chip = within(row).getByText('Floor 2');
    const name = within(row).getByText('Open studio and model shop');
    // The chip shares the line beneath the name, so the name has the row's
    // whole width: it is not the name's sibling on the name's line.
    expect(chip.parentElement).not.toBe(name.parentElement);
    expect(name.parentElement).toContainElement(chip);
    // A row with neither a short ID nor a story draws no empty line.
    const rack = screen.getByRole('treeitem', { name: /Rack 1/u });
    expect(within(rack).getByText('Rack 1').nextElementSibling).toBeNull();
  });

  it('chips an item that is not installed, and nothing else', () => {
    const { property, closet } = fixtureRooms();
    const rack = closet.racks[0];
    if (rack === undefined) {
      throw new Error('fixture rack');
    }
    const planned = {
      ...switchItem,
      id: 'planned-1',
      name: 'New core',
      status: 'planned' as const,
    };
    const withPlanned: ClientTree = {
      ...tree,
      properties: [
        {
          ...property,
          rooms: [{ ...closet, racks: [{ ...rack, items: [...rack.items, planned] }] }],
        },
      ],
    };
    expect(
      flattenTree(withPlanned)
        .filter((node) => node.kind === 'Device')
        .map((node) =>
          node.mark === undefined || node.mark === null
            ? node.label
            : `${node.label} [${node.mark.label}]`,
        ),
    ).toEqual(['AP Lobby', 'Core switch', 'New core [Planned]', 'Panel A']);
    const memory = memoryLocation({ path: '/', record: true });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <Router hook={memory.hook}>
            <TreeView tree={withPlanned} currentId={null} />
          </Router>
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole('treeitem', { name: /New core/u })).toHaveTextContent('Planned');
    expect(screen.getByRole('treeitem', { name: /Core switch/u })).not.toHaveTextContent(
      'Installed',
    );
  });

  it('moves with arrow keys, collapses with ArrowLeft, and opens with Enter', () => {
    const memory = renderTree();
    const property = screen.getByRole('treeitem', { name: /Clinic/u });
    property.focus();
    fireEvent.keyDown(property, { key: 'ArrowDown' });
    expect(screen.getByRole('treeitem', { name: /Server closet/u })).toHaveFocus();

    const closet = screen.getByRole('treeitem', { name: /Server closet/u });
    fireEvent.keyDown(closet, { key: 'ArrowLeft' });
    expect(closet).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('treeitem', { name: /Rack 1/u })).not.toBeInTheDocument();
    fireEvent.keyDown(closet, { key: 'ArrowRight' });
    expect(closet).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('treeitem', { name: /Rack 1/u })).toBeInTheDocument();

    fireEvent.keyDown(closet, { key: 'End' });
    expect(screen.getByRole('treeitem', { name: /Panel A/u })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('treeitem', { name: /Panel A/u }), { key: 'Enter' });
    expect(memory.history.at(-1)).toBe(`/items/${IDS.panel}`);
  });

  it('collapses from the toggle button', () => {
    renderTree();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Rack 1' }));
    expect(screen.queryByRole('treeitem', { name: /Core switch/u })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Rack 1' }));
    expect(screen.getByRole('treeitem', { name: /Core switch/u })).toBeInTheDocument();
  });

  it('duplicates or deletes a node from its row menu, asking before deleting', () => {
    renderTree();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Core switch' }));
    const menu = screen.getByRole('menu', { name: 'Actions for Core switch' });
    expect(
      within(menu).getByRole('menuitem', { name: 'Duplicate Core switch' }),
    ).toBeInTheDocument();
    // Delete opens a confirm sheet at the tree level, not inside the menu.
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(screen.getByRole('dialog', { name: 'Delete Core switch?' })).toBeInTheDocument();
  });

  it('opens the row menu from the keyboard and walks it with the arrows', () => {
    renderTree(IDS.switchItem);
    const row = screen.getByRole('treeitem', { name: /Core switch/u });
    row.focus();
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Actions for Core switch' });
    const duplicate = within(menu).getByRole('menuitem', { name: 'Duplicate Core switch' });
    const remove = within(menu).getByRole('menuitem', { name: 'Delete' });
    expect(duplicate).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(remove).toHaveFocus();
    // The arrows stay inside the menu: the row behind does not move.
    expect(screen.getByRole('treeitem', { name: /Core switch/u })).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(duplicate).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(remove).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(duplicate).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'End' });
    expect(remove).toHaveFocus();
    // Other keys are left alone: still open, focus where it was.
    fireEvent.keyDown(menu, { key: 'a' });
    expect(remove).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(row).toHaveFocus();
    // The menu key opens it too; a plain F10 does not.
    fireEvent.keyDown(row, { key: 'F10' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.keyDown(row, { key: 'ContextMenu' });
    expect(screen.getByRole('menu', { name: 'Actions for Core switch' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Tab' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    // A tap elsewhere closes it too; a press on its own button starts no drag.
    fireEvent.keyDown(row, { key: 'ContextMenu' });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Actions for Core switch' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('offers only delete for a node that cannot be duplicated', () => {
    renderTree();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for D-01' }));
    const menu = screen.getByRole('menu', { name: 'Actions for D-01' });
    expect(within(menu).queryByRole('menuitem', { name: /Duplicate/u })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });
});

describe('breakingLinks', () => {
  it('describes the links a planned move would break, from the item side', () => {
    // The desk becomes a room of its own, so a move there leaves the rack link out of reach.
    const { property, closet, desk } = fixtureRooms();
    const apart = {
      ...tree,
      properties: [
        {
          ...property,
          rooms: [
            { ...closet, rooms: [] },
            { ...desk, room: { ...desk.room, parentRoomId: null, name: 'Reception' } },
          ],
        },
      ],
    };
    const nodes = flattenTree(apart);
    const plan = planMove(nodes, `drag:${IDS.switchItem}`, `drop:${IDS.subRoom}`);
    if (plan === null) {
      throw new Error('expected a plan');
    }
    expect(breakingLinks(indexClient(apart), [connection], plan)).toEqual([
      'Port 1 → Panel A port 12 · RJ45 · Server closet · Rack 1',
    ]);
    const nearby = planMove(nodes, `drag:${IDS.switchItem}`, `drop:${IDS.room}`);
    if (nearby === null) {
      throw new Error('expected a plan');
    }
    expect(breakingLinks(indexClient(apart), [connection], nearby)).toEqual([]);
  });
});

describe('MoveConfirm', () => {
  const nodes = flattenTree(tree);
  const plan = planMove(nodes, `drag:${IDS.ap}`, `drop:${IDS.room}`);
  if (plan === null) {
    throw new Error('expected a plan');
  }

  it('says where the item goes and that its links stay, then moves or keeps it', () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(
      <MoveConfirm
        plan={plan}
        breaking={[]}
        pending={false}
        error={undefined}
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );
    const group = screen.getByRole('group', { name: 'Confirm moving AP Lobby' });
    expect(group).toHaveTextContent('moves to Room: Server closet');
    expect(group).toHaveTextContent('Its links stay as they are.');
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lists what breaks, shows the server error, and waits while moving', () => {
    render(
      <MoveConfirm
        plan={plan}
        breaking={['Port 1 → Panel A port 12 · RJ45']}
        pending
        error="The device has no property"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('group', { name: 'Confirm moving AP Lobby' })).toHaveTextContent(
      'This breaks 1 link the rules no longer allow:',
    );
    expect(screen.getByRole('listitem')).toHaveTextContent('Port 1 → Panel A port 12');
    expect(screen.getByRole('alert')).toHaveTextContent('The device has no property');
    expect(screen.getByRole('button', { name: 'Moving…' })).toBeDisabled();
  });
});
