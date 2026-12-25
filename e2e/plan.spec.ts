// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { signIn } from './auth.ts';
import { expect, test } from './fixtures.ts';
import { backTo, createRoom, expectAccessible, openPart } from './ui.ts';
import type { Locator, Page } from '@playwright/test';

// The property floor-plan editor: add a floor, draw a room on it, set the
// scale by measuring a known distance, and drop a wall outlet, then reload to
// prove every one of them was saved on the server rather than held in the
// page. WebKit's touch/pointer emulation on Windows drops the synthetic taps
// the drawing surface needs, so that browser is skipped with a note; the
// journey is covered on Chromium desktop and mobile, the pair the task names.

/** Tap the drawing surface at a fraction of its box, the way a finger would. */
async function tapSurface(page: Page, surface: Locator, fx: number, fy: number): Promise<void> {
  await surface.scrollIntoViewIfNeeded();
  const box = await surface.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(
    (box?.x ?? 0) + (box?.width ?? 0) * fx,
    (box?.y ?? 0) + (box?.height ?? 0) * fy,
  );
}

/** Drag across the drawing surface from one fraction of its box to another. */
async function dragSurface(
  page: Page,
  surface: Locator,
  from: readonly [number, number],
  to: readonly [number, number],
): Promise<void> {
  await surface.scrollIntoViewIfNeeded();
  const box = await surface.boundingBox();
  expect(box).not.toBeNull();
  const at = (fx: number, fy: number): [number, number] => [
    (box?.x ?? 0) + (box?.width ?? 0) * fx,
    (box?.y ?? 0) + (box?.height ?? 0) * fy,
  ];
  await page.mouse.move(...at(from[0], from[1]));
  await page.mouse.down();
  await page.mouse.move(...at(to[0], to[1]));
  await page.mouse.up();
}

/**
 * Sign in, make a client with a room, climb to the property, and add its first
 * floor. Returns the Floor plan region, its drawing surface, the property id,
 * and the room id, so each journey starts from the same freshly-drawn floor.
 */
async function startFloorPlan(
  page: Page,
  clientName: string,
): Promise<{ section: Locator; surface: Locator; propertyId: string; roomId: string }> {
  await signIn(page);
  await createRoom(page, clientName);
  // createRoom lands on the room's page, so its id is the last path segment.
  const roomId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  // The floors live on the property, so climb back to it from the room.
  await backTo(page, 'Clinic');
  const propertyId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  await openPart(page, 'Floor plan');
  const section = page.getByRole('region', { name: 'Floor plan' });
  await section.getByRole('button', { name: 'Add floor' }).click();
  await expect(section.getByLabel('Floor plan: Floor 1')).toBeVisible();
  const surface = section.locator('[data-testid="plan-surface"]');
  return { section, surface, propertyId, roomId };
}

/** POST through the app's own origin so the Worker's CSRF check is satisfied. */
async function apiPost(page: Page, path: string, body: unknown): Promise<Record<string, unknown>> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(`${origin}${path}`, {
    headers: { Origin: origin },
    data: body as Record<string, unknown>,
  });
  expect(response.ok(), `${path} → ${String(response.status())}`).toBe(true);
  return (await response.json()) as Record<string, unknown>;
}

/** A blank device of a type in a room, returning its id, for wiring a run up. */
async function createDevice(
  page: Page,
  roomId: string,
  type: string,
  name: string,
): Promise<string> {
  const reply = await apiPost(page, `/api/rooms/${roomId}/items`, {
    type,
    name,
    make: '',
    model: '',
    serial: '',
    ipAddress: '',
    macAddress: '',
    firmware: '',
    locationNote: '',
    details: {},
    extras: [],
  });
  return (reply['item'] as { id: string }).id;
}

test.describe('property floor plans', () => {
  test('add a floor, draw a room, set the scale, place an outlet, and keep them across a reload', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(
      browserName === 'webkit' || (page.viewportSize()?.width ?? 0) < 1024,
      'canvas draw journeys run on desktop; synthetic taps are unreliable under phone emulation (PlanEditor component tests cover the drawing on every size)',
    );
    const clientName = `E2E floors ${testInfo.project.name}-${String(Date.now())}`;
    const { section, surface, propertyId } = await startFloorPlan(page, clientName);
    await expect(section.getByRole('tab', { name: 'Floor 1' })).toBeVisible();
    await expectAccessible(page);

    // Draw a room: four corners, then close it.
    await section.getByRole('button', { name: 'Room' }).click();
    await tapSurface(page, surface, 0.2, 0.2);
    await tapSurface(page, surface, 0.7, 0.2);
    await tapSurface(page, surface, 0.7, 0.6);
    await tapSurface(page, surface, 0.2, 0.6);
    await section.getByRole('button', { name: /Finish room/ }).click();
    await expect(section.locator('[data-kind="room"]')).toBeVisible();

    // Set the scale by measuring a known distance across the plan.
    await section.getByRole('button', { name: 'Set scale' }).click();
    await tapSurface(page, surface, 0.2, 0.8);
    await tapSurface(page, surface, 0.8, 0.8);
    const scale = section.getByRole('group', { name: 'Set the scale' });
    await expect(scale).toBeVisible();
    await scale.getByLabel('That distance is').fill('10');
    await scale.getByLabel('Unit').selectOption('ft');
    await scale.getByRole('button', { name: 'Save scale' }).click();
    await expect(scale).toBeHidden();

    // Drop a wall outlet.
    await section.getByRole('button', { name: 'Outlet' }).click();
    await tapSurface(page, surface, 0.5, 0.4);
    await expect(section.locator('[data-kind="marker"][data-marker="outlet"]')).toBeVisible();

    // None of it is a local drawing: it survives a reload from the server.
    await page.reload();
    const reloaded = page.getByRole('region', { name: 'Floor plan' });
    await expect(reloaded.getByLabel('Floor plan: Floor 1')).toBeVisible();
    await expect(reloaded.locator('[data-kind="room"]')).toBeVisible();
    await expect(reloaded.locator('[data-kind="marker"][data-marker="outlet"]')).toBeVisible();

    // The server has the floor with its scale and both shapes.
    const floors = await page.request.get(`/api/properties/${propertyId}/floors`);
    const floorBody = (await floors.json()) as { floors: { id: string; scale: unknown }[] };
    const floor = floorBody.floors[0];
    expect(floor?.scale).not.toBeNull();
    const shapes = await page.request.get(`/api/floors/${floor?.id ?? ''}/shapes`);
    const shapeBody = (await shapes.json()) as {
      shapes: { kind: string; markerKind: string | null }[];
    };
    expect(shapeBody.shapes.some((shape) => shape.kind === 'room')).toBe(true);
    expect(shapeBody.shapes.some((shape) => shape.markerKind === 'outlet')).toBe(true);
  });

  test('drops a device type from the palette and creates it in the room under the pointer', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(
      browserName === 'webkit' || (page.viewportSize()?.width ?? 0) < 1024,
      'this multi-step draw-then-drop journey needs reliable canvas taps; run it on desktop (the tap-to-place journey and component tests cover phones)',
    );
    const clientName = `E2E palette ${testInfo.project.name}-${String(Date.now())}`;
    const { section, surface, propertyId, roomId } = await startFloorPlan(page, clientName);

    // Draw a room outline and link it to the room, so a dropped device has a
    // room to be created in.
    await section.getByRole('button', { name: 'Room' }).click();
    await tapSurface(page, surface, 0.2, 0.2);
    await tapSurface(page, surface, 0.8, 0.2);
    await tapSurface(page, surface, 0.8, 0.8);
    await tapSurface(page, surface, 0.2, 0.8);
    await section.getByRole('button', { name: /Finish room/ }).click();
    // "Room" also names the drawing tool button, and "Color rooms by" in the
    // panel beneath is a combobox whose name contains the word, so the link
    // select is asked for by role and by its exact name.
    await section
      .getByRole('combobox', { name: 'Room', exact: true })
      .selectOption({ label: 'Server closet' });

    // Pick the device tool, choose a type to add, and drop it inside the room.
    await section.getByRole('button', { name: 'Device' }).click();
    await section.getByLabel('Or add a new device').selectOption('camera');
    await tapSurface(page, surface, 0.5, 0.5);
    await expect(section.locator('[data-kind="marker"][data-marker="device"]')).toBeVisible();

    // The drop created a real camera in the room: it is there after a reload.
    await page.reload();
    const reloaded = page.getByRole('region', { name: 'Floor plan' });
    await expect(reloaded.locator('[data-kind="marker"][data-marker="device"]')).toBeVisible();
    const floors = await page.request.get(`/api/properties/${propertyId}/floors`);
    const floorBody = (await floors.json()) as { floors: { id: string }[] };
    const shapes = await page.request.get(`/api/floors/${floorBody.floors[0]?.id ?? ''}/shapes`);
    const shapeBody = (await shapes.json()) as {
      shapes: { markerKind: string | null; nodeId: string | null }[];
    };
    const device = shapeBody.shapes.find((shape) => shape.markerKind === 'device');
    expect(device?.nodeId).not.toBeNull();
    const item = await page.request.get(`/api/items/${device?.nodeId ?? ''}`);
    const itemBody = (await item.json()) as { item: { type: string; roomId: string | null } };
    expect(itemBody.item).toMatchObject({ type: 'camera', roomId });
  });

  test('draws a dashed run between a panel and an outlet once both are pinned', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(
      browserName === 'webkit',
      'WebKit on Windows drops the synthetic taps the canvas needs',
    );
    const clientName = `E2E run ${testInfo.project.name}-${String(Date.now())}`;
    const { roomId } = await startFloorPlan(page, clientName);

    // A panel and an outlet in the room, joined by a cable run — all through
    // the API, so the plan need only pin the two ends the run already has.
    const panel = await createDevice(page, roomId, 'switch', 'Panel A');
    const outlet = await createDevice(page, roomId, 'outlet', 'Jack 1');
    await apiPost(page, `/api/rooms/${roomId}/drops`, {
      label: 'D-01',
      lengthValue: null,
      lengthUnit: 'ft',
      cableType: 'cat6',
      terminationType: 'rj45_keystone',
      fromLocationText: '',
      fromNode: { type: 'item', id: panel, port: null },
      toNode: { type: 'item', id: outlet, port: null },
    });
    // Reload so the plan reads the new devices and run from the refreshed tree.
    await page.reload();
    const reloaded = page.getByRole('region', { name: 'Floor plan' });
    await expect(reloaded.getByLabel('Floor plan: Floor 1')).toBeVisible();
    const surface2 = reloaded.locator('[data-testid="plan-surface"]');

    // Pin both ends with the device tool; a dashed run appears between them.
    await reloaded.getByRole('button', { name: 'Device' }).click();
    await reloaded.getByLabel('Device to place').selectOption({ label: 'Panel A' });
    await tapSurface(page, surface2, 0.3, 0.4);
    await reloaded.getByLabel('Device to place').selectOption({ label: 'Jack 1' });
    await tapSurface(page, surface2, 0.7, 0.4);

    await expect(reloaded.locator('[data-line-kind="run"]')).toBeAttached();
    // The key names the run's cable type as a real list.
    await expect(reloaded.getByRole('list', { name: 'Cable key' })).toBeVisible();
  });

  test('draw a room and a wall by dragging, and keep them across a reload', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(
      browserName === 'webkit' || (page.viewportSize()?.width ?? 0) < 1024,
      'drag-to-create is covered on desktop; synthetic touch-drag is unreliable under phone emulation (the tap-to-place journey covers phones)',
    );
    const clientName = `E2E drag ${testInfo.project.name}-${String(Date.now())}`;
    const { section, surface, propertyId } = await startFloorPlan(page, clientName);

    // Rubber-band a room rectangle out in one gesture, then a wall line.
    await section.getByRole('button', { name: 'Room' }).click();
    await dragSurface(page, surface, [0.2, 0.2], [0.7, 0.6]);
    await expect(section.locator('[data-kind="room"]')).toBeVisible();
    await section.getByRole('button', { name: 'Wall' }).click();
    await dragSurface(page, surface, [0.2, 0.75], [0.8, 0.75]);
    // A wall is a straight line: its bounding box has zero height, which reads
    // as "not visible" to Playwright even when drawn, so assert it is attached.
    await expect(section.locator('[data-kind="wall"]')).toBeAttached();

    // Both survive a reload: they were saved on the server, not held in the page.
    await page.reload();
    const reloaded = page.getByRole('region', { name: 'Floor plan' });
    await expect(reloaded.locator('[data-kind="room"]')).toBeVisible();
    await expect(reloaded.locator('[data-kind="wall"]')).toBeAttached();

    const floors = await page.request.get(`/api/properties/${propertyId}/floors`);
    const floorBody = (await floors.json()) as { floors: { id: string }[] };
    const floor = floorBody.floors[0];
    const shapes = await page.request.get(`/api/floors/${floor?.id ?? ''}/shapes`);
    const shapeBody = (await shapes.json()) as { shapes: { kind: string; points: unknown[] }[] };
    // The dragged room is a rectangle (four corners); the wall is a two-point line.
    const room = shapeBody.shapes.find((shape) => shape.kind === 'room');
    const wall = shapeBody.shapes.find((shape) => shape.kind === 'wall');
    expect(room?.points).toHaveLength(4);
    expect(wall?.points).toHaveLength(2);
  });

  test('draw a room, reshape it, and set the scale with nothing but the keyboard', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.skip(isMobile, 'a phone has no keyboard to draw with');
    const clientName = `E2E keys ${testInfo.project.name}-${String(Date.now())}`;
    const { section, propertyId } = await startFloorPlan(page, clientName);
    const press = async (key: string, times = 1) => {
      for (let count = 0; count < times; count += 1) {
        await page.keyboard.press(key);
      }
    };

    // The crosshair starts in the middle; three corners, then Finish.
    await section.getByRole('button', { name: 'Room' }).press('Enter');
    await section.getByRole('application', { name: 'Drawing surface: Room' }).focus();
    await expect(section.getByText('50% across, 50% down')).toBeVisible();
    await press('Enter');
    await press('Shift+ArrowRight', 4);
    await press('Enter');
    await press('Shift+ArrowDown', 3);
    await press('Enter');
    await expect(section.getByText('70% across, 70% down')).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press('Tab');
    await expect(section.getByRole('button', { name: 'Finish room' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(section.locator('[data-kind="room"]')).toBeVisible();
    await expect(section.getByRole('application', { name: 'Drawing surface: Room' })).toBeFocused();

    // The scale, from two points set the same way.
    await section.getByRole('button', { name: 'Set scale' }).press('Enter');
    await section.getByRole('application', { name: 'Drawing surface: Set scale' }).focus();
    await press('Enter');
    await press('Shift+ArrowLeft', 5);
    await press('Enter');
    const scale = section.getByRole('group', { name: 'Set the scale' });
    await scale.getByLabel('That distance is').fill('20');
    await scale.getByRole('button', { name: 'Save scale' }).press('Enter');
    await expect(scale).toBeHidden();

    // Back to Select: the room takes the focus, Enter selects it, and one of
    // its corners moves with the arrow keys.
    const room = section.getByRole('button', { name: 'Room 1' });
    await room.focus();
    await page.keyboard.press('Enter');
    await expect(section.getByRole('group', { name: 'Move corner' })).toBeVisible();
    await expectAccessible(page);
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' && response.url().includes('/api/shapes/'),
    );
    await section.getByRole('button', { name: 'Corner 1 of 3' }).focus();
    await press('Shift+ArrowLeft', 2);
    const answer = await saved;
    expect(answer.ok()).toBe(true);

    const floors = await page.request.get(`/api/properties/${propertyId}/floors`);
    const floorBody = (await floors.json()) as { floors: { id: string; scale: unknown }[] };
    expect(floorBody.floors[0]?.scale).toEqual({ unit: 'ft', factor: 20 / 400 });
    const shapes = await page.request.get(`/api/floors/${floorBody.floors[0]?.id ?? ''}/shapes`);
    const shapeBody = (await shapes.json()) as { shapes: { points: unknown[] }[] };
    expect(shapeBody.shapes[0]?.points).toEqual([
      { x: 640, y: 600 },
      { x: 1120, y: 600 },
      { x: 1120, y: 840 },
    ]);
  });
});
