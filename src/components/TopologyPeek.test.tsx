// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { CABLE_TYPE_LABELS, TERMINATION_TYPE_LABELS } from '../../shared/cable.ts';
import { indexClient } from '../../shared/connections.ts';
import { itemIcon } from '../../shared/icons.ts';
import {
  connection,
  drop,
  fixtureRooms,
  IDS,
  rack,
  room,
  subRoom,
  switchItem,
  tree,
} from '../test-utils/fixtures.ts';
import { type Peek, peekAt, PeekFacts, targetOf } from './TopologyPeek.tsx';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';

// What the topology map says about a node at a glance: a device's place,
// address, make, serial, and port use with its links; a run's cable and
// its two ends; the popover keeps to three facts and the panel shows them
// all with the way to the node's own page.

const index = indexClient(tree);
const DROP_2 = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';

/** The fixture tree with the desk's runs replaced. */
function treeWithDrops(drops: readonly CableDrop[]): ClientTree {
  const { property, closet, desk } = fixtureRooms();
  return {
    ...tree,
    properties: [{ ...property, rooms: [{ ...closet, rooms: [{ ...desk, drops }] }] }],
  };
}

describe('peekAt', () => {
  it('names the module in a port’s cage among its facts, after the connector', () => {
    const { property, closet } = fixtureRooms();
    const fitted = {
      ...switchItem,
      details: {
        ...switchItem.details,
        ports: [
          {
            number: 24,
            label: '',
            vlan: '',
            connectedTo: '',
            poe: false,
            connector: 'SFP+' as const,
            module: {
              standard: '10GBASE-SR',
              partNumber: 'SFP-10GSR-85',
              serial: 'G7731',
              wavelength: '850 nm',
              vendor: '',
            },
          },
        ],
      },
    };
    const withModule = indexClient({
      ...tree,
      properties: [
        {
          ...property,
          rooms: [
            {
              ...closet,
              racks: closet.racks.map((entry) => ({
                ...entry,
                items: entry.items.map((item) => (item.id === IDS.switchItem ? fitted : item)),
              })),
            },
          ],
        },
      ],
    });
    const facts = peekAt(withModule, [], { kind: 'port', itemId: IDS.switchItem, port: 24 })?.facts;
    const labels = (facts ?? []).map((fact) => fact.label);
    expect(labels.indexOf('Module')).toBe(labels.indexOf('Connector') + 1);
    expect(facts?.find((fact) => fact.label === 'Module')?.value).toBe(
      '10GBASE-SR · 850 nm · SFP-10GSR-85 · S/N G7731',
    );
    // A port with nothing in its cage has nothing to say there.
    expect(
      peekAt(withModule, [], { kind: 'port', itemId: IDS.switchItem, port: 2 })?.facts.find(
        (fact) => fact.label === 'Module',
      )?.value,
    ).toBe('');
  });

  it('describes a racked device: where it sits, its ports in use, and each link', () => {
    const peek = peekAt(index, [connection], { kind: 'item', id: IDS.switchItem });
    expect(peek).toMatchObject({
      title: 'Core switch',
      kind: 'Switch',
      open: { href: `/items/${IDS.switchItem}`, label: 'Open device' },
    });
    expect(peek?.facts).toEqual([
      { label: 'Where', value: `${rack.name} · ${room.name}` },
      { label: 'IP address', value: '10.0.0.2' },
      { label: 'Make and model', value: 'Ubiquiti' },
      { label: 'Serial', value: '' },
      { label: 'Ports', value: '1 of 24 in use' },
    ]);
    expect(peek?.links).toEqual(['Port 1 → Panel A port 12 (ethernet cable)']);
  });

  it('names the room alone for an unracked device without ports, and a link by its run', () => {
    const wireless = {
      ...connection,
      a: { itemId: IDS.ap, port: null },
      b: { itemId: IDS.switchItem, port: null },
      medium: 'fiber' as const,
      dropId: drop.id,
    };
    const peek = peekAt(index, [wireless], { kind: 'item', id: IDS.ap });
    expect(peek?.kind).toBe('Access point');
    expect(peek?.facts).toEqual(
      expect.arrayContaining([
        { label: 'Where', value: subRoom.name },
        { label: 'Ports', value: '' },
      ]),
    );
    expect(peek?.links).toEqual(['Core switch via D-01 (fiber)']);
  });

  it('describes a run by its cable, where it comes from in words, and where it goes', () => {
    const peek = peekAt(index, [], { kind: 'drop', id: IDS.drop });
    expect(peek).toMatchObject({
      title: 'D-01',
      kind: 'Cable run',
      open: { href: `/drops/${IDS.drop}`, label: 'Open run' },
      links: [],
    });
    expect(peek?.facts).toEqual([
      { label: 'Room', value: subRoom.name },
      { label: 'Status', value: 'Active' },
      { label: 'Cable', value: `${CABLE_TYPE_LABELS.cat6} · 75 ft` },
      { label: 'Termination', value: TERMINATION_TYPE_LABELS.rj45_keystone },
      { label: 'Comes from', value: 'Port 1' },
      { label: 'Goes to', value: '' },
      { label: 'Color', value: '' },
    ]);
  });

  it('names a run’s ends by device and port, rack, or room, and its color when chosen', () => {
    const ended = indexClient(
      treeWithDrops([
        {
          ...drop,
          fromLocationText: '',
          fromNode: { type: 'item', id: IDS.panel, port: 5 },
          toNode: { type: 'rack', id: IDS.rack, port: null },
          lengthValue: null,
          color: 'blue',
        },
        {
          ...drop,
          id: DROP_2,
          fromLocationText: '',
          fromNode: null,
          toNode: { type: 'room', id: IDS.room, port: null },
        },
      ]),
    );
    const patched = peekAt(ended, [], { kind: 'drop', id: IDS.drop });
    expect(patched?.facts).toEqual(
      expect.arrayContaining([
        { label: 'Cable', value: CABLE_TYPE_LABELS.cat6 },
        { label: 'Comes from', value: 'Panel A port 5' },
        { label: 'Goes to', value: rack.name },
        { label: 'Color', value: 'Blue' },
      ]),
    );
    const loose = peekAt(ended, [], { kind: 'drop', id: DROP_2 });
    expect(loose?.facts).toEqual(
      expect.arrayContaining([
        { label: 'Comes from', value: '' },
        { label: 'Goes to', value: room.name },
      ]),
    );
  });

  it('gives nothing for a node the tree no longer holds', () => {
    expect(peekAt(index, [], { kind: 'item', id: DROP_2 })).toBeNull();
    expect(peekAt(index, [], { kind: 'drop', id: IDS.switchItem })).toBeNull();
  });
});

describe('targetOf', () => {
  it('reads the node an anchor stands for from its data, in HTML or SVG', () => {
    expect(targetOf(null)).toBeNull();
    const device = document.createElement('a');
    device.dataset['nodeId'] = IDS.switchItem;
    expect(targetOf(device)).toEqual({ kind: 'item', id: IDS.switchItem });
    const host = document.createElement('div');
    host.innerHTML = `<svg><a data-drop-id="${IDS.drop}"></a></svg>`;
    const run = host.querySelector('a');
    expect(run).toBeInstanceOf(SVGElement);
    expect(targetOf(run)).toEqual({ kind: 'drop', id: IDS.drop });
    expect(targetOf(document.createElement('a'))).toBeNull();
    expect(targetOf(document.createElementNS('urn:not-a-document', 'x'))).toBeNull();
  });
});

describe('PeekFacts', () => {
  const peek: Peek = {
    title: 'Core switch',
    kind: 'Switch',
    icon: itemIcon('switch'),
    facts: [
      { label: 'Where', value: 'Rack 1' },
      { label: 'IP address', value: '' },
      { label: 'Make and model', value: 'Ubiquiti' },
      { label: 'Serial', value: 'S-1' },
      { label: 'Ports', value: '1 of 24 in use' },
    ],
    links: ['Port 1 → Panel A port 12 (ethernet cable)', 'Port 2 → AP Lobby (ethernet cable)'],
    history: [],
    open: { href: `/items/${IDS.switchItem}`, label: 'Open device' },
  };

  function show(shown: Peek, full: boolean) {
    const memory = memoryLocation({ path: '/' });
    render(
      <Router hook={memory.hook}>
        <PeekFacts peek={shown} full={full} />
      </Router>,
    );
  }

  it('keeps to three facts and counts the links at a glance', () => {
    show(peek, false);
    const terms = screen.getAllByRole('term').map((term) => term.textContent);
    expect(terms).toEqual(['Where', 'Make and model', 'Serial']);
    expect(screen.getByText('2 links')).toBeInTheDocument();
    expect(screen.queryByText('Links')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows every recorded fact, the links, and the way to the page in full', () => {
    show(peek, true);
    const terms = screen.getAllByRole('term').map((term) => term.textContent);
    expect(terms).toEqual(['Where', 'Make and model', 'Serial', 'Ports']);
    const links = screen.getByText('Links').nextElementSibling;
    expect(links).not.toBeNull();
    expect(within(links as HTMLElement).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Open device' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
  });

  it('says "1 link" for one', () => {
    show({ ...peek, links: [peek.links[0] ?? ''] }, false);
    expect(screen.getByText('1 link')).toBeInTheDocument();
  });

  it('draws no list for a node without facts or links', () => {
    show({ ...peek, kind: 'Cable run', facts: [], links: [] }, false);
    expect(screen.getByText('Cable run').parentElement?.querySelector('dl')).toBeNull();
    expect(screen.queryByText(/links?$/u)).toBeNull();
  });
});
