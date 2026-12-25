// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EDITOR_PANELS_STORAGE_KEY } from '../constants.ts';
import { stubWideViewport } from '../test-utils/viewport.ts';
import { EditorFrame, PanelsToggle } from './EditorFrame.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** The four slots, each with something recognizable in it. */
function frame() {
  return (
    <EditorFrame
      label="Rack editor"
      paletteLabel="Parts"
      canvasLabel="Drawing"
      inspectorLabel="Settings"
      panelLabel="Contents"
      palette={<p>a chip to place</p>}
      canvas={<p>the drawing</p>}
      inspector={<p>what is selected</p>}
      panel={<p>the table</p>}
    />
  );
}

/** Which of the drawing and the palette comes first in the reading order. */
function order(): 'drawing first' | 'palette first' {
  const drawing = screen.getByRole('region', { name: 'Drawing' });
  const parts = screen.getByRole('complementary', { name: 'Parts' });
  return drawing.compareDocumentPosition(parts) & Node.DOCUMENT_POSITION_FOLLOWING
    ? 'drawing first'
    : 'palette first';
}

describe('EditorFrame', () => {
  it('names every region so a keyboard user can jump between them', () => {
    stubWideViewport();
    render(frame());
    expect(screen.getByRole('group', { name: 'Rack editor' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Parts' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Drawing' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Contents' })).toBeInTheDocument();
  });

  it('gives the inspector something of its own to follow the drawing with', () => {
    stubWideViewport();
    render(frame());
    const inspector = screen.getByRole('complementary', { name: 'Settings' });
    // What sticks is inside the column, never the column itself: a sticky
    // grid item is held to the whole grid rather than to its own area, so an
    // aside that stuck itself traveled down over the panel across the foot
    // and took the clicks meant for the rows there.
    expect(inspector.childElementCount).toBe(1);
    const follower = inspector.firstElementChild;
    expect(follower?.tagName).toBe('DIV');
    expect(follower).toContainElement(screen.getByText('what is selected'));
  });

  it('hides and shows the side panels on Ctrl+H, and remembers the choice', () => {
    stubWideViewport();
    render(frame());
    const toggle = screen.getByRole('button', { name: 'Hide panels' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-keyshortcuts', 'Control+H Meta+H');
    fireEvent.keyDown(document.body, { key: 'h', ctrlKey: true });
    expect(screen.queryByRole('complementary', { name: 'Parts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Settings' })).not.toBeInTheDocument();
    // The canvas and the bottom panel stay: only the sides hide.
    expect(screen.getByRole('region', { name: 'Drawing' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Contents' })).toBeInTheDocument();
    expect(localStorage.getItem(EDITOR_PANELS_STORAGE_KEY)).toBe('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Show panels' }));
    expect(screen.getByRole('complementary', { name: 'Parts' })).toBeInTheDocument();
    expect(localStorage.getItem(EDITOR_PANELS_STORAGE_KEY)).toBeNull();
  });

  it('starts hidden when this device hid the panels before', () => {
    stubWideViewport();
    localStorage.setItem(EDITOR_PANELS_STORAGE_KEY, 'hidden');
    render(frame());
    expect(screen.queryByRole('complementary', { name: 'Parts' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show panels' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('leaves Ctrl+H alone while a field is being typed into', () => {
    stubWideViewport();
    render(
      <>
        <input aria-label="A field" />
        {frame()}
      </>,
    );
    const field = screen.getByLabelText('A field');
    field.focus();
    fireEvent.keyDown(field, { key: 'h', ctrlKey: true });
    expect(screen.getByRole('complementary', { name: 'Parts' })).toBeInTheDocument();
  });

  it('keeps the phone on one column: the sides are part of the flow and cannot be hidden', () => {
    // No matchMedia in a test, so the desktop query reads false: the phone case.
    localStorage.setItem(EDITOR_PANELS_STORAGE_KEY, 'hidden');
    render(frame());
    expect(screen.queryByRole('button', { name: /panels/u })).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Parts' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Settings' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'h', ctrlKey: true });
    expect(screen.getByRole('complementary', { name: 'Parts' })).toBeInTheDocument();
  });

  it('leads with the drawing when asked, and with the palette otherwise', () => {
    const { unmount } = render(frame());
    expect(order()).toBe('palette first');
    unmount();
    render(
      <EditorFrame
        label="Ports editor"
        paletteLabel="Parts"
        canvasLabel="Drawing"
        palette={<p>a device within reach</p>}
        canvas={<p>the faceplate</p>}
        canvasFirst
      />,
    );
    expect(order()).toBe('drawing first');
  });

  it('ends the editor’s own toolbar with the panels toggle, one row, not two', () => {
    stubWideViewport();
    render(
      <EditorFrame
        label="Rack editor"
        palette={<p>the presets</p>}
        canvas={<p>the drawing</p>}
        toolbar={<button type="button">Undo</button>}
      />,
    );
    const undo = screen.getByRole('button', { name: 'Undo' });
    const toggle = screen.getByRole('button', { name: 'Hide panels' });
    const row = undo.parentElement;
    expect(row).not.toBeNull();
    expect(toggle.parentElement).toBe(row);
    expect(row?.lastElementChild).toBe(toggle);
    // The row is the editor's: inside the frame, ahead of the drawing.
    const drawing = screen.getByRole('region', { name: 'Canvas' });
    expect(screen.getByRole('group', { name: 'Rack editor' })).toContainElement(row);
    expect(row?.compareDocumentPosition(drawing)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('offers no toggle for an inspector alone, which opens and closes with what is chosen', () => {
    stubWideViewport();
    render(
      <EditorFrame
        label="Rack editor"
        canvas={<p>the drawing</p>}
        inspector={<p>what is selected</p>}
      />,
    );
    expect(screen.getByText('what is selected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide panels' })).not.toBeInTheDocument();
  });

  it('keeps an inspector alone in sight when the panels were hidden in another editor', () => {
    stubWideViewport();
    const { unmount } = render(frame());
    fireEvent.click(screen.getByRole('button', { name: 'Hide panels' }));
    expect(screen.queryByText('what is selected')).not.toBeInTheDocument();
    unmount();
    // Nothing on this frame could bring it back.
    render(
      <EditorFrame
        label="Rack editor"
        canvas={<p>the drawing</p>}
        inspector={<p>the devices in the rack</p>}
      />,
    );
    expect(screen.getByText('the devices in the rack')).toBeInTheDocument();
  });

  it('keeps the toolbar on a phone, where there is no toggle to end it', () => {
    render(
      <EditorFrame
        label="Rack editor"
        canvas={<p>the drawing</p>}
        inspector={<p>what is selected</p>}
        toolbar={<button type="button">Undo</button>}
      />,
    );
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /panels/u })).not.toBeInTheDocument();
  });

  it('marks a drawing that has a width of its own, so its column fits it', () => {
    stubWideViewport();
    const { unmount } = render(
      <EditorFrame label="Rack editor" canvas={<p>the rack</p>} inspector={<p>settings</p>} fit />,
    );
    expect(screen.getByRole('group', { name: 'Rack editor' })).toHaveAttribute('data-fit');
    unmount();
    render(frame());
    expect(screen.getByRole('group', { name: 'Rack editor' })).not.toHaveAttribute('data-fit');
  });

  it('leaves the toggle and the chord to a page that holds the panels itself', () => {
    stubWideViewport();
    const toggle = vi.fn();
    render(
      <>
        <PanelsToggle panels={[false, toggle]} />
        <EditorFrame
          label="Floor plan editor"
          paletteLabel="Parts"
          palette={<p>a tool</p>}
          canvas={<p>the plan</p>}
          panels={[false, toggle]}
        />
      </>,
    );
    // The page's state rules: hidden, and the one toggle is the page's own.
    expect(screen.queryByRole('complementary', { name: 'Parts' })).not.toBeInTheDocument();
    const shown = screen.getAllByRole('button', { name: 'Show panels' });
    expect(shown).toHaveLength(1);
    expect(screen.getByRole('group', { name: 'Floor plan editor' })).not.toContainElement(
      shown[0] ?? null,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show panels' }));
    expect(toggle).toHaveBeenCalledTimes(1);
    // The frame binds no chord of its own: the state's owner does.
    fireEvent.keyDown(document.body, { key: 'h', ctrlKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(EDITOR_PANELS_STORAGE_KEY)).toBeNull();
  });

  it('offers no toggle, and swallows no chord, on a page with neither side panel', () => {
    stubWideViewport();
    render(<EditorFrame label="Ports editor" canvas={<p>the faceplate</p>} />);
    expect(screen.queryByRole('button', { name: /panels/u })).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'h', ctrlKey: true });
    expect(localStorage.getItem(EDITOR_PANELS_STORAGE_KEY)).toBeNull();
  });
});
