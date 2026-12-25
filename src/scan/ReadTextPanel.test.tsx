// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDS } from '../test-utils/fixtures.ts';
import type { LabelMatch } from '../../shared/label-match.ts';
import type * as OcrImage from './ocr-image.ts';

// The label reader's panel, driven without a camera or an OCR engine: the
// engine says what it "read", and the panel must show the value or the records
// it names, and fill or open nothing until the technician chooses.

const engine = vi.hoisted(() => ({
  read: vi.fn(async () => await Promise.resolve({ text: '', confidence: 90 })),
  stop: vi.fn(async () => {
    await Promise.resolve();
  }),
}));
const lookup = vi.hoisted(() => ({
  findLabelMatches: vi.fn(),
}));

const startOcr = vi.hoisted(() => vi.fn());
vi.mock('./ocr.ts', () => ({ startOcr }));
vi.mock('./ocr-image.ts', async (original) => ({
  ...(await original<typeof OcrImage>()),
  // jsdom draws nothing; a canvas stands for the prepared label.
  prepareLabel: () => document.createElement('canvas'),
  textReadingSupported: () => true,
}));
vi.mock('../api/label-match.ts', () => lookup);

const { ReadTextPanel } = await import('./ReadTextPanel.tsx');

function match(id: string, name: string, overrides: Partial<LabelMatch> = {}): LabelMatch {
  return {
    candidate: {
      type: 'item',
      id,
      name,
      path: 'Acme › Clinic › Closet',
      propertyId: IDS.property,
      clientId: IDS.client,
      identifier: 'SW01',
      serial: 'FDO2134X0AB',
      macs: [],
      cableId: '',
      detail: '',
    },
    field: 'serial',
    value: 'FDO2134X0AB',
    strength: 'exact',
    tier: 'property',
    ...overrides,
  };
}

beforeEach(() => {
  startOcr.mockResolvedValue(engine);
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: vi.fn(async () => await Promise.resolve({ getTracks: () => [] })),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  engine.read.mockReset();
  lookup.findLabelMatches.mockReset();
});

async function readNow(): Promise<void> {
  const button = await screen.findByRole('button', { name: 'Read' });
  await waitFor(() => {
    expect(button).toBeEnabled();
  });
  fireEvent.click(button);
}

describe('ReadTextPanel filling a field', () => {
  it('shows the value the label gives the field and writes it in only on Use', async () => {
    engine.read.mockResolvedValue({ text: 'Ubiquiti\nMAC: 00-1B-44-11-3A-B7\n', confidence: 88 });
    const onUse = vi.fn();
    render(
      <ReadTextPanel purpose={{ kind: 'fill', field: 'mac' }} label="MAC address" onUse={onUse} />,
    );
    await readNow();
    expect(await screen.findByText('00:1b:44:11:3a:b7')).toBeInTheDocument();
    // The engine was told it is reading one line of a MAC's characters.
    expect(engine.read).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), 'line', 'mac');
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(onUse).toHaveBeenCalledWith('00:1b:44:11:3a:b7');
  });

  it('says so when the text holds no value for the field, and reads again', async () => {
    engine.read.mockResolvedValue({ text: 'Made in Taiwan', confidence: 70 });
    render(
      <ReadTextPanel
        purpose={{ kind: 'fill', field: 'mac' }}
        label="MAC address"
        onUse={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Several lines' }));
    await readNow();
    expect(await screen.findByText(/No MAC address in what was read/u)).toBeInTheDocument();
    expect(engine.read).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), 'block', 'mac');
    expect(screen.queryByRole('button', { name: 'Use' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(await screen.findByRole('button', { name: 'Read' })).toBeInTheDocument();
  });
});

/** The box over the preview, in whole percent: left, top, width, height. */
function boxOf(): number[] {
  const box = screen.getByLabelText('Camera preview').nextElementSibling;
  if (!(box instanceof HTMLElement)) {
    throw new TypeError('The preview has no box over it');
  }
  const { left, top, width, height } = box.style;
  return [left, top, width, height].map((value) => Math.round(Number.parseFloat(value)));
}

describe('ReadTextPanel framing the text', () => {
  const show = () => {
    render(
      <ReadTextPanel
        purpose={{ kind: 'fill', field: 'mac' }}
        label="MAC address"
        onUse={vi.fn()}
      />,
    );
  };

  it('moves and sizes the box with buttons alone', () => {
    show();
    expect(boxOf()).toEqual([10, 40, 80, 20]);
    const corner = within(screen.getByRole('group', { name: 'Move the box’s corner' }));
    fireEvent.click(corner.getByRole('button', { name: 'Move left' }));
    fireEvent.click(corner.getByRole('button', { name: 'Move down' }));
    expect(boxOf()).toEqual([10, 40, 75, 25]);
    const box = within(screen.getByRole('group', { name: 'Move the box' }));
    fireEvent.click(box.getByRole('button', { name: 'Move right' }));
    fireEvent.click(box.getByRole('button', { name: 'Move up' }));
    expect(boxOf()).toEqual([15, 35, 75, 25]);
  });

  it('draws the box as the finger drags it, and keeps it on a tap', () => {
    show();
    const preview = screen.getByLabelText('Camera preview');
    const viewfinder = preview.parentElement;
    if (viewfinder === null) {
      throw new Error('The preview has no viewfinder');
    }
    vi.spyOn(viewfinder, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
    fireEvent.pointerDown(viewfinder, { clientX: 40, clientY: 30 });
    fireEvent.pointerMove(viewfinder, { clientX: 200, clientY: 90 });
    expect(boxOf()).toEqual([10, 10, 40, 20]);
    fireEvent.pointerUp(viewfinder, { clientX: 240, clientY: 90 });
    expect(boxOf()).toEqual([10, 10, 50, 20]);
    fireEvent.pointerMove(viewfinder, { clientX: 390, clientY: 290 });
    expect(boxOf()).toEqual([10, 10, 50, 20]);
    fireEvent.pointerDown(viewfinder, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(viewfinder, { clientX: 100, clientY: 100 });
    expect(boxOf()).toEqual([10, 10, 50, 20]);
    // Off the preview's side: the box ends at the edge.
    fireEvent.pointerDown(viewfinder, { clientX: 200, clientY: 150 });
    fireEvent.pointerLeave(viewfinder, { clientX: 460, clientY: 240 });
    expect(boxOf()).toEqual([50, 50, 50, 30]);
  });
});

describe('ReadTextPanel finding a record', () => {
  it('opens the one record the label names, asked from the page it was opened on', async () => {
    engine.read.mockResolvedValue({ text: 'S/N FDO2134X0AB', confidence: 91 });
    lookup.findLabelMatches.mockResolvedValue({
      matches: [match(IDS.switchItem, 'Core switch')],
      source: 'estate',
    });
    const onUse = vi.fn();
    const at = { type: 'room' as const, id: IDS.room };
    render(<ReadTextPanel purpose={{ kind: 'find', at }} label="Code" onUse={onUse} />);
    await readNow();
    expect(await screen.findByText('The label names:')).toBeInTheDocument();
    expect(lookup.findLabelMatches).toHaveBeenCalledWith('S/N FDO2134X0AB', at, 91);
    expect(screen.getByText('Serial FDO2134X0AB · Acme › Clinic › Closet')).toBeInTheDocument();
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open Core switch' }));
    expect(onUse).toHaveBeenCalledWith(`${window.location.origin}/items/${IDS.switchItem}`);
  });

  it('lists every record of a tie, says when it matched the kept copy, and offers a search for none', async () => {
    engine.read.mockResolvedValue({ text: 'S/N FDO2134X0AB\nmore', confidence: 91 });
    lookup.findLabelMatches.mockResolvedValueOnce({
      matches: [match(IDS.switchItem, 'Core switch'), match(IDS.panel, 'Panel A')],
      source: 'kept',
    });
    const onUse = vi.fn();
    render(<ReadTextPanel purpose={{ kind: 'find', at: null }} label="Code" onUse={onUse} />);
    await readNow();
    expect(await screen.findByText(/choose the right one/u)).toBeInTheDocument();
    expect(screen.getByText(/matched against the properties kept on this phone/u)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open Core switch' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Panel A' })).toBeInTheDocument();

    lookup.findLabelMatches.mockResolvedValueOnce({ matches: [], source: 'estate' });
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    await readNow();
    expect(await screen.findByText(/Nothing matched/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Search for it' }));
    // Search takes the first line read, not the whole sticker.
    expect(onUse).toHaveBeenCalledWith('S/N FDO2134X0AB');
  });

  it('takes the value typed when the reader could not start', async () => {
    startOcr.mockRejectedValue(new Error('no engine'));
    const onUse = vi.fn();
    render(<ReadTextPanel purpose={{ kind: 'find', at: null }} label="Code" onUse={onUse} />);
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'SW-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(onUse).toHaveBeenCalledWith('SW-01');
  });

  it('explains a refused camera and takes the value typed instead', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          await Promise.resolve();
          throw new DOMException('Permission denied', 'NotAllowedError');
        }),
      },
    });
    const onUse = vi.fn();
    render(<ReadTextPanel purpose={{ kind: 'find', at: null }} label="Code" onUse={onUse} />);
    // Until the camera answers, the status is of the reader getting ready.
    expect(await screen.findByText(/not allowed to use the camera/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Read' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: ' SW-01 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(onUse).toHaveBeenCalledWith('SW-01');
  });
});
