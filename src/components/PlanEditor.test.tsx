// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ClientIndex, indexClient } from '../../shared/connections.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { CABLE_TYPE_HEX } from '../../shared/wiring-colors.ts';
import { createQueryClient } from '../App.tsx';
import { PLAN_SAVE_DELAY_MS } from '../constants.ts';
import {
  CHECKLIST_IDS,
  commissioning,
  commissioningSteps,
  commissioningSummary,
} from '../test-utils/checklists.ts';
import { fakeApi, type FakeApiCall, type FakeHandler } from '../test-utils/fake-api.ts';
import { drop, IDS, propertyPath, signedInSession, tree } from '../test-utils/fixtures.ts';
import { planAttachment } from '../test-utils/plans.ts';
import { stubFrameWidth, stubWideViewport } from '../test-utils/viewport.ts';
import { PlanCanvas } from './PlanCanvas.tsx';
import { PlanEditor } from './PlanEditor.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { PlanShape } from '../../shared/schemas/plan-floor.ts';
import type { PinTarget, RoomChoice } from '../../shared/tree.ts';

// The drawing surface a property's floors are built on: the palette draws a
// room and drops an outlet, and the shapes already on a floor render whichever
// theme the viewer is in, because their color comes from the tokens.

const PID = 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaa1111';
const FID = 'bbbb2222-bbbb-4bbb-8bbb-bbbbbbbb2222';
const AT = '2026-09-07T00:00:00.000Z';
/** The canvas is laid out 400 px wide and 200 px tall at (0, 0) so a tap maps to a known unit. */
const RECT = { left: 0, top: 0, width: 400, height: 200 };

const floor = {
  id: FID,
  propertyId: PID,
  name: 'Ground',
  kind: 'floor' as const,
  level: 0,
  sortOrder: 0,
  underlayAttachmentId: null,
  width: 1600,
  height: 1200,
  scale: null,
  alignment: null,
  createdAt: AT,
  updatedAt: AT,
};

const targets: PinTarget[] = [
  { type: 'item', id: 'item-1', name: 'Core switch', icon: 'switch' },
  { type: 'drop', id: 'drop-1', name: 'Lobby run', icon: 'cable' },
];
/** Two rooms with real ids, whose outlines the overlap test draws over each other. */
const FRONT_CLOSET_ID = 'aaaa5555-aaaa-4aaa-8aaa-aaaaaaaa5555';
const NOOK_ID = 'bbbb6666-bbbb-4bbb-8bbb-bbbbbbbb6666';
/** The punch pin's own id; every id on the wire is a UUID, schema and all. */
const PUNCH_ID = 'dddd7777-dddd-4ddd-8ddd-dddddddd7777';
const rooms: RoomChoice[] = [
  { id: 'room-1', name: 'Closet' },
  { id: FRONT_CLOSET_ID, name: 'Front closet' },
  { id: NOOK_ID, name: 'Nook' },
];

function shape(overrides: Partial<PlanShape> = {}): PlanShape {
  return {
    id: 'cccc3333-cccc-4ccc-8ccc-cccccccc3333',
    floorId: FID,
    kind: 'room',
    points: [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 300 },
    ],
    nodeType: null,
    nodeId: null,
    markerKind: null,
    checklistItemId: null,
    checklistItemText: '',
    fov: null,
    label: '',
    z: 0,
    nodeName: '',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

const FLOORS = `GET /api/properties/${PID}/floors`;
const ATTACHMENTS = `GET /api/properties/${PID}/attachments`;
const SHAPES = `GET /api/floors/${FID}/shapes`;
const POST_SHAPE = `POST /api/floors/${FID}/shapes`;

interface LineProps {
  readonly connections?: readonly Connection[];
  readonly drops?: readonly CableDrop[];
  /** The client index, so the drawing's markers and run lines peek. */
  readonly index?: ClientIndex;
}

function renderEditor(routes: Record<string, FakeHandler>, lineProps: LineProps = {}) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    [FLOORS]: { status: HTTP_STATUS.OK, body: { floors: [floor] } },
    [ATTACHMENTS]: { status: HTTP_STATUS.OK, body: { attachments: [] } },
    [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [] } },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <PlanEditor propertyId={PID} targets={targets} rooms={rooms} {...lineProps} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

/** Give every element the same known box, the way a browser would; jsdom lays nothing out. */
function layOut(): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    ...RECT,
    right: RECT.width,
    bottom: RECT.height,
    x: RECT.left,
    y: RECT.top,
    toJSON: () => ({}),
  });
}

function tap(clientX: number, clientY: number): void {
  fireEvent.pointerDown(screen.getByTestId('plan-surface'), { button: 0, clientX, clientY });
}

/** Press on the surface, move past the slop, and release: the drag-to-create gesture. */
function dragOnSurface(from: readonly [number, number], to: readonly [number, number]): void {
  fireEvent.pointerDown(screen.getByTestId('plan-surface'), {
    button: 0,
    clientX: from[0],
    clientY: from[1],
  });
  fireEvent.pointerMove(window, { clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(window, { clientX: to[0], clientY: to[1] });
}

function posts(calls: readonly FakeApiCall[]): FakeApiCall[] {
  return calls.filter(
    (call) => call.method === 'POST' && call.path === `/api/floors/${FID}/shapes`,
  );
}

/** Was a request of this method and path made? */
function did(calls: readonly FakeApiCall[], method: string, path: string): boolean {
  return calls.some((call) => call.method === method && call.path === path);
}

/** The body of the request of this method and path, for asserting what was sent. */
function bodyOf(calls: readonly FakeApiCall[], method: string, path: string): unknown {
  return calls.find((call) => call.method === method && call.path === path)?.body;
}

/** Render with a POST-shape handler that echoes back a shape of the given kind. */
function renderForShape(overrides: Partial<PlanShape> = {}): ReturnType<typeof renderEditor> {
  return renderEditor({
    [POST_SHAPE]: { status: HTTP_STATUS.CREATED, body: { shape: shape(overrides) } },
  });
}

/** Render with a POST-shape handler that echoes back a two-point wall. */
function renderForWall(): ReturnType<typeof renderEditor> {
  return renderForShape({
    kind: 'wall',
    points: [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
    ],
  });
}

/** Render with the floor's scale PATCH stubbed to a known ft-per-unit factor. */
function renderForScale(): ReturnType<typeof renderEditor> {
  return renderEditor({
    [`PATCH /api/floors/${FID}`]: {
      status: HTTP_STATUS.OK,
      body: { floor: { ...floor, scale: { unit: 'ft', factor: 10 / 1280 } } },
    },
  });
}

/** Type the real distance into the scale prompt and save it. */
async function typeScaleDistance(): Promise<void> {
  const prompt = await screen.findByRole('group', { name: 'Set the scale' });
  fireEvent.change(within(prompt).getByLabelText('That distance is'), { target: { value: '10' } });
  fireEvent.click(within(prompt).getByRole('button', { name: 'Save scale' }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // The wide viewport and the remembered panels choice are one test's own.
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('PlanEditor', () => {
  it('draws the plan as the board canvas, with the tools beside it', async () => {
    layOut();
    renderEditor({});
    // The drawing is a landmark of its own, named apart from the "Floor plan"
    // section it sits in on a property's page: two landmarks may not share a name.
    const canvas = await screen.findByRole('region', { name: 'Floor plan drawing' });
    expect(within(canvas).getByRole('group', { name: 'Floor plan: Ground' })).toBeInTheDocument();
    // The tools are the palette, not something stacked over the drawing.
    const palette = screen.getByRole('complementary', { name: 'Drawing tools' });
    expect(within(palette).getByRole('button', { name: 'Room' })).toBeInTheDocument();
    expect(within(canvas).queryByRole('button', { name: 'Room' })).not.toBeInTheDocument();
    // The keys and the underlay picker are the panel beneath.
    const panel = screen.getByRole('region', { name: 'Plan settings' });
    expect(within(panel).getByLabelText('Underlay image')).toBeInTheDocument();
  });

  it('hides the panels from the floor switcher’s row, and keeps the choice across floors', async () => {
    stubWideViewport();
    const SECOND = 'eeee8888-eeee-4eee-8eee-eeeeeeee8888';
    renderEditor({
      [FLOORS]: {
        status: HTTP_STATUS.OK,
        body: { floors: [floor, { ...floor, id: SECOND, name: 'First', sortOrder: 1 }] },
      },
      [`GET /api/floors/${SECOND}/shapes`]: { status: HTTP_STATUS.OK, body: { shapes: [] } },
    });
    await screen.findByRole('tab', { name: 'Ground' });
    const tabs = screen.getByRole('tablist', { name: 'Floors' });
    // One toggle (getByRole insists), on the row the floors are chosen on,
    // not on a row of its own inside the board.
    const toggle = screen.getByRole('button', { name: 'Hide panels' });
    expect(toggle.parentElement).toContainElement(tabs);
    expect(screen.getByRole('group', { name: 'Floor plan editor' })).not.toContainElement(toggle);
    fireEvent.click(toggle);
    expect(screen.queryByRole('complementary', { name: 'Drawing tools' })).not.toBeInTheDocument();
    // The next floor's board, a board of its own, starts with the panels hidden too.
    fireEvent.click(within(tabs).getByRole('tab', { name: 'First' }));
    expect(await screen.findByRole('group', { name: 'Floor plan: First' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Drawing tools' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show panels' }));
    expect(screen.getByRole('complementary', { name: 'Drawing tools' })).toBeInTheDocument();
  });

  it('draws a room from taps and saves it when finished', async () => {
    layOut();
    const api = renderForShape();
    fireEvent.click(await screen.findByRole('button', { name: 'Room' }));
    tap(40, 40);
    tap(360, 40);
    tap(360, 160);
    fireEvent.click(screen.getByRole('button', { name: /Finish room/u }));
    await waitFor(() => {
      const [call] = posts(api.calls);
      expect(call?.body).toMatchObject({ kind: 'room' });
      expect((call?.body as { points: unknown[] }).points).toHaveLength(3);
    });
  });

  it('draws a room by dragging a rectangle out in one gesture', async () => {
    layOut();
    const api = renderForShape();
    fireEvent.click(await screen.findByRole('button', { name: 'Room' }));
    dragOnSurface([40, 40], [360, 160]);
    await waitFor(() => {
      const [call] = posts(api.calls);
      expect(call?.body).toMatchObject({ kind: 'room' });
      // A rubber-banded room is a rectangle: four corners from one drag.
      expect((call?.body as { points: unknown[] }).points).toHaveLength(4);
    });
  });

  it('draws a wall by dragging a line out in one gesture', async () => {
    layOut();
    const api = renderForWall();
    fireEvent.click(await screen.findByRole('button', { name: 'Wall' }));
    dragOnSurface([40, 40], [360, 40]);
    await waitFor(() => {
      const [call] = posts(api.calls);
      expect(call?.body).toMatchObject({ kind: 'wall' });
      expect((call?.body as { points: unknown[] }).points).toHaveLength(2);
    });
  });

  it('sets the scale by dragging across a known distance', async () => {
    layOut();
    const api = renderForScale();
    fireEvent.click(await screen.findByRole('button', { name: 'Set scale' }));
    dragOnSurface([40, 100], [360, 100]);
    await typeScaleDistance();
    await waitFor(() => {
      expect(bodyOf(api.calls, 'PATCH', `/api/floors/${FID}`)).toMatchObject({
        scale: { unit: 'ft', factor: 10 / 1280 },
      });
    });
  });

  it('places an outlet marker where the plan is tapped', async () => {
    layOut();
    const api = renderForShape({
      kind: 'marker',
      markerKind: 'outlet',
      points: [{ x: 400, y: 600 }],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Outlet' }));
    tap(100, 100);
    await waitFor(() => {
      const [call] = posts(api.calls);
      expect(call?.body).toMatchObject({ kind: 'marker', markerKind: 'outlet' });
    });
  });

  it('draws the shapes already on a floor in both themes', async () => {
    for (const theme of ['light', 'dark'] as const) {
      document.documentElement.dataset['theme'] = theme;
      renderEditor({
        [SHAPES]: {
          status: HTTP_STATUS.OK,
          body: {
            shapes: [
              shape({ kind: 'room', label: 'Closet' }),
              shape({
                id: 'dddd4444-dddd-4ddd-8ddd-dddddddd4444',
                kind: 'marker',
                markerKind: 'camera',
                points: [{ x: 200, y: 200 }],
                z: 1,
              }),
            ],
          },
        },
      });
      const room = await screen.findByLabelText('Floor plan: Ground');
      await waitFor(() => {
        expect(room.querySelector('[data-kind="room"]')).not.toBeNull();
      });
      expect(room.querySelector('[data-kind="marker"]')).not.toBeNull();
      cleanup();
    }
    delete document.documentElement.dataset['theme'];
  });

  it('draws a wall from taps and saves it when finished', async () => {
    layOut();
    const api = renderForWall();
    fireEvent.click(await screen.findByRole('button', { name: 'Wall' }));
    tap(40, 40);
    tap(360, 40);
    fireEvent.click(screen.getByRole('button', { name: /Finish wall/u }));
    await waitFor(() => {
      expect(posts(api.calls)[0]?.body).toMatchObject({ kind: 'wall' });
    });
  });

  it('drops a text note where the plan is tapped', async () => {
    layOut();
    const api = renderForShape({ kind: 'note', label: 'Note', points: [{ x: 400, y: 600 }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Note' }));
    tap(100, 100);
    await waitFor(() => {
      expect(posts(api.calls)[0]?.body).toMatchObject({ kind: 'note', label: 'Note' });
    });
  });

  it('sets the floor scale by measuring a known distance', async () => {
    layOut();
    const api = renderForScale();
    fireEvent.click(await screen.findByRole('button', { name: 'Set scale' }));
    tap(40, 100);
    tap(360, 100);
    await typeScaleDistance();
    await waitFor(() => {
      expect(bodyOf(api.calls, 'PATCH', `/api/floors/${FID}`)).toMatchObject({
        scale: { unit: 'ft', factor: 10 / 1280 },
      });
    });
  });

  it('places a device marker linked to the chosen device', async () => {
    layOut();
    const api = renderForShape({ kind: 'marker', markerKind: 'device' });
    fireEvent.click(await screen.findByRole('button', { name: 'Device' }));
    const devices = screen.getByLabelText('Device to place');
    expect(within(devices).queryByRole('option', { name: 'Lobby run' })).not.toBeInTheDocument();
    fireEvent.change(devices, { target: { value: 'item:item-1' } });
    tap(100, 100);
    await waitFor(() => {
      expect(posts(api.calls)[0]?.body).toMatchObject({
        kind: 'marker',
        markerKind: 'device',
        nodeType: 'item',
        nodeId: 'item-1',
      });
    });
  });

  it('creates a device of the chosen type where the plan is tapped', async () => {
    layOut();
    const api = renderForShape({ kind: 'marker', markerKind: 'device' });
    fireEvent.click(await screen.findByRole('button', { name: 'Device' }));
    fireEvent.change(screen.getByLabelText('Or add a new device'), { target: { value: 'camera' } });
    tap(100, 100);
    await waitFor(() => {
      expect(posts(api.calls)[0]?.body).toMatchObject({
        kind: 'marker',
        markerKind: 'device',
        createType: 'camera',
      });
    });
  });

  it('asks which room when a marker lands where two outlines overlap, and sends the answer', async () => {
    layOut();
    // A tap at (100, 100) on the 400×200 canvas is plan point (400, 600): inside both outlines.
    const closet = shape({
      id: 'dddd4444-dddd-4ddd-8ddd-dddddddd4444',
      points: [
        { x: 0, y: 0 },
        { x: 800, y: 0 },
        { x: 800, y: 1200 },
        { x: 0, y: 1200 },
      ],
      nodeType: 'room',
      nodeId: FRONT_CLOSET_ID,
      nodeName: 'Front closet',
    });
    const nook = shape({
      id: 'eeee5555-eeee-4eee-8eee-eeeeeeee5555',
      points: [
        { x: 200, y: 0 },
        { x: 1000, y: 0 },
        { x: 1000, y: 1200 },
        { x: 200, y: 1200 },
      ],
      nodeType: 'room',
      nodeId: NOOK_ID,
      nodeName: 'Nook',
      z: 1,
    });
    const api = renderEditor({
      [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [closet, nook] } },
      [POST_SHAPE]: {
        status: HTTP_STATUS.CREATED,
        body: { shape: shape({ kind: 'marker', markerKind: 'device' }) },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Device' }));
    fireEvent.change(screen.getByLabelText('Or add a new device'), { target: { value: 'camera' } });
    // The outlines must be drawn before the tap, or there is nothing to overlap.
    const surface = await screen.findByLabelText('Floor plan: Ground');
    await waitFor(() => {
      expect(surface.querySelectorAll('[data-kind="room"]')).toHaveLength(2);
    });
    tap(100, 100);
    const prompt = await screen.findByRole('dialog', { name: 'Which room?' });
    // Nothing is sent until the question is answered; the topmost room is offered first.
    expect(posts(api.calls)).toHaveLength(0);
    const choices = within(prompt).getAllByRole('button', { name: /closet|Nook/u });
    expect(choices.map((button) => button.textContent)).toEqual(['Nook', 'Front closet']);
    fireEvent.click(within(prompt).getByRole('button', { name: 'Front closet' }));
    await waitFor(() => {
      expect(posts(api.calls)[0]?.body).toMatchObject({
        kind: 'marker',
        createType: 'camera',
        roomId: FRONT_CLOSET_ID,
      });
    });
    expect(screen.queryByRole('dialog', { name: 'Which room?' })).toBeNull();
  });

  it('draws a dashed run between two pinned devices and lists its cable type', async () => {
    const itemA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const itemB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const markers = [
      shape({
        id: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
        kind: 'marker',
        markerKind: 'device',
        nodeType: 'item',
        nodeId: itemA,
        points: [{ x: 100, y: 100 }],
        z: 0,
      }),
      shape({
        id: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2',
        kind: 'marker',
        markerKind: 'device',
        nodeType: 'item',
        nodeId: itemB,
        points: [{ x: 300, y: 100 }],
        z: 1,
      }),
    ];
    const runDrop: CableDrop = {
      identifier: '',
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      roomId: 'room-1',
      cableId: 'CBL-0001',
      label: 'D-01',
      lengthValue: null,
      lengthUnit: 'ft',
      cableType: 'cat6',
      terminationType: 'rj45_keystone',
      fromLocationText: '',
      fromNode: { type: 'item', id: itemA, port: null },
      toNode: { type: 'item', id: itemB, port: null },
      color: null,
      status: 'active',
      testedOn: null,
      testResult: '',
      measuredLength: null,
      sortOrder: 0,
      createdAt: AT,
      updatedAt: AT,
    };
    renderEditor(
      { [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: markers } } },
      { drops: [runDrop] },
    );
    const canvas = await screen.findByLabelText('Floor plan: Ground');
    await waitFor(() => {
      expect(canvas.querySelector('[data-line-kind="run"]')).not.toBeNull();
    });
    // The run's cable color goes to the stylesheet rather than inline as its
    // stroke, so the stylesheet can lift it on a dark ground.
    const run = canvas.querySelector<SVGElement>('[data-line-kind="run"]');
    expect(run?.style.getPropertyValue('--line-color')).toBe(CABLE_TYPE_HEX.cat6);
    expect(run?.style.getPropertyValue('stroke')).toBe('');
    // The key is a real list of its cable types.
    const key = screen.getByRole('list', { name: 'Cable key' });
    expect(within(key).getByText('Cat6')).toBeInTheDocument();
    // Its swatch is inked the way the line is, handing the stylesheet the same
    // color rather than painting it, so the dark theme lifts both alike and the
    // key shows the color the plan draws.
    const swatch = within(key)
      .getByText('Cat6')
      .closest('li')
      ?.querySelector<HTMLElement>('[aria-hidden="true"]');
    expect(swatch?.style.getPropertyValue('--line-color')).toBe(CABLE_TYPE_HEX.cat6);
    expect(swatch?.style.getPropertyValue('background')).toBe('');
  });

  it('shows the one shared card on a device marker and on a run line', async () => {
    layOut();
    const markers = [
      shape({
        id: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
        kind: 'marker',
        markerKind: 'device',
        nodeType: 'item',
        nodeId: IDS.switchItem,
        nodeName: 'Core switch',
        points: [{ x: 100, y: 100 }],
        z: 0,
      }),
      shape({
        id: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2',
        kind: 'marker',
        markerKind: 'device',
        nodeType: 'item',
        nodeId: IDS.panel,
        nodeName: 'Panel A',
        points: [{ x: 300, y: 100 }],
        z: 1,
      }),
    ];
    const run: CableDrop = {
      ...drop,
      fromNode: { type: 'item', id: IDS.switchItem, port: null },
      toNode: { type: 'item', id: IDS.panel, port: null },
    };
    renderEditor(
      { [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: markers } } },
      { drops: [run], index: indexClient(tree) },
    );
    const canvas = await screen.findByLabelText('Floor plan: Ground');
    const marker = await waitFor(() => {
      const found = canvas.querySelector(`[data-node-id="${CSS.escape(IDS.switchItem)}"]`);
      if (found === null) {
        throw new Error('the device marker is not drawn yet');
      }
      return found;
    });
    // The same card the map and the rack draw: the kind line, then the facts.
    fireEvent.mouseOver(marker);
    const card = screen.getByRole('tooltip');
    expect(card).toHaveTextContent('Core switch');
    expect(card).toHaveTextContent('Switch');
    expect(card).toHaveTextContent('Rack 1');
    expect(card).toHaveTextContent('10.0.0.2');
    fireEvent.mouseOut(marker);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // A marker that stands for a node is reachable and selects from the keyboard.
    expect(marker).toHaveAttribute('tabindex', '0');
    expect(marker).toHaveAccessibleName('Core switch');
    fireEvent.focusIn(marker);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Core switch');
    fireEvent.focusOut(marker);
    fireEvent.keyDown(marker, { key: 'Enter' });
    expect(await screen.findByRole('complementary', { name: 'Selected shape' })).toHaveTextContent(
      'Core switch',
    );

    // The dashed run between them is the run's own card.
    const line = canvas.querySelector(`line[data-drop-id="${CSS.escape(IDS.drop)}"]`);
    expect(line).not.toBeNull();
    fireEvent.mouseOver(line!);
    const runCard = screen.getByRole('tooltip');
    expect(runCard).toHaveTextContent('D-01');
    expect(runCard).toHaveTextContent('Cable run');
  });

  it('leaves a room outline and a patch line without a card, and draws none without an index', async () => {
    layOut();
    const outline = shape({
      kind: 'room',
      nodeType: 'room',
      nodeId: FRONT_CLOSET_ID,
      nodeName: 'Front closet',
    });
    renderEditor(
      { [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [outline] } } },
      { index: indexClient(tree) },
    );
    const canvas = await screen.findByLabelText('Floor plan: Ground');
    const drawn = await waitFor(() => {
      const found = canvas.querySelector('[data-kind="room"]');
      if (found === null) {
        throw new Error('the room is not drawn yet');
      }
      return found;
    });
    // A room is not a node the card describes.
    fireEvent.mouseOver(drawn);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('selects a drawn shape and removes it', async () => {
    const shapeId = shape().id;
    const api = renderEditor({
      [SHAPES]: {
        status: HTTP_STATUS.OK,
        body: { shapes: [shape({ kind: 'room', label: 'Server room' })] },
      },
      [`DELETE /api/shapes/${shapeId}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    const canvas = await screen.findByLabelText('Floor plan: Ground');
    const drawn = await waitFor(() => {
      const found = canvas.querySelector('[data-kind="room"]');
      if (found === null) {
        throw new Error('the room is not drawn yet');
      }
      return found;
    });
    fireEvent.pointerDown(drawn, { button: 0 });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove room' }));
    await waitFor(() => {
      expect(did(api.calls, 'DELETE', `/api/shapes/${shapeId}`)).toBe(true);
    });
  });

  it('undoes the last shape drawn', async () => {
    const shapeId = shape().id;
    const api = renderEditor({
      [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [shape({ kind: 'wall' })] } },
      [`DELETE /api/shapes/${shapeId}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    const undo = await screen.findByRole('button', { name: 'Undo the last shape' });
    await waitFor(() => {
      expect(undo).toBeEnabled();
    });
    fireEvent.click(undo);
    await waitFor(() => {
      expect(did(api.calls, 'DELETE', `/api/shapes/${shapeId}`)).toBe(true);
    });
  });

  it('adds, reorders, and removes floors', async () => {
    const secondId = 'dddd4444-dddd-4ddd-8ddd-dddddddd4444';
    const second = { ...floor, id: secondId, name: 'First', sortOrder: 1 };
    const api = renderEditor({
      [FLOORS]: { status: HTTP_STATUS.OK, body: { floors: [floor, second] } },
      [`GET /api/floors/${secondId}/shapes`]: { status: HTTP_STATUS.OK, body: { shapes: [] } },
      [`POST /api/properties/${PID}/floors`]: {
        status: HTTP_STATUS.CREATED,
        body: { floor: { ...floor, id: 'eeee5555-eeee-4eee-8eee-eeeeeeee5555', name: 'Floor 3' } },
      },
      [`PUT /api/properties/${PID}/floors/order`]: {
        status: HTTP_STATUS.OK,
        body: { floors: [second, floor] },
      },
      [`DELETE /api/floors/${FID}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    // What is done to the selected floor follows the tabs, before the buttons
    // that add: in the order the keyboard takes them, which is the order a
    // phone's two rows show.
    await screen.findByRole('button', { name: 'Move floor later' });
    const strip = screen.getByRole('tablist', { name: 'Floors' }).parentElement?.parentElement;
    const order = [...(strip?.querySelectorAll('button') ?? [])]
      .filter((button) => button.getAttribute('role') !== 'tab')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(order).toEqual([
      'Move floor earlier',
      'Move floor later',
      'Remove floor',
      'Add floor',
      'Add site',
    ]);
    fireEvent.click(await screen.findByRole('button', { name: 'Add floor' }));
    await waitFor(() => {
      expect(did(api.calls, 'POST', `/api/properties/${PID}/floors`)).toBe(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Move floor later' }));
    await waitFor(() => {
      expect(bodyOf(api.calls, 'PUT', `/api/properties/${PID}/floors/order`)).toEqual({
        ids: [secondId, FID],
      });
    });
    // Its whole drawing goes with it, so the removal is asked about first.
    fireEvent.click(screen.getByRole('button', { name: 'Remove floor' }));
    const ask = await screen.findByRole('dialog', { name: `Remove ${floor.name}?` });
    expect(did(api.calls, 'DELETE', `/api/floors/${FID}`)).toBe(false);
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove floor' }));
    await waitFor(() => {
      expect(did(api.calls, 'DELETE', `/api/floors/${FID}`)).toBe(true);
    });
  });

  it('marks the site plan among the floors, offers it once, and names what Remove takes', async () => {
    const siteId = 'dddd4444-dddd-4ddd-8ddd-dddddddd4444';
    const site = { ...floor, id: siteId, name: 'Campus', kind: 'site' as const, sortOrder: 1 };
    const api = renderEditor({
      [FLOORS]: { status: HTTP_STATUS.OK, body: { floors: [floor, site] } },
      [`GET /api/floors/${siteId}/shapes`]: { status: HTTP_STATUS.OK, body: { shapes: [] } },
      [`DELETE /api/floors/${siteId}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    const tab = await screen.findByRole('tab', { name: /^Campus/u });
    expect(tab).toHaveTextContent('Site');
    // A property has one outside, so a second site is not offered.
    expect(screen.queryByRole('button', { name: 'Add site' })).toBeNull();
    fireEvent.click(tab);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove site' }));
    const ask = await screen.findByRole('dialog', { name: 'Remove Campus?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove site' }));
    await waitFor(() => {
      expect(did(api.calls, 'DELETE', `/api/floors/${siteId}`)).toBe(true);
    });
  });

  it('sets an underlay from the property’s plan images', async () => {
    const imageId = 'ffff6666-ffff-4fff-8fff-ffffffff6666';
    const image = planAttachment({ id: imageId, nodeType: 'property', nodeId: PID, title: 'Site' });
    const api = renderEditor({
      [ATTACHMENTS]: { status: HTTP_STATUS.OK, body: { attachments: [image] } },
      [`PATCH /api/floors/${FID}`]: {
        status: HTTP_STATUS.OK,
        body: { floor: { ...floor, underlayAttachmentId: imageId } },
      },
    });
    const select = await screen.findByLabelText('Underlay image');
    // Wait for the plan image to arrive as an option before choosing it.
    await waitFor(() => {
      expect(within(select).getAllByRole('option')).toHaveLength(2);
    });
    fireEvent.change(select, { target: { value: imageId } });
    await waitFor(() => {
      expect(bodyOf(api.calls, 'PATCH', `/api/floors/${FID}`)).toMatchObject({
        underlayAttachmentId: imageId,
      });
    });
  });

  it('shows an empty state without floors and an error state when they fail', async () => {
    renderEditor({ [FLOORS]: { status: HTTP_STATUS.OK, body: { floors: [] } } });
    expect(await screen.findByText(/No floors yet/u)).toBeInTheDocument();
    cleanup();
    renderEditor({ [FLOORS]: { status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} } });
    expect(await screen.findByText(/floors could not be loaded/u)).toBeInTheDocument();
  });

  // The room outlines can be colored by how full each room is.
  describe('capacity coloring', () => {
    // A real UUID: every id on the wire is one, schema and all.
    const ROOM_ID = FRONT_CLOSET_ID;

    function renderColoured(devices: number, portsUsed: number, portsTotal: number | null) {
      const outline = shape({
        id: 'eeee8888-eeee-4eee-8eee-eeeeeeee8888',
        kind: 'room',
        nodeType: 'room',
        nodeId: ROOM_ID,
        nodeName: 'Front closet',
      });
      fakeApi({
        'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
        [FLOORS]: { status: HTTP_STATUS.OK, body: { floors: [floor] } },
        [ATTACHMENTS]: { status: HTTP_STATUS.OK, body: { attachments: [] } },
        [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [outline] } },
      });
      render(
        <QueryClientProvider client={createQueryClient()}>
          <ToastProvider>
            <PlanEditor
              propertyId={PID}
              targets={targets}
              rooms={rooms}
              capacities={new Map([[ROOM_ID, { roomId: ROOM_ID, devices, portsUsed, portsTotal }]])}
            />
            <ToastRegion />
          </ToastProvider>
        </QueryClientProvider>,
      );
    }

    it('draws no band at all until a color mode is chosen', async () => {
      renderColoured(4, 3, 4);
      const outline = await roomNamed('Front closet');
      expect(outline).not.toBeNull();
      expect(outline?.dataset['band']).toBeUndefined();
      // And there is no capacity key to read either.
      expect(screen.queryByLabelText('Capacity key')).toBeNull();
    });

    it('colors a room by its port fullness, and shows the one capacity key', async () => {
      renderColoured(4, 4, 4);
      fireEvent.change(await screen.findByLabelText('Color rooms by'), {
        target: { value: 'ports' },
      });
      const outline = await roomNamed('Front closet');
      expect(outline?.dataset['band']).toBe('full');
      expect(screen.getByLabelText('Capacity key')).toBeInTheDocument();
    });

    it('leaves a room uncolored when the measure says nothing about it', async () => {
      // No device on this room declares a port, so port fullness is not a
      // measure of it: it draws exactly as it always did.
      renderColoured(4, 0, null);
      fireEvent.change(await screen.findByLabelText('Color rooms by'), {
        target: { value: 'ports' },
      });
      const outline = await roomNamed('Front closet');
      expect(outline).not.toBeNull();
      expect(outline?.dataset['band']).toBeUndefined();
    });
  });

  // Markups and punch pins.
  describe('markups and punch pins', () => {
    it('draws a revision cloud from a drag, as an area rather than a line', async () => {
      layOut();
      const api = renderEditor({
        [POST_SHAPE]: { status: HTTP_STATUS.CREATED, body: { shape: shape({ kind: 'cloud' }) } },
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Revision cloud' }));
      dragOnSurface([40, 20], [200, 120]);
      await waitFor(() => {
        const call = posts(api.calls).at(-1);
        expect(call?.body).toMatchObject({ kind: 'cloud' });
        // Four corners, because a cloud rings an area rather than tracing a line.
        expect((call?.body as { points: unknown[] }).points).toHaveLength(4);
      });
    });

    it('drops a punch pin with no node at all, and takes its words in the panel', async () => {
      layOut();
      const pin = shape({
        id: PUNCH_ID,
        kind: 'marker',
        markerKind: 'punch',
        points: [{ x: 400, y: 600 }],
      });
      const api = renderEditor({
        [POST_SHAPE]: { status: HTTP_STATUS.CREATED, body: { shape: pin } },
        [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [pin] } },
        [`PATCH /api/shapes/${pin.id}`]: {
          status: HTTP_STATUS.OK,
          body: { shape: { ...pin, label: 'Faceplate cracked' }, rehomed: 0, held: 0 },
        },
        [`GET /api/properties/${PID}/checklists`]: {
          status: HTTP_STATUS.OK,
          body: { checklists: [] },
        },
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Punch pin' }));
      tap(100, 100);
      await waitFor(() => {
        expect(bodyOf(api.calls, 'POST', `/api/floors/${FID}/shapes`)).toMatchObject({
          kind: 'marker',
          markerKind: 'punch',
        });
      });
      // A punch pin names no node, so it is never offered a "Links to" picker;
      // its words go in a field of its own.
      const words = await screen.findByLabelText('Task or fault');
      expect(screen.queryByLabelText('Links to')).toBeNull();
      fireEvent.change(words, { target: { value: 'Faceplate cracked' } });
      await waitFor(() => {
        expect(bodyOf(api.calls, 'PATCH', `/api/shapes/${pin.id}`)).toMatchObject({
          label: 'Faceplate cracked',
        });
      });
    });
  });
});

/** Find a drawn marker once the canvas has it, by the selector its kind carries. */
async function drawnMarker(selector: string): Promise<Element> {
  const canvas = await screen.findByLabelText('Floor plan: Ground');
  return await waitFor(() => {
    const found = canvas.querySelector(selector);
    if (found === null) {
      throw new Error('the marker is not drawn yet');
    }
    return found;
  });
}

// Placing the floor on the earth from two taps, tying a punch pin to a
// checklist step, and the notice a moved marker leaves when the devices under
// it change room.
describe('PlanEditor: placing on the map, punch steps, and rehomed markers', () => {
  const ITEM_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const PLACE = 'Place the floor on the map';

  it('places the floor on the map from two taps and four coordinates, or cancels', async () => {
    layOut();
    const api = renderEditor({
      [`PATCH /api/floors/${FID}`]: { status: HTTP_STATUS.OK, body: { floor } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Place on map' }));
    tap(40, 100);
    tap(360, 100);
    const prompt = await screen.findByRole('group', { name: PLACE });
    expect(within(prompt).getByRole('button', { name: 'Place on map' })).toBeDisabled();
    fireEvent.click(within(prompt).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: PLACE })).toBeNull();
    // Again, filling every coordinate; a word in one of them holds the save.
    tap(40, 100);
    tap(360, 100);
    const again = await screen.findByRole('group', { name: PLACE });
    const type = (label: string, value: string) => {
      fireEvent.change(within(again).getByLabelText(label), { target: { value } });
    };
    type('First point latitude', '40.7');
    type('First point longitude', '-74.0');
    type('Second point latitude', 'north');
    type('Second point longitude', '-74.1');
    expect(within(again).getByRole('button', { name: 'Place on map' })).toBeDisabled();
    type('Second point latitude', '40.71');
    fireEvent.click(within(again).getByRole('button', { name: 'Place on map' }));
    await waitFor(() => {
      expect(bodyOf(api.calls, 'PATCH', `/api/floors/${FID}`)).toEqual({
        alignment: {
          a: { point: { x: 160, y: 600 }, latitude: 40.7, longitude: -74 },
          b: { point: { x: 1440, y: 600 }, latitude: 40.71, longitude: -74.1 },
        },
      });
    });
    expect(screen.queryByRole('group', { name: PLACE })).toBeNull();
  });

  it('starts from the floor’s existing alignment', async () => {
    layOut();
    const aligned = {
      ...floor,
      alignment: {
        a: { point: { x: 0, y: 0 }, latitude: 40.7, longitude: -74 },
        b: { point: { x: 1600, y: 0 }, latitude: 40.71, longitude: -74.1 },
      },
    };
    const api = renderEditor({
      [FLOORS]: { status: HTTP_STATUS.OK, body: { floors: [aligned] } },
      [`PATCH /api/floors/${FID}`]: { status: HTTP_STATUS.OK, body: { floor } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Place on map' }));
    tap(40, 100);
    tap(360, 100);
    const prompt = await screen.findByRole('group', { name: PLACE });
    expect(within(prompt).getByLabelText('First point latitude')).toHaveValue('40.7');
    expect(within(prompt).getByLabelText('Second point longitude')).toHaveValue('-74.1');
    expect(within(prompt).getByRole('button', { name: 'Place on map' })).toBeEnabled();
    // Placed once, it can be taken off again.
    fireEvent.click(within(prompt).getByRole('button', { name: 'Take off the map' }));
    await waitFor(() => {
      expect(bodyOf(api.calls, 'PATCH', `/api/floors/${FID}`)).toEqual({ alignment: null });
    });
    expect(screen.queryByRole('group', { name: PLACE })).toBeNull();
  });

  it('ties a punch pin to a checklist step, fetching the steps only once a list is chosen', async () => {
    const pin = shape({
      id: PUNCH_ID,
      kind: 'marker',
      markerKind: 'punch',
      points: [{ x: 400, y: 600 }],
      checklistItemText: 'Replace the faceplate',
    });
    const api = renderEditor({
      [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [pin] } },
      [`PATCH /api/shapes/${pin.id}`]: {
        status: HTTP_STATUS.OK,
        body: { shape: { ...pin, checklistItemId: CHECKLIST_IDS.stepOpen }, rehomed: 0, held: 0 },
      },
      [`GET /api/properties/${PID}/checklists`]: {
        status: HTTP_STATUS.OK,
        body: { checklists: [commissioningSummary] },
      },
      [`GET /api/checklists/${CHECKLIST_IDS.commissioning}`]: {
        status: HTTP_STATUS.OK,
        body: { checklist: commissioning, items: commissioningSteps, path: propertyPath },
      },
    });
    fireEvent.pointerDown(await drawnMarker('[data-marker="punch"]'), { button: 0 });
    expect(await screen.findByText('Step: Replace the faceplate')).toBeInTheDocument();
    expect(did(api.calls, 'GET', `/api/checklists/${CHECKLIST_IDS.commissioning}`)).toBe(false);
    // The lists arrive a moment after the pin is selected.
    await screen.findByRole('option', { name: 'Commissioning' });
    fireEvent.change(screen.getByLabelText('Checklist'), {
      target: { value: CHECKLIST_IDS.commissioning },
    });
    const step = await screen.findByLabelText<HTMLSelectElement>('Step');
    await waitFor(() => {
      expect(step.options).toHaveLength(4);
    });
    fireEvent.change(step, { target: { value: CHECKLIST_IDS.stepOpen } });
    await waitFor(() => {
      expect(bodyOf(api.calls, 'PATCH', `/api/shapes/${pin.id}`)).toEqual({
        checklistItemId: CHECKLIST_IDS.stepOpen,
      });
    });
  });

  it('says which devices a moved marker rehomed, and which kept their room', async () => {
    layOut();
    const marker = shape({
      id: PUNCH_ID,
      kind: 'marker',
      markerKind: 'device',
      points: [{ x: 400, y: 600 }],
      nodeType: 'item',
      nodeId: ITEM_ID,
      nodeName: 'Core switch',
    });
    let outcome = { rehomed: 1, held: 0 };
    const api = renderEditor({
      [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [marker] } },
      [`PATCH /api/shapes/${marker.id}`]: () => ({
        status: HTTP_STATUS.OK,
        body: { shape: marker, ...outcome },
      }),
    });
    const drawn = await drawnMarker('[data-marker="device"]');
    const drag = () => {
      fireEvent.pointerDown(drawn, { button: 0, clientX: 100, clientY: 100 });
      fireEvent.pointerMove(window, { clientX: 200, clientY: 100 });
      fireEvent.pointerUp(window, { clientX: 200, clientY: 100 });
    };
    drag();
    expect(
      await screen.findByText('1 device moved to the room its marker now sits in'),
    ).toBeInTheDocument();
    expect(bodyOf(api.calls, 'PATCH', `/api/shapes/${marker.id}`)).toEqual({
      points: [{ x: 800, y: 600 }],
    });
    outcome = { rehomed: 2, held: 1 };
    drag();
    expect(
      await screen.findByText(
        '2 devices moved to the rooms their markers now sit in; 1 device kept its room: the short ID is already used where the marker sits',
      ),
    ).toBeInTheDocument();
  });
});

/** The words drawn for one shape on the canvas, found by the shape's id. */
/** A room's drawn outline, found by the name written over the plan for it. */
async function roomNamed(name: string): Promise<SVGElement | null> {
  const words = await screen.findByText(name);
  const id = words.closest<SVGElement>('[data-label-for]')?.dataset['labelFor'] ?? '';
  return document.querySelector<SVGElement>(`[data-shape="${CSS.escape(id)}"]`);
}

/**
 * A shape's words: drawn over the whole plan, in a group for the shape, or, for
 * a note, which is only its words, in its own.
 */
function textOf(container: HTMLElement, id: string): Element | null {
  return container.querySelector(
    `[data-label-for="${CSS.escape(id)}"] text, [data-shape="${CSS.escape(id)}"] text`,
  );
}

describe('PlanCanvas: words a fixed size on screen, placed clear of each other', () => {
  const ROOM_ID = 'eeee8888-eeee-4eee-8eee-eeeeeeee8888';
  const AP_ID = 'ffff9999-ffff-4fff-8fff-ffffffff9999';
  const NOTE_ID = 'abab1212-abab-4bab-8bab-abababab1212';
  // A room with an access point at its center, and a long note near the right edge.
  const reception = shape({
    id: ROOM_ID,
    label: 'Reception',
    points: [
      { x: 200, y: 200 },
      { x: 600, y: 200 },
      { x: 600, y: 600 },
      { x: 200, y: 600 },
    ],
  });
  const ap = shape({
    id: AP_ID,
    kind: 'marker',
    markerKind: 'ap',
    label: 'AP-RECEPTION',
    points: [{ x: 400, y: 400 }],
  });
  const note = shape({
    id: NOTE_ID,
    kind: 'note',
    label: 'Ceiling tray runs above the corridor; conduit drops behind the door',
    points: [{ x: 1500, y: 1100 }],
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Draw the plan with the frame measured at `width` CSS pixels. */
  function drawAt(width: number, onSelect = vi.fn()) {
    stubFrameWidth(width);
    return render(
      <PlanCanvas
        floor={floor}
        shapes={[reception, ap, note]}
        activeTool="select"
        selectedId={null}
        activeLink={null}
        createType={null}
        lines={[]}
        tracedLineIds={new Set()}
        bands={new Map()}
        onSelect={onSelect}
        onCommit={vi.fn()}
        corner={0}
        onPickCorner={vi.fn()}
        onMoveShape={vi.fn()}
        onStepShape={vi.fn()}
        onMeasure={vi.fn()}
        onAlign={vi.fn()}
      />,
    );
  }

  it('keeps the words 12px on screen whether the plan is drawn 400px or 1600px wide', () => {
    // 1600 units drawn 400px wide: four units to a pixel, so 12px is 48 units,
    // and a room's smaller 10px name is 40.
    const narrow = drawAt(400);
    expect(textOf(narrow.container, AP_ID)).toHaveAttribute('font-size', '48');
    expect(textOf(narrow.container, ROOM_ID)).toHaveAttribute('font-size', '40');
    expect(
      narrow.container.querySelector(
        `[data-shape="${CSS.escape(AP_ID)}"] circle:not([class*="hit"])`,
      ),
    ).toHaveAttribute('r', '44');
    narrow.unmount();
    // Drawn at its own size, the same words are 12 units: the plan scaled, the words did not.
    const wide = drawAt(1600);
    expect(textOf(wide.container, AP_ID)).toHaveAttribute('font-size', '12');
    expect(textOf(wide.container, AP_ID)).not.toHaveAttribute('font-size', '48');
    expect(textOf(wide.container, ROOM_ID)).toHaveAttribute('font-size', '10');
  });

  it('draws every name over every shape, on a halo a fixed size on screen, with a margin round the plan', () => {
    const { container } = drawAt(400);
    // After every shape, so no wall or room drawn later covers a device's name.
    const words = textOf(container, AP_ID);
    const shapes = [...container.querySelectorAll('[data-shape]')];
    const last = shapes.at(-1);
    expect(words).not.toBeNull();
    expect(last).toBeDefined();
    expect(
      (last?.compareDocumentPosition(words as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The halo is 5px on screen: 20 units at four units to a pixel, set on
    // the word itself rather than left to a stylesheet's unscaled 4px.
    expect((words as SVGElement).style.strokeWidth).toBe('20');
    // Hidden from a screen reader, which hears the name on the shape itself.
    expect(words?.closest('[aria-hidden="true"]')).not.toBeNull();
    // A press on a device's name still selects the device it names.
    const onSelect = vi.fn();
    const pressed = drawAt(400, onSelect);
    const name = textOf(pressed.container, AP_ID);
    if (name === null) {
      throw new Error('the access point has no name drawn');
    }
    fireEvent.pointerDown(name, { button: 0, clientX: 10, clientY: 10 });
    expect(onSelect).toHaveBeenCalledWith(AP_ID);
    // The plan sits inside a 16px margin its edge devices' names can use.
    const frame = container.firstElementChild as HTMLElement;
    expect(frame.style.padding).toBe('16px');
  });

  it('moves the room name off the marker at its center and wraps the note inside the plan', () => {
    const { container } = drawAt(1600);
    const roomText = textOf(container, ROOM_ID);
    const apText = textOf(container, AP_ID);
    expect(roomText).toHaveTextContent('Reception');
    expect(apText).toHaveTextContent('AP-RECEPTION');
    // The room's center is the marker's place; its name is written elsewhere in the room.
    expect(Number(roomText?.getAttribute('y'))).not.toBeCloseTo(400 + 12 * 0.35);
    expect(roomText?.getAttribute('y')).not.toBe(apText?.getAttribute('y'));
    // The note is wrapped into lines and starts far enough left to end inside
    // the frame: the plan, and the 16px margin round it less a 4px gap.
    const lines = container.querySelectorAll(`[data-shape="${CSS.escape(NOTE_ID)}"] tspan`);
    expect(lines.length).toBeGreaterThan(1);
    const noteX = Number(textOf(container, NOTE_ID)?.getAttribute('x'));
    const longest = Math.max(...[...lines].map((line) => line.textContent.length));
    expect(noteX + longest * 12 * 0.6).toBeLessThanOrEqual(floor.width + 16 - 4);
    // The marker keeps a thumb-sized press area round its smaller ring.
    expect(
      container.querySelector(`[data-shape="${CSS.escape(AP_ID)}"] circle[class*="hit"]`),
    ).toHaveAttribute('r', '22');
  });

  it('toggles, updates, validates, and clears a camera marker field-of-view cone', async () => {
    const CAM_ID = 'cccc9999-cccc-4ccc-8ccc-cccccccc9999';
    let current = shape({
      id: CAM_ID,
      kind: 'marker',
      markerKind: 'camera',
      points: [{ x: 400, y: 300 }],
      label: 'CAM-01',
      nodeName: 'Lobby camera',
    });
    const scaledFloor = { ...floor, scale: { unit: 'ft' as const, factor: 0.1 } };
    const api = renderEditor({
      [FLOORS]: { status: HTTP_STATUS.OK, body: { floors: [scaledFloor] } },
      [SHAPES]: () => ({ status: HTTP_STATUS.OK, body: { shapes: [current] } }),
      [`PATCH /api/shapes/${CAM_ID}`]: (body) => {
        current = { ...current, ...(body as Partial<PlanShape>) };
        return { status: HTTP_STATUS.OK, body: { shape: current, rehomed: 0, held: 0 } };
      },
    });
    const camMarker = await waitFor(() => {
      const found = document.querySelector(`[data-shape="${CSS.escape(CAM_ID)}"]`);
      if (found === null) {
        throw new Error('camera marker not rendered');
      }
      return found;
    });
    expect(document.querySelector(`[data-fov-for="${CSS.escape(CAM_ID)}"]`)).toBeNull();
    fireEvent.pointerDown(camMarker, { button: 0 });

    fireEvent.click(await screen.findByRole('button', { name: 'Show field of view' }));
    await waitFor(() => {
      expect(document.querySelector(`[data-fov-for="${CSS.escape(CAM_ID)}"]`)).not.toBeNull();
    });
    expect(screen.getByText('22.0 ft')).toBeInTheDocument();

    // Quick lens angle preset applies immediately.
    fireEvent.click(screen.getByRole('button', { name: '110°' }));
    await waitFor(() => {
      expect(current.fov?.angle).toBe(110);
    });

    // Invalid heading shows inline error without issuing another PATCH.
    const patchCountBefore = api.calls.filter((call) => call.method === 'PATCH').length;
    fireEvent.change(screen.getByLabelText('Heading (°)'), { target: { value: '999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply cone' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/0 and 359/u);
    expect(api.calls.filter((call) => call.method === 'PATCH')).toHaveLength(patchCountBefore);

    // Valid edit + Clear cone.
    fireEvent.change(screen.getByLabelText('Heading (°)'), { target: { value: '135' } });
    fireEvent.change(screen.getByLabelText('Range (units)'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply cone' }));
    await waitFor(() => {
      expect(current.fov).toEqual({ heading: 135, angle: 110, range: 300 });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clear cone' }));
    await waitFor(() => {
      expect(document.querySelector(`[data-fov-for="${CSS.escape(CAM_ID)}"]`)).toBeNull();
    });
  });

  it('opens the lazy PDF sheet picker beside Upload image and lists only plan PDFs', async () => {
    const planPdf = planAttachment({
      id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaa7001',
      title: 'Floor Set',
      filename: 'floors.pdf',
      kind: 'plan',
      contentType: 'application/pdf',
      sizeBytes: 4096,
    });
    const invoicePdf = planAttachment({
      id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaa7002',
      title: 'Vendor Invoice',
      filename: 'inv.pdf',
      kind: 'invoice',
      contentType: 'application/pdf',
      sizeBytes: 1024,
    });
    const planPng = planAttachment({
      id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaa7003',
      title: 'Lobby PNG',
      filename: 'lobby.png',
      kind: 'plan',
      contentType: 'image/png',
      sizeBytes: 2048,
    });
    renderEditor({
      [ATTACHMENTS]: {
        status: HTTP_STATUS.OK,
        body: { attachments: [planPdf, invoicePdf, planPng] },
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'PDF sheet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pick a PDF sheet' });
    const select = within(dialog).getByLabelText('Or open a plan PDF on this property');
    expect(within(select).getByRole('option', { name: /Floor Set/u })).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: /Vendor Invoice/u })).toBeNull();
    expect(within(select).queryByRole('option', { name: /Lobby PNG/u })).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Pick a PDF sheet' })).toBeNull();
    });
  });
});

describe('PlanEditor non-dragging controls (WCAG 2.5.7)', () => {
  it('places a shape at center and nudges a selected shape without pointer dragging', async () => {
    const created = shape({
      id: 'eeee8888-eeee-4eee-8eee-eeeeeeee8888',
      kind: 'room',
      points: [
        { x: 720, y: 540 },
        { x: 880, y: 540 },
        { x: 880, y: 660 },
        { x: 720, y: 660 },
      ],
    });
    const current: PlanShape[] = [];
    const api = renderEditor({
      [SHAPES]: () => ({ status: HTTP_STATUS.OK, body: { shapes: [...current] } }),
      [POST_SHAPE]: () => {
        current.push(created);
        return { status: HTTP_STATUS.CREATED, body: { shape: created, rehomed: 0, held: 0 } };
      },
      [`PATCH /api/shapes/${created.id}`]: {
        status: HTTP_STATUS.OK,
        body: { shape: created, rehomed: 0, held: 0 },
      },
    });

    // Select tool draws nothing, so Place at center stays hidden.
    await screen.findByRole('button', { name: 'Room' });
    expect(screen.queryByRole('button', { name: 'Place at center' })).toBeNull();

    // Device tool without a linked device or type keeps Place at center disabled.
    fireEvent.click(screen.getByRole('button', { name: 'Device' }));
    expect(screen.getByRole('button', { name: 'Place at center' })).toBeDisabled();

    // Room tool places a 4-corner rectangle centered on the floor.
    fireEvent.click(screen.getByRole('button', { name: 'Room' }));
    fireEvent.click(screen.getByRole('button', { name: 'Place at center' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    });
    const post = api.calls.find((call) => call.method === 'POST');
    expect(post?.body).toMatchObject({ kind: 'room' });
    expect((post?.body as { points: readonly unknown[] }).points).toHaveLength(4);

    // Once selected, Move shape nudges its points via PATCH.
    const pad = await screen.findByRole('group', { name: 'Move shape' });
    fireEvent.click(within(pad).getByRole('button', { name: 'Move right' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
    const patch = api.calls.find((call) => call.method === 'PATCH');
    const moved = (patch?.body as { points: readonly { x: number; y: number }[] }).points;
    expect(moved[0]?.x).toBeGreaterThan(created.points[0]?.x ?? 0);
    expect(moved[0]?.y).toBe(created.points[0]?.y);
  });
});

/** Press a key on whatever has the focus, `times` over. */
function press(key: string, times = 1, shiftKey = false): void {
  for (let count = 0; count < times; count += 1) {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, shiftKey });
  }
}

/** What the drawing says about where the crosshair is; empty while it is hidden. */
function crosshair(): string {
  const drawing = screen.getByRole('region', { name: 'Floor plan drawing' });
  return within(drawing).getByRole('status').textContent;
}

/** Whether a shape is half drawn, which is when it can be canceled. */
function halfDrawn(): boolean {
  return screen.queryByRole('button', { name: 'Cancel' }) !== null;
}

/** The outline a shape is drawn with, as its points read in the drawing. */
function outlineOf(drawn: HTMLElement): string | null | undefined {
  return drawn.querySelector('polygon')?.getAttribute('points');
}

/** Choose a tool, and put the focus on the surface it draws on, as Tab would. */
async function aimWith(tool: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: tool }));
  const surface = screen.getByRole('application', { name: `Drawing surface: ${tool}` });
  act(() => {
    surface.focus();
  });
  return surface;
}

/** The points of the last write to a shape. */
function lastPoints(calls: readonly FakeApiCall[]): unknown {
  return (calls.findLast((call) => call.method === 'PATCH')?.body as { points?: unknown }).points;
}

function patches(calls: readonly FakeApiCall[]): number {
  return calls.filter((call) => call.method === 'PATCH').length;
}

describe('PlanEditor from the keyboard (WCAG 2.1.1)', () => {
  const square = shape({
    kind: 'room',
    label: 'Reception',
    points: [
      { x: 400, y: 400 },
      { x: 800, y: 400 },
      { x: 800, y: 800 },
      { x: 400, y: 800 },
    ],
  });

  /** One room on the floor, whose moves the server keeps and answers with. */
  function renderSquare(more: readonly PlanShape[] = []): ReturnType<typeof renderEditor> {
    let saved = square;
    return renderEditor({
      [SHAPES]: () => ({ status: HTTP_STATUS.OK, body: { shapes: [saved, ...more] } }),
      [`PATCH /api/shapes/${square.id}`]: (body) => {
        saved = { ...saved, ...(body as Partial<PlanShape>) };
        return { status: HTTP_STATUS.OK, body: { shape: saved, rehomed: 0, held: 0 } };
      },
    });
  }

  it('draws a room with the arrow keys and Enter, and says where the crosshair is', async () => {
    const api = renderForShape();
    const surface = await aimWith('Room');
    // It starts in the middle, and says so.
    expect(crosshair()).toBe('50% across, 50% down');
    expect(surface).toHaveAccessibleDescription(/Arrow keys move, Shift for bigger steps/u);
    press('Enter');
    press('ArrowRight', 2, true);
    press('Enter');
    press('ArrowDown', 5);
    press(' ');
    expect(crosshair()).toBe('60% across, 53% down');
    const finish = screen.getByRole('button', { name: 'Finish room' });
    act(() => {
      finish.focus();
    });
    fireEvent.click(finish);
    await waitFor(() => {
      expect(posts(api.calls)).toHaveLength(1);
    });
    expect(posts(api.calls)[0]?.body).toEqual({
      kind: 'room',
      points: [
        { x: 800, y: 600 },
        { x: 960, y: 600 },
        { x: 960, y: 640 },
      ],
    });
    // The button is gone, and the focus is back on the surface.
    expect(surface).toHaveFocus();
  });

  it('starts a half-drawn shape over on Escape, and leaves other keys alone', async () => {
    renderForShape();
    await aimWith('Wall');
    press('Enter');
    expect(halfDrawn()).toBe(true);
    press('a');
    expect(halfDrawn()).toBe(true);
    press('Escape');
    expect(halfDrawn()).toBe(false);
  });

  it('measures the scale between two points set with Enter', async () => {
    const api = renderForScale();
    await aimWith('Set scale');
    press('Enter');
    press('ArrowRight', 4, true);
    press('Enter');
    await typeScaleDistance();
    await waitFor(() => {
      expect(bodyOf(api.calls, 'PATCH', `/api/floors/${FID}`)).toEqual({
        scale: { unit: 'ft', factor: 10 / 320 },
      });
    });
  });

  it('hides the crosshair while the pointer draws, and picks up where it left off', async () => {
    layOut();
    renderForShape();
    const surface = await aimWith('Wall');
    tap(40, 40);
    expect(crosshair()).toBe('');
    fireEvent.pointerMove(surface, { clientX: 100, clientY: 100 });
    press('ArrowRight');
    expect(crosshair()).toBe('26% across, 50% down');
    act(() => {
      surface.blur();
    });
    expect(crosshair()).toBe('');
    // Pressed, the surface takes the focus without showing the keyboard's crosshair.
    tap(40, 40);
    act(() => {
      surface.focus();
    });
    expect(crosshair()).toBe('');
  });

  it('names every shape, selects one with Enter, and moves it with one save', async () => {
    const wall = shape({ id: NOOK_ID, kind: 'wall', label: '' });
    const api = renderSquare([wall]);
    expect(await screen.findByRole('button', { name: 'Wall 1' })).toBeInTheDocument();
    const room = screen.getByRole('button', { name: 'Room: Reception' });
    act(() => {
      room.focus();
    });
    press('Enter');
    expect(room.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('group', { name: 'Move shape' })).toBeInTheDocument();
    press('ArrowRight', 5);
    press('ArrowUp', 1, true);
    // Each step starts from the last, and is drawn at once; the save waits for the run to end.
    expect(patches(api.calls)).toBe(0);
    expect(outlineOf(room)).toBe('440,320 840,320 840,720 440,720');
    await waitFor(() => {
      expect(patches(api.calls)).toBe(1);
    });
    expect(lastPoints(api.calls)).toEqual([
      { x: 440, y: 320 },
      { x: 840, y: 320 },
      { x: 840, y: 720 },
      { x: 440, y: 720 },
    ]);
    // With a drawing tool the surface lies over the shapes, for the keyboard too.
    fireEvent.click(screen.getByRole('button', { name: 'Room' }));
    expect(screen.queryByRole('button', { name: 'Room: Reception' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Room: Reception' })).toBeInTheDocument();
  });

  it('reshapes a room by its corner: the inspector’s buttons, the arrow keys, and a drag', async () => {
    layOut();
    const api = renderSquare();
    const room = await screen.findByRole('button', { name: 'Room: Reception' });
    act(() => {
      room.focus();
    });
    press('Enter');
    fireEvent.change(screen.getByLabelText('Corner to move'), { target: { value: '2' } });
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Move corner' })).getByRole('button', {
        name: 'Move right',
      }),
    );
    await waitFor(() => {
      expect(lastPoints(api.calls)).toEqual([
        { x: 400, y: 400 },
        { x: 800, y: 400 },
        { x: 816, y: 800 },
        { x: 400, y: 800 },
      ]);
    });
    // The corner chosen there is the handle in the tab order.
    const third = screen.getByRole('button', { name: 'Corner 3 of 4' });
    expect(third).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('button', { name: 'Corner 1 of 4' })).toHaveAttribute('tabindex', '-1');
    act(() => {
      third.focus();
    });
    press('ArrowDown', 2);
    await waitFor(() => {
      expect(lastPoints(api.calls)).toContainEqual({ x: 816, y: 816 });
    });
    // Dragged, the corner follows the pointer and is saved where it is let go.
    const first = screen.getByRole('button', { name: 'Corner 1 of 4' });
    fireEvent.pointerDown(first, { button: 0, clientX: 100, clientY: 67 });
    fireEvent.pointerMove(window, { clientX: 50, clientY: 25 });
    expect(outlineOf(room)).toBe('200,150 800,400 816,816 400,800');
    fireEvent.pointerUp(window, { clientX: 50, clientY: 25 });
    await waitFor(() => {
      expect(lastPoints(api.calls)).toContainEqual({ x: 200, y: 150 });
    });
    expect(screen.getByLabelText('Corner to move')).toHaveValue('0');
  });

  it('puts a moved shape back when the save fails', async () => {
    renderEditor({
      [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [square] } },
      [`PATCH /api/shapes/${square.id}`]: { status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} },
    });
    const room = await screen.findByRole('button', { name: 'Room: Reception' });
    act(() => {
      room.focus();
    });
    press('ArrowRight');
    expect(outlineOf(room)).toBe('408,400 808,400 808,800 408,800');
    await waitFor(() => {
      expect(outlineOf(room)).toBe('400,400 800,400 800,800 400,800');
    });
  });

  it('saves the last step when the floor is left before the steps have settled', async () => {
    const api = renderSquare();
    const room = await screen.findByRole('button', { name: 'Room: Reception' });
    act(() => {
      room.focus();
    });
    press('ArrowLeft');
    cleanup();
    await waitFor(() => {
      expect(patches(api.calls)).toBe(1);
    });
  });

  it('puts a marker back when nobody says which of two rooms it is in', async () => {
    const first = shape({ ...square, nodeType: 'room', nodeId: FRONT_CLOSET_ID });
    const over = shape({ ...first, id: NOOK_ID, nodeId: NOOK_ID });
    const pin = shape({
      id: PUNCH_ID,
      kind: 'marker',
      markerKind: 'camera',
      label: 'Door camera',
      points: [{ x: 396, y: 600 }],
    });
    const api = renderEditor({
      [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [first, over, pin] } },
    });
    const camera = await screen.findByRole('button', { name: 'Camera: Door camera' });
    act(() => {
      camera.focus();
    });
    press('ArrowRight', 2);
    const sheet = await screen.findByRole('dialog', { name: 'Which room?' });
    fireEvent.click(within(sheet).getByRole('button', { name: /^Close/u }));
    await waitFor(() => {
      expect(camera.querySelector('circle')?.getAttribute('cx')).toBe('396');
    });
    expect(patches(api.calls)).toBe(0);
  });

  it('saves a marker moved into two rooms when the floor is left before anyone is asked', async () => {
    const first = shape({ ...square, nodeType: 'room', nodeId: FRONT_CLOSET_ID });
    const over = shape({ ...first, id: NOOK_ID, nodeId: NOOK_ID });
    const pin = shape({
      id: PUNCH_ID,
      kind: 'marker',
      markerKind: 'camera',
      label: 'Door camera',
      points: [{ x: 396, y: 600 }],
    });
    const api = renderEditor({
      [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [first, over, pin] } },
    });
    const camera = await screen.findByRole('button', { name: 'Camera: Door camera' });
    act(() => {
      camera.focus();
    });
    press('ArrowRight', 2);
    cleanup();
    await waitFor(() => {
      expect(patches(api.calls)).toBe(1);
    });
    // No room is named: the server files it in the topmost one.
    expect(bodyOf(api.calls, 'PATCH', `/api/shapes/${pin.id}`)).toEqual({
      points: [{ x: 412, y: 600 }],
    });
  });

  it.each(['Remove note', 'Undo'])(
    'sends no words after the note they were typed on is erased with %s',
    async (button) => {
      const note = shape({ id: PUNCH_ID, kind: 'note', label: '', points: [{ x: 400, y: 400 }] });
      const api = renderEditor({
        [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [note] } },
        [`DELETE /api/shapes/${note.id}`]: { status: HTTP_STATUS.NO_CONTENT },
      });
      const drawn = await screen.findByRole('button', { name: 'Note 1' });
      act(() => {
        drawn.focus();
      });
      press('Enter');
      fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), {
        target: { value: 'Tray' },
      });
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${button}`, 'u') }));
      await new Promise((resolve) => {
        setTimeout(resolve, PLAN_SAVE_DELAY_MS * 2);
      });
      expect(api.calls.filter(({ method }) => method === 'DELETE')).toHaveLength(1);
      expect(patches(api.calls)).toBe(0);
    },
  );

  it('keeps every letter typed on a shape while the server is slow, and saves the words once', async () => {
    const note = shape({ id: PUNCH_ID, kind: 'note', label: '', points: [{ x: 400, y: 400 }] });
    const api = renderEditor({
      [SHAPES]: { status: HTTP_STATUS.OK, body: { shapes: [note] } },
      [`PATCH /api/shapes/${note.id}`]: (body) => ({
        status: HTTP_STATUS.OK,
        body: { shape: { ...note, ...(body as Partial<PlanShape>) }, rehomed: 0, held: 0 },
      }),
    });
    const drawn = await screen.findByRole('button', { name: 'Note 1' });
    act(() => {
      drawn.focus();
    });
    press('Enter');
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Note' });
    for (const words of ['T', 'Tr', 'Tra', 'Tray']) {
      fireEvent.change(field, { target: { value: words } });
      expect(field.value).toBe(words);
    }
    await waitFor(() => {
      expect(patches(api.calls)).toBe(1);
    });
    expect(bodyOf(api.calls, 'PATCH', `/api/shapes/${note.id}`)).toEqual({ label: 'Tray' });
  });
});
