// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, PIN_NUDGE } from '../../shared/constants.ts';
import { pinTargetsIn } from '../../shared/tree.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeApiCall, type FakeHandler } from '../test-utils/fake-api.ts';
import {
  fixtureRooms,
  IDS,
  photo as closetPhoto,
  signedInSession,
} from '../test-utils/fixtures.ts';
import { PLAN_IDS, planAttachment, planPin as pin } from '../test-utils/plans.ts';
import { FloorPlan, PlanView } from './PlanView.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { PlanPin } from '../../shared/schemas/plan.ts';

// The floor plan on a room page: the plan image with a marker per pinned node,
// links out of every marker while reading, and, under "Edit pins", placing by
// tap, dragging, nudging with the arrow keys, and removing. The camera on a
// selected pin files its photo on the device.

// Resizing a picked photo needs a real canvas decoder, which jsdom has none
// of; the upload path itself is proved in PhotoGallery.test.tsx.
vi.mock('../photos/prepare.ts', async () => await import('../test-utils/prepare-stub.ts'));

const FILES = `GET /api/rooms/${IDS.room}/attachments`;
const ARCHIVED = `GET /api/rooms/${IDS.room}/attachments?archived=1`;
const PINS = `GET /api/attachments/${PLAN_IDS.ground}/pins`;
/** The plan is drawn 400 px wide and 200 px tall at (0, 0), so a tap maps to a known fraction. */
const SHEET = { left: 0, top: 0, width: 400, height: 200 };

const plan = planAttachment();
/** A plan that is a PDF, and a picture that is not a plan: neither carries pins. */
const planPdf = planAttachment({
  id: PLAN_IDS.other,
  title: 'Old plan',
  contentType: 'application/pdf',
});
const notAPlan = planAttachment({ id: PLAN_IDS.second, title: 'Rack photo', kind: 'other' });

/** The devices, racks, and runs of the fixture closet, as a page passes them in. */
function targets() {
  return pinTargetsIn([fixtureRooms().closet]);
}

function renderPlan(routes: Record<string, FakeHandler>, pins: PlanPin[] = []) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    [PINS]: { status: HTTP_STATUS.OK, body: { pins } },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <PlanView plan={plan} targets={targets()} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

function renderSection(routes: Record<string, FakeHandler>) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    [ARCHIVED]: { status: HTTP_STATUS.OK, body: { attachments: [] } },
    [PINS]: { status: HTTP_STATUS.OK, body: { pins: [] } },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <FloorPlan nodeType="room" nodeId={IDS.room} targets={targets()} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

/** Give the plan a real size, the way a browser would; jsdom lays nothing out. */
function layOutPlan(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    ...SHEET,
    right: SHEET.width,
    bottom: SHEET.height,
    x: SHEET.left,
    y: SHEET.top,
    toJSON: () => ({}),
  });
}

/** Switch the view into pin-editing mode. */
async function startEditing(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pins' }));
}

/** The PUT bodies the fake API saw, in order. */
function puts(calls: readonly FakeApiCall[]) {
  return calls.filter((call) => call.method === 'PUT');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PlanView', () => {
  it('draws the image and puts every pin at its own percentage of it', async () => {
    renderPlan({}, [
      pin(),
      pin({
        id: PLAN_IDS.secondPin,
        nodeType: 'rack',
        nodeId: IDS.rack,
        name: 'Rack 1',
        x: 0.8,
        y: 0.1,
      }),
    ]);
    const image = await screen.findByAltText('Floor plan: Ground floor');
    expect(image).toHaveAttribute('src', `/api/attachments/${PLAN_IDS.ground}/file`);
    const link = await screen.findByRole('link', { name: 'Open Core switch' });
    expect(link).toHaveAttribute('href', `/items/${IDS.switchItem}`);
    expect(link).toHaveStyle({ left: '25%', top: '50%' });
    const rack = screen.getByRole('link', { name: 'Open Rack 1' });
    expect(rack).toHaveAttribute('href', `/racks/${IDS.rack}`);
    expect(rack).toHaveStyle({ left: '80%', top: '10%' });
    // Reading, a marker is a link, never a drag handle.
    expect(screen.queryByRole('button', { name: /Move the pin/u })).not.toBeInTheDocument();
  });

  it('reports pins that could not be loaded rather than drawing a bare plan', async () => {
    renderPlan({ [PINS]: { status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'pins on this plan could not be loaded',
    );
  });

  it('places the chosen node where the plan was tapped', async () => {
    layOutPlan();
    const api = renderPlan({
      [`PUT /api/attachments/${PLAN_IDS.ground}/pins/item/${IDS.ap}`]: {
        status: HTTP_STATUS.OK,
        body: { pin: pin({ nodeId: IDS.ap, name: 'AP Lobby' }) },
      },
    });
    await startEditing();
    // Only nodes without a pin are offered.
    const picker = screen.getByLabelText('What to place');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Choose a device, rack, or run…',
      'Rack 1',
      'Core switch',
      'Panel A',
      'AP Lobby',
      'D-01',
    ]);
    fireEvent.change(picker, { target: { value: `item:${IDS.ap}` } });
    const surface = await screen.findByRole('button', { name: 'Place AP Lobby on the plan' });
    // A quarter across and three-quarters down the 400×200 picture.
    fireEvent.click(surface, { detail: 1, clientX: 100, clientY: 150 });
    await waitFor(() => {
      expect(puts(api.calls)).toEqual([
        {
          method: 'PUT',
          path: `/api/attachments/${PLAN_IDS.ground}/pins/item/${IDS.ap}`,
          body: { x: 0.25, y: 0.75 },
        },
      ]);
    });
  });

  it('places a keyboard-chosen node in the middle, where the arrow keys take over', async () => {
    layOutPlan();
    const api = renderPlan({
      [`PUT /api/attachments/${PLAN_IDS.ground}/pins/rack/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { pin: pin({ nodeType: 'rack', nodeId: IDS.rack, name: 'Rack 1' }) },
      },
    });
    await startEditing();
    fireEvent.change(screen.getByLabelText('What to place'), {
      target: { value: `rack:${IDS.rack}` },
    });
    // detail 0 is how a browser reports a button activated by key.
    fireEvent.click(await screen.findByRole('button', { name: 'Place Rack 1 on the plan' }), {
      detail: 0,
    });
    await waitFor(() => {
      expect(puts(api.calls)[0]?.body).toEqual({ x: 0.5, y: 0.5 });
    });
  });

  it('nudges the focused pin by one step per arrow key and saves once where the run of them ends', async () => {
    const api = renderPlan(
      {
        [`PUT /api/attachments/${PLAN_IDS.ground}/pins/item/${IDS.switchItem}`]: {
          status: HTTP_STATUS.OK,
          body: { pin: pin() },
        },
      },
      [pin()],
    );
    await startEditing();
    const marker = await screen.findByRole('button', { name: 'Move the pin for Core switch' });
    fireEvent.keyDown(marker, { key: 'ArrowRight' });
    fireEvent.keyDown(marker, { key: 'ArrowUp' });
    // A key the plan does not use moves nothing.
    fireEvent.keyDown(marker, { key: 'Enter' });
    await waitFor(() => {
      expect(puts(api.calls).map((call) => call.body)).toEqual([
        { x: 0.25 + PIN_NUDGE, y: 0.5 - PIN_NUDGE },
      ]);
    });
  });

  it('moves the selected pin with buttons alone', async () => {
    const api = renderPlan(
      {
        [`PUT /api/attachments/${PLAN_IDS.ground}/pins/item/${IDS.switchItem}`]: {
          status: HTTP_STATUS.OK,
          body: { pin: pin() },
        },
      },
      [pin()],
    );
    await startEditing();
    expect(screen.queryByRole('group', { name: 'Move pin' })).not.toBeInTheDocument();
    const marker = await screen.findByRole('button', { name: 'Move the pin for Core switch' });
    fireEvent.click(marker);
    const pad = within(screen.getByRole('group', { name: 'Move pin' }));
    fireEvent.click(pad.getByRole('button', { name: 'Move left' }));
    fireEvent.click(pad.getByRole('button', { name: 'Move left' }));
    fireEvent.click(pad.getByRole('button', { name: 'Move down' }));
    // Drawn where it is going before the save is answered.
    expect(marker).toHaveStyle({ left: '23%', top: '51%' });
    await waitFor(() => {
      expect(puts(api.calls).map((call) => call.body)).toEqual([
        { x: 0.25 - PIN_NUDGE - PIN_NUDGE, y: 0.5 + PIN_NUDGE },
      ]);
    });
  });

  it('saves a dragged pin where the pointer let go, and writes nothing for a plain tap', async () => {
    layOutPlan();
    const api = renderPlan(
      {
        [`PUT /api/attachments/${PLAN_IDS.ground}/pins/item/${IDS.switchItem}`]: {
          status: HTTP_STATUS.OK,
          body: { pin: pin({ x: 0.75, y: 0.25 }) },
        },
      },
      [pin()],
    );
    await startEditing();
    const marker = await screen.findByRole('button', { name: 'Move the pin for Core switch' });

    // A press and release without a move only selects: nothing is saved.
    fireEvent.pointerDown(marker, { button: 0 });
    fireEvent.pointerUp(window);
    expect(puts(api.calls)).toEqual([]);

    fireEvent.pointerDown(marker, { button: 0 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 50 });
    expect(marker).toHaveStyle({ left: '75%', top: '25%' });
    fireEvent.pointerUp(window);
    await waitFor(() => {
      expect(puts(api.calls).map((call) => call.body)).toEqual([{ x: 0.75, y: 0.25 }]);
    });
  });

  it('names the selected pin and takes it off the plan when asked', async () => {
    const api = renderPlan(
      {
        [`DELETE /api/attachments/${PLAN_IDS.ground}/pins/item/${IDS.switchItem}`]: {
          status: HTTP_STATUS.NO_CONTENT,
        },
      },
      [pin()],
    );
    await startEditing();
    // Nothing is named until a pin is chosen.
    expect(screen.queryByRole('button', { name: 'Remove pin' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Move the pin for Core switch' }));
    expect(screen.getByRole('button', { name: 'Remove pin' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove pin' }));
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(1);
    });
  });

  it('files a photo on the pinned device from the plan itself', async () => {
    const api = renderPlan(
      {
        [`POST /api/items/${IDS.switchItem}/photos`]: {
          status: HTTP_STATUS.CREATED,
          body: { photo: closetPhoto },
        },
      },
      [pin()],
    );
    // Reading the plan, not editing it: the camera is on the selected pin.
    fireEvent.click(await screen.findByRole('link', { name: 'Open Core switch' }));
    await startEditing();
    fireEvent.click(await screen.findByRole('button', { name: 'Move the pin for Core switch' }));

    const camera = screen.getByLabelText('Take a photo of Core switch');
    expect(camera).toHaveAttribute('capture', 'environment');
    fireEvent.change(camera, {
      target: { files: [new File(['picture'], 'IMG_1.jpg', { type: 'image/jpeg' })] },
    });

    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    });
    // It goes to the device the pin points at, not the room the plan is on.
    expect(
      api.calls
        .find((call) => call.method === 'POST')
        ?.path.startsWith(`/api/items/${IDS.switchItem}/photos`),
    ).toBe(true);
    expect(await screen.findByText('Photo filed on Core switch.')).toBeInTheDocument();
  });
});

describe('FloorPlan', () => {
  it('offers an upload preset to the plan kind when the node has no plan', async () => {
    const api = renderSection({
      [FILES]: { status: HTTP_STATUS.OK, body: { attachments: [planPdf, notAPlan] } },
      [`POST /api/rooms/${IDS.room}/attachments`]: {
        status: HTTP_STATUS.CREATED,
        body: { attachment: plan },
      },
    });
    // A plan that is a PDF and a picture of another kind are both files, not floor plans.
    expect(await screen.findByText(/No floor plan yet/u)).toBeInTheDocument();
    const input = screen.getByLabelText('Choose a plan image');
    expect(input).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'ground.png', { type: 'image/png' })] },
    });
    const sheet = await screen.findByRole('form', { name: 'Add file' });
    expect(within(sheet).getByLabelText('Kind')).toHaveValue('plan');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Upload file' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    });
  });

  it('draws the node’s plan, and offers a choice once there is more than one', async () => {
    const second = planAttachment({ id: PLAN_IDS.second, title: 'First floor' });
    renderSection({
      [FILES]: { status: HTTP_STATUS.OK, body: { attachments: [plan, second, planPdf] } },
      [`GET /api/attachments/${PLAN_IDS.second}/pins`]: {
        status: HTTP_STATUS.OK,
        body: { pins: [] },
      },
    });
    const picker = await screen.findByLabelText('Plan');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Ground floor', 'First floor']);
    expect(screen.getByAltText('Floor plan: Ground floor')).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: PLAN_IDS.second } });
    expect(await screen.findByAltText('Floor plan: First floor')).toBeInTheDocument();
    expect(screen.queryByText(/No floor plan yet/u)).not.toBeInTheDocument();
  });

  it('reports files that could not be loaded instead of an empty state', async () => {
    renderSection({ [FILES]: { status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} } });
    expect(await screen.findByRole('alert')).toHaveTextContent('floor plan could not be loaded');
    expect(screen.queryByText(/No floor plan yet/u)).not.toBeInTheDocument();
  });
});
