// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { mediumLegend, TOPOLOGY_FIT_MAX } from '../../shared/topology.ts';
import { CABLE_TYPE_HEX } from '../../shared/wiring-colors.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import { fakeApi, heldAnswer } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  client,
  clientPath,
  connection,
  drop,
  IDS,
  property,
  tree,
  vlans,
} from '../test-utils/fixtures.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';

/** Routes whose one link travels over the cat6 run, so a wiring map has a color to key. */
function wiringRoutes() {
  return {
    ...routes(),
    [`GET /api/clients/${IDS.client}/connections`]: {
      status: HTTP_STATUS.OK,
      body: { connections: [{ ...connection, dropId: drop.id }] },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete document.documentElement.dataset['theme'];
});

function routes() {
  return {
    ...baseRoutes(),
    [`GET /api/clients/${IDS.client}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties: [property], path: clientPath },
    },
  };
}

/** The fixture client with a second, empty property, so there is a property to choose. */
function twoPropertyRoutes() {
  const branch = { ...property, id: '22222222-2222-4222-8222-222222222223', name: 'Branch' };
  return {
    ...routes(),
    [`GET /api/clients/${IDS.client}/tree`]: {
      status: HTTP_STATUS.OK,
      body: { ...tree, properties: [...tree.properties, { property: branch, rooms: [] }] },
    },
  };
}

/** Open one of the map tools' menus and hand back the panel behind its button. */
function openMenu(button: string, panel = button): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: button }));
  return screen.getByRole('group', { name: panel });
}

/** Choose a format from the Download menu, once the map is drawn. */
async function chooseDownload(format: string): Promise<void> {
  await screen.findByRole('group', { name: /Topology of Acme Dental/u });
  const menu = openMenu('Download', 'Download the map');
  fireEvent.click(within(menu).getByRole('button', { name: format }));
}

/**
 * Measure the map's frame at `width`, and the height the screen leaves it
 * (the empty ruler the page reads it from) at `height`. jsdom has no
 * ResizeObserver and no layout, so the page hears exactly these.
 */
function stubFrame(width: number, height: number): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly report: (entries: { contentRect: { width: number } }[]) => void;
      constructor(report: (entries: { contentRect: { width: number } }[]) => void) {
        this.report = report;
      }
      observe(node: Element): void {
        const ruler = node.childElementCount === 0 && node.getAttribute('aria-hidden') === 'true';
        this.report([{ contentRect: { width: ruler ? height : width } }]);
      }
      disconnect(): void {
        /* nothing to stop */
      }
    },
  );
}

/** The fixture map's own size, read off a page drawn with no frame measured. */
async function drawingSize(): Promise<{ width: number; height: number }> {
  fakeApi(routes());
  const { unmount } = render(<App initialPath={`/clients/${IDS.client}/topology`} />);
  const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
  const size = {
    width: Number(map.getAttribute('width')),
    height: Number(map.getAttribute('height')),
  };
  unmount();
  return size;
}

/** "#2457d6" as the browser reads an inline style back: "rgb(36, 87, 214)". */
function asRgb(hex: string): string {
  const HEX_BASE = 16;
  const bytes = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), HEX_BASE));
  return `rgb(${bytes.join(', ')})`;
}

/** Take the map away as `format`, and catch the file it saves. */
async function download(format: string): Promise<{ anchor: HTMLAnchorElement; blobs: Blob[] }> {
  fakeApi(routes());
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(vi.fn());
  const blobs: Blob[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    blobs.push(blob as Blob);
    return 'blob:map';
  });
  render(<App initialPath={`/clients/${IDS.client}/topology`} />);
  await chooseDownload(format);
  await waitFor(() => {
    expect(click).toHaveBeenCalledTimes(1);
  });
  return { anchor: click.mock.contexts[0] as HTMLAnchorElement, blobs };
}

describe('TopologyPage', () => {
  beforeEach(() => {
    // jsdom has no object URLs; the download path only needs them to exist.
    URL.createObjectURL = vi.fn(() => 'blob:map');
    URL.revokeObjectURL = vi.fn();
  });

  it('draws the map as the page canvas, with its tools above it and the key beneath', async () => {
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const canvas = await screen.findByRole('region', { name: 'Topology map' });
    expect(
      within(canvas).getByRole('group', { name: /Topology of Acme Dental/u }),
    ).toBeInTheDocument();
    const tools = screen.getByRole('group', { name: 'Map tools' });
    expect(within(tools).getByRole('group', { name: 'View' })).toBeInTheDocument();
    for (const name of ['Rooms', 'Links', 'Runs', 'Layout', 'Saved views', 'Download']) {
      expect(within(tools).getByRole('button', { name })).toBeInTheDocument();
    }
    expect(tools.compareDocumentPosition(canvas)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const panel = screen.getByRole('region', { name: 'Map key' });
    expect(within(panel).getByRole('list', { name: 'Legend' })).toBeInTheDocument();
    expect(canvas.compareDocumentPosition(panel)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('draws the map once its links are there, not first without them', async () => {
    const links = heldAnswer({ connections: [connection] });
    fakeApi({ ...routes(), [`GET /api/clients/${IDS.client}/connections`]: links.handler });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    expect(await screen.findByText('Loading map…')).toBeInTheDocument();
    // Whatever else the page reads has answered by the time this one has.
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
    });
    expect(screen.queryByRole('group', { name: /Topology of/u })).not.toBeInTheDocument();
    links.release();
    expect(await screen.findByText(/3 devices, 1 link/u)).toBeInTheDocument();
  });

  it('says so and offers another try when the map could not be read', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/tree`]: {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'Internal Server Error' },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the map.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('draws the map and its key in both themes, from one table', async () => {
    for (const theme of ['light', 'dark'] as const) {
      document.documentElement.dataset['theme'] = theme;
      fakeApi(routes());
      const { unmount } = render(<App initialPath={`/clients/${IDS.client}/topology`} />);
      const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
      // The map's own chrome names a token, so the page's theme reaches it;
      // the light value stays as the fallback for the file a person downloads.
      expect(map.innerHTML).toContain('var(--map-bg, #ffffff)');
      expect(map.innerHTML).not.toContain('"#ffffff"');
      // The key names the media this map draws and no others, each colored from
      // the one table the lines are drawn from rather than from a literal in
      // the page's stylesheet.
      const key = screen.getByRole('list', { name: 'Legend' });
      const swatches = key.querySelectorAll('[aria-hidden="true"]');
      const drawn = mediumLegend().filter((row) => row.medium === connection.medium);
      expect(drawn).toHaveLength(1);
      expect(swatches).toHaveLength(drawn.length);
      for (const [at, row] of drawn.entries()) {
        const swatch = swatches[at];
        expect(swatch).toBeInstanceOf(HTMLElement);
        expect((swatch as HTMLElement).style.borderTopColor).toBe(asRgb(row.color));
      }
      unmount();
    }
  });

  it('offers the four pictures as one segmented control, exactly one on', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans } },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const chooser = screen.getByRole('group', { name: 'View' });
    const pressed = () =>
      within(chooser)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-pressed') === 'true')
        .map((button) => button.textContent);
    expect(
      within(chooser)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Topology', 'Wiring', 'Signal flow', 'Layer 3']);
    expect(pressed()).toEqual(['Topology']);
    // Each picture replaces the last: choosing one never leaves two on.
    for (const label of ['Wiring', 'Signal flow', 'Layer 3', 'Topology']) {
      fireEvent.click(within(chooser).getByRole('button', { name: label }));
      expect(pressed()).toEqual([label]);
    }
    // The switches that change how a picture is drawn are their own group.
    const options = openMenu('Layout', 'Map options');
    expect(
      within(options).getByRole('checkbox', { name: 'Pass through patch panels' }),
    ).toBeInTheDocument();
    expect(within(options).getByRole('button', { name: 'Reset layout' })).toBeInTheDocument();
    // …and the saved views are theirs.
    expect(within(openMenu('Saved views')).getByLabelText('Name this view')).toBeInTheDocument();
  });

  it('draws the map without its patch panels from the Layout menu, and says so in a pill', async () => {
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    expect(within(map).getByRole('link', { name: /^Panel A(?: |$)/u })).toBeInTheDocument();
    const options = openMenu('Layout', 'Map options');
    const passthrough = within(options).getByRole('checkbox', {
      name: 'Pass through patch panels',
    });
    expect(passthrough).not.toBeChecked();
    expect(passthrough).toHaveAccessibleDescription(
      'Draws each run behind a patch panel as one link, its lengths added up.',
    );
    fireEvent.click(passthrough);
    expect(passthrough).toBeChecked();
    const without = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    expect(within(without).queryByRole('link', { name: /^Panel A(?: |$)/u })).toBeNull();
    expect(screen.getByRole('group', { name: 'Active filters' })).toHaveTextContent(
      'Pass through patch panels',
    );
    // Nothing has been moved, so there is no layout to go back to.
    expect(within(options).getByRole('button', { name: 'Reset layout' })).toBeDisabled();
  });

  it('tells how to arrange the map under Layout, except on Layer 3, where nothing is dragged', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans } },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const options = openMenu('Layout', 'Map options');
    expect(options).toHaveTextContent('Leave a filter empty to draw everything of its kind.');
    expect(options).toHaveTextContent('Drag a device to arrange the map');
    expect(
      within(options).getByRole('link', { name: 'More in the user guide' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Layer 3' }));
    expect(options).toHaveTextContent('Leave a filter empty to draw everything of its kind.');
    expect(options).not.toHaveTextContent('Drag a device to arrange the map');
  });

  it('narrows the map to the rooms checked, and counts them on the Rooms button', async () => {
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    expect(within(map).getByRole('link', { name: /^Core switch(?: |$)/u })).toBeInTheDocument();
    const rooms = openMenu('Rooms');
    // A room inside another is named by the way to it.
    expect(
      within(rooms)
        .getAllByRole('checkbox')
        .map((box) => box.closest('label')?.textContent),
    ).toEqual(['Server closet', 'Server closet › Under the desk']);
    fireEvent.click(within(rooms).getByRole('checkbox', { name: /Under the desk$/u }));
    const narrowed = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    expect(within(narrowed).getByRole('link', { name: /^AP Lobby(?: |$)/u })).toBeInTheDocument();
    expect(within(narrowed).queryByRole('link', { name: /^Core switch(?: |$)/u })).toBeNull();
    expect(screen.getByRole('button', { name: /^Rooms/u })).toHaveTextContent(/^Rooms1$/u);
    // Unchecked, every room is drawn again and the button drops its count.
    fireEvent.click(within(rooms).getByRole('checkbox', { name: /Under the desk$/u }));
    expect(
      within(screen.getByRole('group', { name: /Topology of Acme Dental/u })).getByRole('link', {
        name: /^Core switch(?: |$)/u,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rooms' })).toHaveTextContent(/^Rooms$/u);
  });

  it('narrows the map to the kinds of link checked, and says what that leaves out', async () => {
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const links = openMenu('Links');
    fireEvent.click(within(links).getByRole('checkbox', { name: 'Fiber' }));
    // The one link is an Ethernet cable, so a map of fiber draws none.
    expect(screen.getByText(/3 devices, 0 links; 1 link is left out/u)).toBeInTheDocument();
    fireEvent.click(within(links).getByRole('checkbox', { name: 'Ethernet cable' }));
    expect(screen.getByRole('button', { name: /^Links/u })).toHaveTextContent(/^Links2$/u);
    expect(screen.getByText(/3 devices, 1 link/u)).toBeInTheDocument();
    expect(screen.queryByText(/left out by the filters/u)).not.toBeInTheDocument();
  });

  it('offers a property to narrow to only when the client has more than one', async () => {
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    expect(screen.queryByLabelText('Show')).not.toBeInTheDocument();
  });

  it('says so in a line when a map has no links to key', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.OK,
        body: { connections: [] },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const key = screen.getByRole('list', { name: 'Legend' });
    expect(within(key).getAllByRole('listitem')).toHaveLength(1);
    expect(key).toHaveTextContent('No links to key yet');
    // Not one row per medium the product knows.
    for (const row of mediumLegend()) {
      expect(key).not.toHaveTextContent(row.label);
    }
  });

  it('draws the client map as an image with counts, and narrows to a property', async () => {
    fakeApi(twoPropertyRoutes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Topology map' }),
    ).toBeInTheDocument();
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    expect(screen.getByText(/3 devices, 1 link/u)).toBeInTheDocument();
    expect(within(map).getByRole('link', { name: /^Core switch(?: |$)/u })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    // The key names the one medium drawn, not every medium the product knows.
    const key = screen.getByRole('list', { name: 'Legend' });
    expect(key).toHaveTextContent('Ethernet cable');
    expect(key).not.toHaveTextContent('Mesh (wireless)');

    const show = screen.getByLabelText('Show');
    expect(
      within(show)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Every property', 'Clinic', 'Branch']);
    fireEvent.change(show, { target: { value: IDS.property } });
    expect(
      screen.getByRole('group', { name: /Topology of Acme Dental · Clinic/u }),
    ).toBeInTheDocument();
  });

  it('peeks at a device on hover and opens its panel on a click, staying on the map', async () => {
    const api = fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const node = within(map).getByRole('link', { name: /^Core switch(?: |$)/u });
    // The pointer over a node shows its facts at a glance.
    fireEvent.mouseOver(node);
    const tip = screen.getByRole('tooltip');
    // The kind line, then where it sits: the order every surface shows.
    expect(tip).toHaveTextContent('Core switch');
    expect(tip).toHaveTextContent('Switch');
    expect(tip).toHaveTextContent('Rack 1');
    expect(tip).toHaveTextContent('10.0.0.2');
    fireEvent.mouseOut(node);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    // A click opens the panel here rather than leaving for the device page.
    fireEvent.click(node);
    const panel = await screen.findByRole('dialog', { name: 'Core switch' });
    expect(within(panel).getByText('IP address').nextElementSibling).toHaveTextContent('10.0.0.2');
    expect(within(panel).getByText('Ports').nextElementSibling).toHaveTextContent('1 of 24 in use');
    expect(within(panel).getByRole('link', { name: 'Open device' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    expect(api.calls.some((call) => call.path === `/api/items/${IDS.switchItem}`)).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    // A click that lands off any node opens nothing.
    fireEvent.click(map);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('arranges the map by dragging a device, keeps the place, and resets it', async () => {
    const api = fakeApi({
      ...routes(),
      [`POST /api/clients/${IDS.client}/views`]: {
        status: HTTP_STATUS.CREATED,
        body: { view: {} },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const surface = map.parentElement;
    if (surface === null) {
      throw new Error('the map has no surface to measure');
    }
    // jsdom measures nothing; the drawing is shown at its own size, so one
    // pixel is one drawing unit and a drag of 200 moves the device by 200.
    const drawn = Number(map.getAttribute('width'));
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, drawn, Number(map.getAttribute('height'))),
    );
    const node = within(map).getByRole('link', { name: /^Core switch(?: |$)/u });
    const before = Number(node.querySelector('rect')?.getAttribute('x'));

    fireEvent.pointerDown(node, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 400 });
    fireEvent.pointerUp(window, { clientX: 300, clientY: 400 });

    // The device is drawn where it was let go of, and the map says so.
    const arranged = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    const moved = within(arranged).getByRole('link', { name: /^Core switch(?: |$)/u });
    expect(Number(moved.querySelector('rect')?.getAttribute('x'))).toBe(before + 200);
    expect(screen.getByText('Arranged by hand: 1 device')).toBeInTheDocument();

    // The arrangement travels with a saved view.
    const views = openMenu('Saved views');
    fireEvent.change(within(views).getByLabelText('Name this view'), {
      target: { value: 'Arranged' },
    });
    fireEvent.click(within(views).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(
        api.calls.some(
          (call) =>
            call.method === 'POST' &&
            Object.keys((call.body as { positions?: object }).positions ?? {}).length === 1,
        ),
      ).toBe(true);
    });

    // Reset layout puts every device back where the layout drew it.
    fireEvent.click(
      within(openMenu('Layout', 'Map options')).getByRole('button', { name: 'Reset layout' }),
    );
    const reset = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    expect(
      Number(
        within(reset)
          .getByRole('link', { name: /^Core switch(?: |$)/u })
          .querySelector('rect')
          ?.getAttribute('x'),
      ),
    ).toBe(before);
    expect(screen.queryByText(/Arranged by hand/u)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset layout' })).toBeDisabled();
  });

  it('fits the whole map to its frame however narrow, offers it at actual size, and still drags true', async () => {
    // A frame far narrower than the drawing: "Fit" draws the whole map the
    // frame's width, rather than stopping at a readable size and leaving it cut
    // off at both sides.
    const FRAME = 100;
    /** A link’s words drop under 7px below this: a map that fits here is small, and whole. */
    const READABLE_SCALE = 0.7;
    stubFrame(FRAME, 5000);
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const surface = map.parentElement;
    if (surface === null) {
      throw new Error('the map has no surface to measure');
    }
    const width = Number(map.getAttribute('width'));
    const height = Number(map.getAttribute('height'));
    const scale = FRAME / width;
    expect(scale).toBeLessThan(READABLE_SCALE);
    expect(Number.parseFloat(surface.style.width)).toBeCloseTo(FRAME);
    expect(Number.parseFloat(surface.style.height)).toBeCloseTo(height * scale);
    const size = screen.getByRole('group', { name: 'Map size' });
    expect(within(size).getByRole('button', { name: 'Fit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // A drag on the fitted map moves the device by the drawing units the
    // pointer covered, not by its pixels.
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, width * scale, height * scale),
    );
    const node = within(map).getByRole('link', { name: /^Core switch(?: |$)/u });
    const before = Number(node.querySelector('rect')?.getAttribute('x'));
    fireEvent.pointerDown(node, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 15, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 15, clientY: 10 });
    const arranged = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    const moved = within(arranged).getByRole('link', { name: /^Core switch(?: |$)/u });
    expect(Number(moved.querySelector('rect')?.getAttribute('x'))).toBeCloseTo(before + 5 / scale);

    // At actual size the drawing is its own width again (grown by the drag).
    fireEvent.click(within(size).getByRole('button', { name: 'Actual size' }));
    const grown = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    expect(grown.parentElement?.style.width).toBe(`${grown.getAttribute('width') ?? ''}px`);
  });

  it('opens a map its frame scrolls, at actual size, on the head of its hierarchy, not its empty corner', async () => {
    stubFrame(100, 5000);
    // jsdom lays nothing out: the frame says it scrolls a map 1000px wide
    // with its paddings, 100px of it in view.
    const SCROLL = 1000;
    const VIEW = 100;
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(SCROLL);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(VIEW);
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    // "Fit" shows the whole map, so only the map at its own size scrolls.
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Map size' })).getByRole('button', {
        name: 'Actual size',
      }),
    );
    const map = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    const frame = map.parentElement?.parentElement;
    // The topmost device's icon square, whose middle is the device's middle.
    const plates = [...map.querySelectorAll('a[data-node-id] rect')].map((rect) => ({
      x: Number(rect.getAttribute('x')),
      y: Number(rect.getAttribute('y')),
    }));
    const head = plates.toSorted((a, b) => a.y - b.y || a.x - b.x)[0];
    const width = Number(map.getAttribute('width'));
    const inset = (SCROLL - width) / 2;
    const expected = inset + ((head?.x ?? 0) + 20) - VIEW / 2;
    await waitFor(() => {
      expect(frame?.scrollLeft).toBeCloseTo(Math.min(SCROLL - VIEW, Math.max(0, expected)));
    });
    const centred = frame?.scrollLeft;
    // Scrolled aside by hand, then a filter changed: the new picture opens
    // on its head again.
    if (frame !== null && frame !== undefined) {
      frame.scrollLeft = 30;
    }
    fireEvent.click(
      within(openMenu('Layout', 'Map options')).getByRole('checkbox', {
        name: 'Pass through patch panels',
      }),
    );
    await waitFor(() => {
      expect(frame?.scrollLeft).not.toBe(30);
    });
    // Scrolled aside again, then a device dragged: the frame stays put.
    if (frame !== null && frame !== undefined) {
      frame.scrollLeft = 30;
    }
    expect(centred).toBeGreaterThan(0);
    const drawn = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    const surface = drawn.parentElement;
    if (surface === null) {
      throw new Error('the map has no surface to drag on');
    }
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, width, Number(drawn.getAttribute('height'))),
    );
    const node = within(drawn).getByRole('link', { name: /^Core switch(?: |$)/u });
    fireEvent.pointerDown(node, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 400, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 400, clientY: 10 });
    expect(await screen.findByText(/Arranged by hand/u)).toBeInTheDocument();
    expect(frame?.scrollLeft).toBe(30);
  });

  it('fits the map to the height the screen leaves it, and enlarges a small one only so far', async () => {
    const { width, height } = await drawingSize();
    // A wide frame and a screen with room for most of the map's height: the
    // height holds it, and it is shrunk both ways to keep its shape.
    const SHARE = 0.85;
    stubFrame(5000, height * SHARE);
    fakeApi(routes());
    const { unmount } = render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    expect(Number.parseFloat(map.parentElement?.style.height ?? '')).toBeCloseTo(height * SHARE);
    expect(Number.parseFloat(map.parentElement?.style.width ?? '')).toBeCloseTo(width * SHARE);
    unmount();

    // Room to spare both ways: a small map grows, but only to the cap.
    stubFrame(5000, 5000);
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const big = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    expect(Number.parseFloat(big.parentElement?.style.width ?? '')).toBeCloseTo(
      Number(big.getAttribute('width')) * TOPOLOGY_FIT_MAX,
    );
    expect(screen.getByRole('group', { name: 'Map size' })).toBeInTheDocument();
  });

  it('offers no size choice when fitting would draw the map at its own size', async () => {
    // A frame exactly the drawing's width with room below: "Fit" and "Actual
    // size" would be the same picture.
    const { width } = await drawingSize();
    stubFrame(width, 5000);
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    expect(map.parentElement?.style.width).toBe(`${map.getAttribute('width') ?? ''}px`);
    expect(screen.queryByRole('group', { name: 'Map size' })).not.toBeInTheDocument();
  });

  it('sets the map size at the end of the map tools, not on a bar over the drawing', async () => {
    stubWideViewport();
    stubFrame(100, 5000);
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const size = await screen.findByRole('group', { name: 'Map size' });
    // One row: which picture first, then how big it is, the views, the files.
    const tools = screen.getByRole('group', { name: 'Map tools' });
    expect(tools).toContainElement(size);
    const end = tools.lastElementChild;
    expect(end?.firstElementChild).toBe(size);
    expect(end).toContainElement(screen.getByRole('button', { name: 'Saved views' }));
    expect(end).toContainElement(screen.getByRole('button', { name: 'Download' }));
    expect(end).not.toContainElement(screen.getByRole('group', { name: 'View' }));
    const canvas = screen.getByRole('region', { name: 'Topology map' });
    expect(canvas).not.toContainElement(size);
    expect(tools.compareDocumentPosition(canvas)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // No side panel to hide: what was in one is on the row.
    expect(screen.queryByRole('button', { name: 'Hide panels' })).not.toBeInTheDocument();
  });

  it('rings the devices of each room on the map', async () => {
    fakeApi(routes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const boundary = within(map).getByRole('group', { name: 'Room Server closet' });
    const node = within(map).getByRole('link', { name: /^Core switch(?: |$)/u });
    // The boundary is drawn behind the devices it groups, not over them.
    expect(boundary.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens on the property the link asked for', async () => {
    fakeApi(twoPropertyRoutes());
    render(<App initialPath={`/clients/${IDS.client}/topology?property=${IDS.property}`} />);
    expect(await screen.findByLabelText('Show')).toHaveValue(IDS.property);
  });

  it('offers the four formats behind one Download button, and closes on a choice', async () => {
    fakeApi(routes());
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(vi.fn());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    expect(screen.queryByRole('button', { name: 'SVG drawing' })).not.toBeInTheDocument();
    const menu = openMenu('Download', 'Download the map');
    expect(
      within(menu)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['PNG picture', 'SVG drawing', 'draw.io diagram', 'Mermaid text']);
    // A real press leaves the focus on the choice, which is about to be hidden.
    const choice = within(menu).getByRole('button', { name: 'SVG drawing' });
    choice.focus();
    fireEvent.click(choice);
    expect(screen.queryByRole('group', { name: 'Download the map' })).not.toBeInTheDocument();
    // The focus goes back to the button rather than being dropped on the page.
    expect(screen.getByRole('button', { name: 'Download' })).toHaveFocus();
  });

  it('saves the SVG through a download link, with the key the page lists beside the map', async () => {
    const { anchor, blobs } = await download('SVG drawing');
    expect(anchor.download).toBe('Acme-Dental.svg');
    expect(anchor.href).toBe('blob:map');
    // The file carries the key in the drawing; the page draws the map without
    // it, since its own key is listed beneath, and showed the key twice.
    expect(await blobs[0]?.text()).toContain('aria-label="Cable key"');
    const onScreen = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    expect(onScreen.querySelector('[aria-label="Cable key"]')).toBeNull();
    expect(screen.getByRole('list', { name: 'Legend' })).toBeInTheDocument();
  });

  it('saves the map as a draw.io file through a download link', async () => {
    const { anchor, blobs } = await download('draw.io diagram');
    expect(anchor.download).toBe('Acme-Dental.drawio');
    expect(blobs[0]?.type).toBe('application/xml');
    expect(await blobs[0]?.text()).toContain(`<mxfile host="${APP_NAME}"`);
  });

  it('saves the map as a Mermaid flowchart through a download link', async () => {
    const { anchor, blobs } = await download('Mermaid text');
    expect(anchor.download).toBe('Acme-Dental.mmd');
    expect(blobs[0]?.type).toBe('text/plain;charset=utf-8');
    const text = await blobs[0]?.text();
    expect(text).toContain(`exported by ${APP_NAME}`);
    expect(text).toContain('flowchart LR');
  });

  it('explains when the PNG cannot be drawn', async () => {
    fakeApi(routes());
    // jsdom never loads images: answer the error listener at once, as a broken image would.
    vi.spyOn(HTMLImageElement.prototype, 'addEventListener').mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === 'error' && typeof listener === 'function') {
          listener(new Event('error'));
        }
      },
    );
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await chooseDownload('PNG picture');
    expect(await screen.findByRole('alert')).toHaveTextContent('The map image could not be drawn');
  });

  it('says when there is nothing to draw and counts links that leave the property', async () => {
    const away = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.OK,
        body: {
          connections: [
            connection,
            { ...connection, id: away, b: { itemId: away, port: null }, medium: 'vpn' },
          ],
        },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology?property=${IDS.property}`} />);
    expect(
      await screen.findByText(/1 link leaves the rooms shown and is not drawn/u),
    ).toBeInTheDocument();
  });

  it('draws nothing for a client without devices', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/tree`]: {
        status: HTTP_STATUS.OK,
        body: { ...tree, properties: [] },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    expect(await screen.findByText(/Nothing to draw yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /Topology of/u })).not.toBeInTheDocument();
  });

  it.each(['light', 'dark'])(
    'draws the wiring map with runs colored by cable type in the %s theme',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      fakeApi(wiringRoutes());
      const { unmount } = render(<App initialPath={`/clients/${IDS.client}/topology`} />);
      await screen.findByRole('group', { name: /Topology of Acme Dental/u });
      // The network map keys the media drawn; switching to cable type keys the cable.
      expect(screen.getByRole('list', { name: 'Legend' })).toHaveTextContent('Ethernet cable');
      fireEvent.click(screen.getByRole('button', { name: 'Wiring' }));
      expect(screen.getByRole('list', { name: 'Legend' })).toHaveTextContent('Cat6');
      // Re-query: toggling redraws the SVG, so the pre-toggle node is stale.
      const wiring = screen.getByRole('group', { name: /Topology of Acme Dental/u });
      // The run over the cat6 drop is drawn in the cat6 color, both themes.
      expect(wiring.innerHTML).toContain(CABLE_TYPE_HEX.cat6);
      unmount();
    },
  );

  it('selects a run on the wiring map, opening its panel', async () => {
    fakeApi(wiringRoutes());
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    fireEvent.click(screen.getByRole('button', { name: 'Wiring' }));
    // The run's line carries its own link; a click on it opens the run here.
    const wiring = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    fireEvent.click(within(wiring).getByRole('link', { name: /Run/u }));
    const panel = await screen.findByRole('dialog', { name: 'D-01' });
    expect(within(panel).getByText('Cable run')).toBeInTheDocument();
  });

  it('saves a PNG once the image has drawn', async () => {
    fakeApi(routes());
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(vi.fn());
    vi.spyOn(HTMLImageElement.prototype, 'addEventListener').mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === 'load' && typeof listener === 'function') {
          listener(new Event('load'));
        }
      },
    );
    const context = { scale: vi.fn(), drawImage: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['png'], { type: 'image/png' }));
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await chooseDownload('PNG picture');
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('Acme-Dental.png');
    expect(context.drawImage).toHaveBeenCalledTimes(1);
  });
});

describe('the layer-3 view', () => {
  it('draws the subnets as lanes with each device in the one it is addressed in', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans } },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    fireEvent.click(screen.getByRole('button', { name: 'Layer 3' }));
    // The fixture switch is on 10.0.0.2, which is in none of the table's
    // subnets, so it is named rather than dropped.
    const map = await screen.findByRole('group', { name: /layer 3/u });
    expect(within(map).getByRole('group', { name: /No subnet/u })).toBeInTheDocument();
    expect(within(map).getByRole('link', { name: /^Core switch(?: |$)/u })).toBeInTheDocument();
  });
});

describe('the signal-flow diagram', () => {
  it('draws every link by the signal it carries and keys the families drawn', async () => {
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/connections`]: {
        status: HTTP_STATUS.OK,
        body: { connections: [{ ...connection, medium: 'hdmi' }] },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    // The network map keys the media it draws; this one is HDMI and nothing else.
    expect(screen.getByRole('list', { name: 'Legend' })).toHaveTextContent('HDMI');

    fireEvent.click(screen.getByRole('button', { name: 'Signal flow' }));
    // The key now names the family, not the medium, and only the one drawn.
    const legend = screen.getByRole('list', { name: 'Legend' });
    expect(legend).toHaveTextContent('Video');
    expect(legend).not.toHaveTextContent('HDMI');
    // The link is drawn in the video family's own color and dash.
    const diagram = screen.getByRole('group', { name: /Topology of Acme Dental/u });
    expect(diagram.innerHTML).toContain('stroke-dasharray="10 4"');

    // The four pictures are one choice, so choosing the wiring map leaves signal flow.
    fireEvent.click(screen.getByRole('button', { name: 'Wiring' }));
    expect(screen.getByRole('button', { name: 'Signal flow', pressed: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Wiring', pressed: true })).toBeInTheDocument();
  });
});

describe('topology keyboard and button positioning (WCAG 2.5.7)', () => {
  it('moves a device with arrow keys (keeping focus) and with Move device buttons, and blocks Layer 3', async () => {
    stubWideViewport();
    fakeApi({
      ...routes(),
      [`GET /api/clients/${IDS.client}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans } },
    });
    render(<App initialPath={`/clients/${IDS.client}/topology`} />);
    const map = await screen.findByRole('group', { name: /Topology of Acme Dental/u });
    const anchor = within(map).getByRole('link', { name: /^Core switch(?: |$)/u });
    anchor.focus();

    fireEvent.keyDown(anchor, { key: 'ArrowRight' });
    expect(await screen.findByText(/Arranged by hand: 1 device/u)).toBeInTheDocument();
    // Focus stays on the moved anchor after the SVG updates.
    const focused = document.activeElement as HTMLElement | null;
    expect(focused?.dataset['nodeId']).toBe(anchor.dataset['nodeId']);

    // Opening the device shows Move device with Reset position in the inspector.
    const movedAnchor = within(
      screen.getByRole('group', { name: /Topology of Acme Dental/u }),
    ).getByRole('link', { name: /^Core switch(?: |$)/u });
    fireEvent.click(movedAnchor);
    const pad = await screen.findByRole('group', { name: 'Move device' });
    fireEvent.click(within(pad).getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(screen.queryByText(/Arranged by hand:/u)).toBeNull();
    });
    fireEvent.click(within(pad).getByRole('button', { name: 'Move down' }));
    expect(await screen.findByText(/Arranged by hand: 1 device/u)).toBeInTheDocument();

    // Layer 3 hides Move device and ignores arrow-key moves.
    fireEvent.click(
      within(openMenu('Layout', 'Map options')).getByRole('button', { name: 'Reset layout' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Layer 3' }));
    const l3 = await screen.findByRole('group', { name: /layer 3/u });
    expect(screen.queryByRole('group', { name: 'Move device' })).toBeNull();
    const l3Anchor = within(l3).getByRole('link', { name: /^Core switch(?: |$)/u });
    l3Anchor.focus();
    fireEvent.keyDown(l3Anchor, { key: 'ArrowRight' });
    expect(screen.queryByText(/Arranged by hand:/u)).toBeNull();
  });
});
