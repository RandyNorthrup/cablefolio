// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { AxeBuilder } from '@axe-core/playwright';
import { expect } from './fixtures.ts';
import type { Locator, Page } from '@playwright/test';

// Page-level helpers shared by the journeys.

/** How far the pointer moves before a @dnd-kit drag starts (past its 6px threshold). */
const DRAG_ACTIVATE_PX = 10;
/** Steps in the final pointer move, so @dnd-kit sees the target droppable under it. */
const DRAG_STEPS = 8;
/** Halve a box dimension to reach its center. */
const HALF = 2;

/**
 * Drag one element onto another with the mouse — a device chip dropped into the
 * rack or a port patched onto another port. The pointer first nudges past the
 * drag-activation threshold, then lands on the target's center in several
 * steps, so @dnd-kit starts the drag and registers the drop. Pointer drag is
 * reliable on desktop Chromium; phone-width and WebKit journeys skip it
 * (component tests cover those), the way the plan drag journeys do.
 */
export async function dragElement(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const source = await from.boundingBox();
  const target = await to.boundingBox();
  expect(source).not.toBeNull();
  expect(target).not.toBeNull();
  const sx = (source?.x ?? 0) + (source?.width ?? 0) / HALF;
  const sy = (source?.y ?? 0) + (source?.height ?? 0) / HALF;
  const tx = (target?.x ?? 0) + (target?.width ?? 0) / HALF;
  const ty = (target?.y ?? 0) + (target?.height ?? 0) / HALF;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + DRAG_ACTIVATE_PX, sy + DRAG_ACTIVATE_PX);
  await page.mouse.move(tx, ty, { steps: DRAG_STEPS });
  await page.mouse.up();
}

/**
 * A row list by its name, whichever shape the viewport draws it in: the 44px
 * tappable rows on a phone, a table on a desktop. Both carry the same
 * accessible name, so a journey names the list rather than the layout.
 */
export function rowList(scope: Page | Locator, name: string | RegExp): Locator {
  return scope.getByRole('list', { name }).or(scope.getByRole('table', { name }));
}

/** The rows of such a list: its items, or the body rows of its table (never the header). */
export function rowsIn(list: Locator): Locator {
  return list.getByRole('listitem').or(list.locator('tbody tr'));
}

/**
 * One fact from a node header's card: the value beside the label a journey
 * names ("Height" → "12U"). The pairs are `<dt>`/`<dd>` inside a `<dl>`, and
 * neither role takes its name from its content, so the pair is found by the
 * label it shows and the value is read from the definition in it. Naming the
 * fact this way keeps a journey off the same words where they are repeated as
 * prose — the rack's height is also in its "Add a device here" button and in
 * the note under the elevation.
 */
export function headerFact(page: Page, label: string): Locator {
  return page
    .getByRole('main')
    .locator('dl > div')
    .filter({ has: page.getByText(label, { exact: true }) })
    .getByRole('definition');
}

/**
 * The panel a map opens for the node that was clicked: the editor frame's
 * inspector beside the drawing on a desktop, and the sheet it has always been
 * on a phone. Both name the node and lead to its page, so a journey asks for
 * the panel rather than for the shape it takes.
 */
export function mapPeek(page: Page, title: string): Locator {
  return page
    .getByRole('dialog', { name: title })
    .or(page.getByRole('complementary', { name: 'Selected device' }));
}

/** How long a page's length must hold before its sections count as landed. */
const SETTLED_MS = 500;

/**
 * Wait until a page's sections have landed. Each section reads its own data,
 * and one arriving above moves everything under it; Chromium keeps what is on
 * screen where it is as that happens, and WebKit has no such anchoring, so a
 * press there can start on a button and end on what slid into its place. A
 * person waits for the page to hold still, so a journey does too.
 */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(async (quietMs) => {
    const main = document.querySelector('main') ?? document.body;
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        observer.disconnect();
        resolve();
      };
      let timer = setTimeout(finish, quietMs);
      const observer = new ResizeObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(finish, quietMs);
      });
      observer.observe(main);
    });
  }, SETTLED_MS);
}

/**
 * Fail on any axe-core violation for the page as it stands. Entrance animations (a sheet fading in, a
 * toast rising) are let finish first: a color sampled at half opacity is
 * not the color anyone reads. The page is read from its top and put back
 * after: scrolled, a control half under the header that stays in view counts
 * as a target too small to press, when a finger only has to scroll it clear.
 */
export async function expectAccessible(page: Page): Promise<void> {
  const scrolledTo = await page.evaluate(() => {
    const { scrollY } = globalThis;
    globalThis.scrollTo({ top: 0, behavior: 'instant' });
    return scrollY;
  });
  // allSettled: an animation canceled by its element leaving rejects `finished`.
  await page.evaluate(async () => {
    await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
  });
  // A tooltip appears 400 ms after the pointer settles, so one can
  // fade in while axe reads the page and be sampled half transparent. Its
  // colors are the page's text and surface tokens swapped, the pair every
  // line of body text is already checked in, and it is hidden from screen
  // readers (its words reach them as the control's name or description).
  // axe leaves its one WCAG 2.2 rule, the size of a target, off unless asked.
  const results = await new AxeBuilder({ page })
    .options({ rules: { 'target-size': { enabled: true } } })
    .exclude('[role="tooltip"]')
    .analyze();
  expect(results.violations).toEqual([]);
  await page.evaluate((top) => {
    globalThis.scrollTo({ top, behavior: 'instant' });
  }, scrolledTo);
}

/** The lower bound, in CSS px, of a desktop viewport that carries a pointer drag reliably. */
const DESKTOP_MIN_WIDTH = 1024;

/** Why a pointer-drag journey is skipped off desktop Chromium (component tests cover the rest). */
export const DRAG_SKIP_REASON =
  'canvas drag is covered on desktop Chromium; component tests cover phones and the drag logic';

/** True on WebKit or a phone-width viewport, where synthetic pointer drag is unreliable. */
export function phoneOrWebkit(page: Page, browserName: string): boolean {
  return browserName === 'webkit' || (page.viewportSize()?.width ?? 0) < DESKTOP_MIN_WIDTH;
}

/** Open a section's inline add form, fill it, submit, and wait for it to close. */
export async function addViaSection(
  page: Page,
  button: string,
  fill: (form: ReturnType<Page['getByRole']>) => Promise<void>,
): Promise<void> {
  const trigger = page.getByRole('button', { name: button });
  // The write before this one may still be landing, and its refetch draws more
  // above the button (a first item brings the section's filters and table with
  // it), so the page is let settle before the button is scrolled to.
  await expect(trigger).toBeVisible();
  await settled(page);
  await trigger.scrollIntoViewIfNeeded();
  await expect(trigger).toBeInViewport();
  await trigger.click();
  const form = page.getByRole('form', { name: button });
  await expect(form).toBeVisible();
  await fill(form);
  await form.getByRole('button', { name: button }).click();
  await expect(form).toBeHidden();
}

/** From a device's page to its ports screen, by way of its Connections part. */
export async function openPorts(page: Page): Promise<void> {
  await openPart(page, 'Connections');
  await page.getByRole('main').getByRole('link', { name: 'Manage ports' }).click();
}

/**
 * Open a device's ports screen and reveal the editable port table, which the
 * faceplate-first ports view keeps behind an "Edit ports" toggle. Returns the
 * "Port map" table locator.
 */
export async function openPortsTable(page: Page): Promise<Locator> {
  await openPorts(page);
  await page.getByRole('button', { name: 'Edit ports' }).click();
  return page.getByRole('table', { name: 'Port map' });
}

/**
 * From the home page into a client: the Clients list, not the Recent changes
 * beneath it. The table draws a page of clients at a time and this one database
 * holds every journey every project has ever run, so the name goes into the
 * table's own filter first — which narrows the whole list, not the page — and
 * the link is still the link that must be there.
 */
export async function openClient(page: Page, clientName: string): Promise<void> {
  const main = page.getByRole('main');
  await main.getByRole('searchbox', { name: 'Find a client' }).fill(clientName);
  await main
    .getByRole('table', { name: 'Clients' })
    .getByRole('link', { name: clientName })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: clientName })).toBeVisible();
}

/**
 * A node page keeps its secondary actions (the page links, move, archive,
 * delete) behind the header's More button at every width: open it, unless it
 * is open already, and answer the panel the actions are in.
 */
export async function openMoreActions(page: Page): Promise<Locator> {
  const toggle = page.getByRole('main').getByRole('button', { name: 'More actions' });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  const panel = page.getByRole('main').getByRole('group', { name: 'More actions' });
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * The header's search box. A phone draws the search as a button that opens a
 * full-width box over the header; a wider screen shows the box all along.
 */
export async function headerSearch(page: Page): Promise<Locator> {
  const header = page.getByRole('banner');
  const toggle = header.getByRole('button', { name: 'Search', exact: true });
  if (await toggle.isVisible()) {
    await toggle.click();
  }
  const box = header.getByRole('searchbox', { name: 'Search' });
  await expect(box).toBeVisible();
  return box;
}

/** The parts a node's page is split into, by the word on each one's link. */
type PagePart =
  | 'Overview'
  | 'Devices'
  | 'Floor plan'
  | 'Network'
  | 'Connections'
  | 'Credentials'
  | 'Documents'
  | 'Photos & files'
  | 'Requests'
  | 'Work'
  | 'Reports'
  | 'History';

/**
 * Open a part of the node page on the screen, from the row of links under its
 * name. The links that do not fit a narrow screen are under the row's More.
 */
export async function openPart(page: Page, name: PagePart): Promise<void> {
  const parts = page.getByRole('navigation', { name: 'Parts of this page' });
  const link = parts.getByRole('link', { name, exact: true });
  // The row measures itself before it folds what does not fit under More.
  await expect(parts.locator('[aria-current="page"]')).toBeVisible();
  await settled(page);
  if (!(await link.isVisible())) {
    await parts.getByRole('button', { name: 'More' }).click();
  }
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
}

/** On a node page, open its History part and return the list of changes. */
export async function openHistory(page: Page): Promise<Locator> {
  await openPart(page, 'History');
  return page.getByRole('region', { name: 'History' });
}

export async function createClient(page: Page, clientName: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
  // The dashboard keeps its shape while it loads, but let the figures land all the same.
  await expect(page.getByRole('region', { name: 'Across every client' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await addViaSection(page, 'Add client', async (form) => {
    await form.getByLabel('Client name').fill(clientName);
  });
  await openClient(page, clientName);
  await expectAccessible(page);
}

/** Client → property → room through the real forms; ends on the room page. */
export async function createRoom(page: Page, clientName: string): Promise<void> {
  const main = page.getByRole('main');
  await createClient(page, clientName);
  await addViaSection(page, 'Add property', async (form) => {
    await form.getByLabel('Property name').fill('Clinic');
    await form.getByLabel('City').fill('Springfield');
  });
  await main.getByRole('link', { name: /Clinic/u }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
  await addViaSection(page, 'Add room', async (form) => {
    await form.getByLabel('Room name').fill('Server closet');
  });
  await main.getByRole('link', { name: 'Server closet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Server closet' })).toBeVisible();
  await expectAccessible(page);
}

/**
 * From the room `createRoom` made: open its property, Clinic, and keep it on
 * the device, as a technician does before walking into a plant room with no
 * signal. The offline journeys start from here.
 */
export async function keepClinicOffline(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Clinic', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Clinic' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep offline' }).click();
  await expect(page.getByText(`Kept offline ${await localDay(page)}`)).toBeVisible();
}

/**
 * A day as the page's own locale writes it, as shared/date-format.ts's
 * formatDay does: a stored 'YYYY-MM-DD' in UTC, where it is held, or, with none
 * given, today where the browser is.
 */
export async function localDay(page: Page, stored?: string): Promise<string> {
  return await page.evaluate(
    (day) =>
      day === null
        ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date())
        : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(
            new Date(`${day}T00:00:00Z`),
          ),
    stored ?? null,
  );
}

/**
 * A reading off a device's own clock ('2026-10-01T14:05') as the page's own
 * locale writes it, as formatClock does: at face value, in no reader's zone.
 */
export async function localClock(page: Page, reading: string): Promise<string> {
  return await page.evaluate(
    (text) =>
      new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
      }).format(new Date(`${text}Z`)),
    reading,
  );
}

/** From anywhere inside the Clinic property: back to it via the breadcrumb, then a new room. */
export async function addRoomToProperty(page: Page, name: string): Promise<void> {
  await followCrumb(page, 'Clinic');
  await addViaSection(page, 'Add room', async (form) => {
    await form.getByLabel('Room name').fill(name);
  });
}

const KEYBOARD_NUDGE_ATTEMPTS = 4;
const KEYBOARD_NUDGE_WAIT_MS = 1500;

/**
 * Move a keyboard drag one step until the target says the drag is over it.
 * A press that lands before dnd-kit has measured the droppables moves
 * nothing, so the step is repeated rather than asserted once.
 */
export async function nudgeUntilOver(
  page: Page,
  key: 'ArrowDown' | 'ArrowUp',
  target: Locator,
): Promise<void> {
  for (let attempt = 1; attempt < KEYBOARD_NUDGE_ATTEMPTS; attempt += 1) {
    await page.keyboard.press(key);
    if ((await target.getAttribute('data-over')) !== null) {
      return;
    }
    await page.waitForTimeout(KEYBOARD_NUDGE_WAIT_MS);
    if ((await target.getAttribute('data-over')) !== null) {
      return;
    }
  }
  await page.keyboard.press(key);
  await expect(target).toHaveAttribute('data-over');
}

/** In the current room: a rack of the given height, then its page. */
export async function openNewRack(page: Page, name: string, height: string): Promise<void> {
  await addViaSection(page, 'Add rack', async (form) => {
    await form.getByLabel('Rack name').fill(name);
    await form.getByLabel('Height').selectOption(height);
  });
  await page
    .getByRole('main')
    .getByRole('link', { name: new RegExp(name, 'u') })
    .click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** From a rack page, open a mounted device's own page by name. */
export async function openRackDevice(page: Page, name: string): Promise<void> {
  await rowList(page, 'Mounted devices')
    .getByRole('link', { name: new RegExp(name, 'u') })
    .click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** In the current rack: a 1U patch panel with the given port count (a preset). */
export async function addPatchPanel(page: Page, name: string, ports: string): Promise<void> {
  await addViaSection(page, 'Add device', async (form) => {
    await form.getByLabel('Type', { exact: true }).selectOption('patch_panel');
    await form.getByLabel('Name').fill(name);
    await form.getByRole('button', { name: ports, exact: true }).click();
    await form.getByLabel('Height (U)').selectOption('1');
  });
}

/** In the current rack: a 1U switch with the given port count. */
export async function addRackSwitch(page: Page, name: string, ports: string): Promise<void> {
  await addViaSection(page, 'Add device', async (form) => {
    await form.getByLabel('Type', { exact: true }).selectOption('switch');
    await form.getByLabel('Name').fill(name);
    await form.getByLabel('Port count', { exact: true }).selectOption(ports);
    await form.getByLabel('Height (U)').selectOption('1');
  });
}

/** How long one try at a crumb waits before the trail is read again. */
const CRUMB_CLICK_MS = 2000;

/**
 * Follow a crumb of the breadcrumb by its name. On a phone the crumbs between
 * "Clients" and the page's parent sit behind one "…", so when the crumb is not
 * shown the "…" is opened first and its link followed instead.
 */
export async function followCrumb(page: Page, name: string | RegExp): Promise<void> {
  const trail = page.getByRole('navigation', { name: 'Breadcrumb' });
  // Only a crumb on screen: the one in the trail, or in the "…" list.
  const crumb = trail.getByRole('link', { name }).filter({ visible: true });
  const more = trail.getByRole('button', { name: 'Show the whole trail' });
  // The page the crumb leads to, once there: the trail's last entry.
  const whole =
    typeof name === 'string'
      ? new RegExp(`^${name.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)}$`, 'u')
      : name;
  const arrived = trail.locator('[aria-current="page"]').filter({ hasText: whole });
  // Again until a click lands: the trail can change under the step (a move's
  // new path draws a shelf into it a moment later, and the crumb that was the
  // parent folds behind the "…", CI 3.3.0).
  await expect(async () => {
    // A click that navigated but reported a timeout (WebKit on a busy
    // machine, 2026-12-05) has already arrived: the crumb is now the current
    // page, not a link, and another try would wait for a link that is gone.
    if ((await arrived.count()) > 0) {
      return;
    }
    // To the middle of the window: on a page scrolled down (a sheet just
    // closed over a long form), Playwright's own scroll leaves the trail under
    // the sticky top bar, which then takes every click (CI, 3.3.0).
    await trail.evaluate((nav) => {
      nav.scrollIntoView({ block: 'center' });
    });
    if ((await crumb.count()) === 0 && (await more.getAttribute('aria-expanded')) !== 'true') {
      await more.click();
    }
    await crumb.first().click({ timeout: CRUMB_CLICK_MS });
  }).toPass();
}

/** Back to a room from anything inside it, via the breadcrumb. */
export async function backTo(page: Page, name: string): Promise<void> {
  await followCrumb(page, name);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** In the current room: an access point by name. */
export async function addAccessPoint(page: Page, name: string): Promise<void> {
  await addViaSection(page, 'Add device', async (form) => {
    await form.getByLabel('Type', { exact: true }).selectOption('access_point');
    await form.getByLabel('Name').fill(name);
  });
}

/** On AP Front's page: the open form of a link to Panel A over a cable, its landing not picked yet. */
export async function linkApToPanel(page: Page): Promise<Locator> {
  await openPart(page, 'Connections');
  await page.getByRole('button', { name: 'Add link' }).click();
  const form = page.getByRole('form', { name: 'Link' });
  await form
    .getByLabel('Link to')
    .selectOption({ label: 'Panel A · Server closet · Rack 1 · Ethernet cable' });
  return form;
}

/** A run from Panel A's port into the current room: its label, the port, and where it goes. */
export interface PanelRun {
  readonly label: string;
  readonly port: string;
  readonly length?: string;
  /** A "Goes to" option label, e.g. "Access point: AP Front (Office)"; absent for a run going nowhere yet. */
  readonly goesTo?: string;
}

/** In the current room: a run landed on a port of Panel A (in Rack 1). */
export async function addRunFromPanel(page: Page, run: PanelRun): Promise<void> {
  await addViaSection(page, 'Add cable run', async (form) => {
    await form.getByLabel('Label').fill(run.label);
    if (run.length !== undefined) {
      await form.getByLabel('Length', { exact: true }).fill(run.length);
    }
    await form.getByLabel('Comes from').selectOption({ label: 'Device: Panel A (Rack 1)' });
    await form.getByLabel('Lands on port').selectOption(run.port);
    if (run.goesTo !== undefined) {
      await form.getByLabel('Goes to').selectOption({ label: run.goesTo });
    }
  });
}

/**
 * The cabling stage the run and link journeys start from: a client with its
 * Clinic, a Server closet holding Rack 1 with the 24-port Panel A, and a
 * second room holding the access point "AP Front". Ends on that room's page.
 */
export async function closetPanelAndRoomAp(
  page: Page,
  clientName: string,
  room: string,
): Promise<void> {
  await createRoom(page, clientName);
  await openNewRack(page, 'Rack 1', '12');
  await addPatchPanel(page, 'Panel A', '24');
  await addRoomToProperty(page, room);
  await page.getByRole('main').getByRole('link', { name: room }).click();
  await addAccessPoint(page, 'AP Front');
}
