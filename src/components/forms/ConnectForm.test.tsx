// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { indexClient } from '../../../shared/connections.ts';
import { BLANK_LINK_DETAILS } from '../../../shared/schemas/connection.ts';
import { ap, drop, fixtureRooms, IDS, rack, switchItem, tree } from '../../test-utils/fixtures.ts';
import { fakeMutation } from '../../test-utils/mutation.ts';
import { ConnectForm } from './ConnectForm.tsx';
import type { ConnectionInput } from '../../../shared/schemas/connection.ts';
import type { ClientTree, RoomTree } from '../../../shared/schemas/responses.ts';

function optionLabels(select: HTMLElement): (string | null)[] {
  return within(select)
    .getAllByRole('option')
    .map((option) => option.textContent);
}

function withRooms(rooms: RoomTree[]): ClientTree {
  const { property } = fixtureRooms();
  return { ...tree, properties: [{ ...property, rooms }] };
}

/**
 * The access point and its drop in a room of their own (a sub-room counts
 * as the same room, so no run would be needed) and the drop landing on a
 * numbered port of the panel.
 */
function treeWithLandingPort(port: number): ClientTree {
  const { closet, desk } = fixtureRooms();
  return withRooms([
    { ...closet, rooms: [] },
    {
      ...desk,
      room: { ...desk.room, parentRoomId: null, name: 'Reception' },
      drops: [{ ...drop, fromNode: { type: 'item', id: IDS.panel, port } }],
    },
  ]);
}

const ROUTER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
/** An AV pair: a screen and the amplifier that feeds it. */
const SCREEN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const AMPLIFIER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

/** A Wi-Fi router in the closet: a mesh parent for the access point. */
function treeWithWifiRouter(): ClientTree {
  const { closet } = fixtureRooms();
  const router = {
    ...switchItem,
    id: ROUTER_ID,
    type: 'router' as const,
    name: 'Gateway',
    roomId: IDS.room,
    rackId: null,
    details: { wifi: true },
  };
  return withRooms([{ ...closet, items: [...closet.items, router] }]);
}

/** Only the switch in its rack: nothing to link to. */
function lonelyTree(): ClientTree {
  const { closet } = fixtureRooms();
  return withRooms([{ ...closet, rooms: [], racks: [{ rack, items: [switchItem] }] }]);
}

describe('ConnectForm', () => {
  it('offers only devices within reach, and needs a device and ports before it links', () => {
    const mutation = fakeMutation<ConnectionInput>();
    const onSaved = vi.fn();
    render(
      <ConnectForm
        index={indexClient(tree)}
        connections={[]}
        from={switchItem}
        mutation={mutation}
        onSaved={onSaved}
      />,
    );
    const target = screen.getByLabelText('Link to');
    const labels = optionLabels(target);
    expect(labels[0]).toBe('Choose a device');
    expect(labels).toContain('Panel A · Server closet · Rack 1 · Ethernet cable');
    expect(labels).toContain('AP Lobby · Under the desk · Ethernet cable');
    expect(labels).toContain('Panel A · Server closet · Rack 1 · Fiber');
    expect(target).toHaveValue('');

    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the device to link to');
    expect(mutation.calls).toHaveLength(0);

    fireEvent.change(target, { target: { value: `cable:${IDS.panel}` } });
    expect(optionLabels(screen.getByLabelText('Port on Core switch'))).toHaveLength(1 + 24);
    expect(optionLabels(screen.getByLabelText('Termination'))).toEqual(['RJ45', 'Keystone']);
    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a port on Core switch');

    fireEvent.change(screen.getByLabelText('Port on Core switch'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Port on Panel A'), { target: { value: '3' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    expect(mutation.calls[0]).toEqual({
      a: { itemId: IDS.switchItem, port: 2, position: null },
      b: { itemId: IDS.panel, port: 3, position: null },
      medium: 'cable',
      fiberMode: null,
      termination: 'rj45',
      dropId: null,
      ...BLANK_LINK_DETAILS,
      notes: '',
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('records a direct link’s label, cable type, color, length, and status', () => {
    const mutation = fakeMutation<ConnectionInput>();
    render(
      <ConnectForm
        index={indexClient(tree)}
        connections={[]}
        from={switchItem}
        mutation={mutation}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Link to'), { target: { value: `cable:${IDS.panel}` } });
    fireEvent.change(screen.getByLabelText('Port on Core switch'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Port on Panel A'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'PP1-3' } });
    fireEvent.change(screen.getByLabelText('Cable type'), { target: { value: 'cat6a' } });
    fireEvent.change(screen.getByLabelText('Color'), { target: { value: 'green' } });
    fireEvent.change(screen.getByLabelText('Length'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'planned' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    expect(mutation.calls[0]).toMatchObject({
      label: 'PP1-3',
      cableType: 'cat6a',
      color: 'green',
      lengthValue: 3,
      linkStatus: 'planned',
    });
  });

  it('carries a link between rooms over the drop and fixes the port the drop lands on', () => {
    const mutation = fakeMutation<ConnectionInput>();
    render(
      <ConnectForm
        index={indexClient(treeWithLandingPort(5))}
        connections={[]}
        from={ap}
        mutation={mutation}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Link to'), {
      target: { value: `cable:${IDS.panel}` },
    });
    expect(optionLabels(screen.getByLabelText('Cable run'))).toEqual(['D-01 (Cat6)']);
    expect(screen.getByText('D-01 lands on port 5 of Panel A.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Port on Panel A')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Port on AP Lobby')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Termination'), { target: { value: 'keystone' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    expect(mutation.calls[0]).toEqual({
      a: { itemId: IDS.ap, port: null, position: null },
      b: { itemId: IDS.panel, port: 5, position: null },
      medium: 'cable',
      fiberMode: null,
      termination: 'keystone',
      dropId: IDS.drop,
      ...BLANK_LINK_DETAILS,
      notes: '',
    });
  });

  it('asks for the fiber mode and an LC or SC termination on a fiber link', () => {
    const mutation = fakeMutation<ConnectionInput>();
    render(
      <ConnectForm
        index={indexClient(tree)}
        connections={[]}
        from={switchItem}
        fromPort={4}
        mutation={mutation}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Link to'), {
      target: { value: `fiber:${IDS.panel}` },
    });
    expect(screen.getByLabelText('Port on Core switch')).toHaveValue('4');
    expect(optionLabels(screen.getByLabelText('Termination'))).toEqual(['LC', 'SC']);
    expect(screen.getByLabelText('Fiber mode')).toHaveValue('single_mode');
    fireEvent.change(screen.getByLabelText('Fiber mode'), { target: { value: 'multi_mode' } });
    fireEvent.change(screen.getByLabelText('Termination'), { target: { value: 'sc' } });
    fireEvent.change(screen.getByLabelText('Port on Panel A'), { target: { value: '1' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    expect(mutation.calls[0]).toMatchObject({
      a: { itemId: IDS.switchItem, port: 4, position: null },
      b: { itemId: IDS.panel, port: 1, position: null },
      medium: 'fiber',
      fiberMode: 'multi_mode',
      termination: 'sc',
      dropId: null,
    });
  });

  it('names the mesh parent for an access point, with no ports or cable', () => {
    const mutation = fakeMutation<ConnectionInput>();
    render(
      <ConnectForm
        index={indexClient(treeWithWifiRouter())}
        connections={[]}
        from={ap}
        mutation={mutation}
        onSaved={vi.fn()}
      />,
    );
    const target = screen.getByLabelText('Link to');
    expect(optionLabels(target)).toContain('Gateway · Server closet · Mesh (wireless)');
    fireEvent.change(target, { target: { value: `mesh:${ROUTER_ID}` } });
    expect(
      screen.getByText('Gateway becomes the mesh parent of this access point.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Termination')).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    expect(mutation.calls[0]).toEqual({
      a: { itemId: IDS.ap, port: null, position: null },
      b: { itemId: ROUTER_ID, port: null, position: null },
      medium: 'mesh',
      fiberMode: null,
      termination: null,
      dropId: null,
      ...BLANK_LINK_DETAILS,
      notes: '',
    });
  });

  it('offers the AV media between AV devices, with no port or termination', () => {
    const mutation = fakeMutation<ConnectionInput>();
    const { closet } = fixtureRooms();
    const board = {
      ...switchItem,
      id: SCREEN_ID,
      type: 'screen' as const,
      name: 'Board screen',
      roomId: IDS.room,
      rackId: null,
      details: {},
    };
    const amp = { ...board, id: AMPLIFIER_ID, type: 'amplifier' as const, name: 'Amp 1' };
    const avTree = withRooms([{ ...closet, items: [...closet.items, board, amp] }]);
    render(
      <ConnectForm
        index={indexClient(avTree)}
        connections={[]}
        from={amp}
        mutation={mutation}
        onSaved={vi.fn()}
      />,
    );
    const target = screen.getByLabelText('Link to');
    expect(optionLabels(target)).toContain('Board screen · Server closet · HDMI');
    expect(optionLabels(target)).toContain('Board screen · Server closet · Speaker wire');
    fireEvent.change(target, { target: { value: `hdmi:${SCREEN_ID}` } });
    expect(screen.getByText(/^HDMI takes no port, termination, or cable run/u)).toBeInTheDocument();
    expect(screen.queryByLabelText('Termination')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Fiber mode')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Port on Amp 1')).not.toBeInTheDocument();
    // The run records the cable it is made of: it travels over no data drop.
    fireEvent.change(screen.getByLabelText('Cable type'), { target: { value: 'hdmi' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Link' }));
    expect(mutation.calls[0]).toMatchObject({
      a: { itemId: AMPLIFIER_ID, port: null, position: null },
      b: { itemId: SCREEN_ID, port: null, position: null },
      medium: 'hdmi',
      fiberMode: null,
      termination: null,
      dropId: null,
      cableType: 'hdmi',
    });
  });

  it('says so when nothing is within reach', () => {
    render(
      <ConnectForm
        index={indexClient(lonelyTree())}
        connections={[]}
        from={switchItem}
        mutation={fakeMutation<ConnectionInput>()}
        onSaved={vi.fn()}
      />,
    );
    expect(optionLabels(screen.getByLabelText('Link to'))).toEqual(['Nothing within reach']);
  });
});
