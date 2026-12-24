// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode } from 'react';
import { DESKTOP_WIDTH_QUERY } from '../constants.ts';
import { useEditorPanels } from '../hooks/use-editor-panels.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import buttons from '../styles/buttons.module.css';
import styles from './EditorFrame.module.css';
import { Icon } from './Icon.tsx';

// The one editor frame the rack, floor plan, ports, and topology pages are laid
// out in on a desktop — the editor's toolbar across the top, ended by the
// panels toggle, the drawing in the middle, the palette of things to place on
// the left, the inspector for what is selected on the right, and the page's own
// table or list as a panel along the bottom. On a phone it is the single column
// those pages have always been: the same DOM in the same order, so nothing
// about the reading order or the tab order changes with the width.
//
// Each region is a landmark of its own (the palette and the inspector are
// complementary, the panel and the canvas regions), named so a screen-reader
// user can jump between them; the page's <main> is still the AppShell's.

interface EditorFrameProps {
  /** Names the frame as a whole: "Rack editor", "Floor plan editor". */
  readonly label: string;
  /** What can be placed or chosen: left of the canvas. */
  readonly palette?: ReactNode;
  readonly paletteLabel?: string;
  /** The drawing itself: the middle, and the whole width when the panels are hidden. */
  readonly canvas: ReactNode;
  readonly canvasLabel?: string;
  /** What is selected, and its settings: right of the canvas. */
  readonly inspector?: ReactNode;
  readonly inspectorLabel?: string;
  /** The page's table, list, or key: the full width beneath the three columns. */
  readonly panel?: ReactNode;
  readonly panelLabel?: string;
  /**
   * Put the drawing before the palette in the reading order, so the phone's
   * single column leads with it; the desktop grid still sets the palette on
   * the left. For a page whose palette is a supporting cast — the ports
   * page's devices within reach — rather than the tools the drawing is made
   * with.
   */
  readonly canvasFirst?: boolean;
  /**
   * The editor's own controls (undo and redo, copy and paste, the port editing
   * switch): the frame's top row, which the panels toggle ends, so the toggle
   * never stands on a row of its own.
   */
  readonly toolbar?: ReactNode;
  /**
   * The drawing has a width of its own — a rack's 19-inch front, a switch's
   * faceplate — so on a desktop its column is sized to it and the inspector
   * stands beside it, rather than the drawing taking every column the screen
   * has and leaving the inspector a screen away on an ultrawide.
   */
  readonly fit?: boolean;
  /**
   * The side panels' state, for a page that draws the toggle itself in a row
   * the frame does not own (the floor plan's floor switcher, which outlives
   * the board below it). The frame then draws no toggle and binds no chord:
   * the state's owner does both.
   */
  readonly panels?: EditorPanels | undefined;
}

/** Whether the side panels are shown, and the way to flip it (`useEditorPanels`). */
export type EditorPanels = readonly [shown: boolean, toggle: () => void];

/** Whether a slot was given something to draw, rather than left out. */
function filled(slot: ReactNode): boolean {
  return slot !== undefined && slot !== null && slot !== false;
}

interface PanelsToggleProps {
  readonly panels: EditorPanels;
  /** It stands among a page header's actions, which are full-size buttons, not in a toolbar. */
  readonly inHeader?: boolean | undefined;
}

/**
 * The one "Hide panels" control: the frame's toolbar ends with it, and a page
 * that holds the panels' state itself puts it at the end of its own row.
 */
export function PanelsToggle({ panels: [shown, toggle], inHeader = false }: PanelsToggleProps) {
  return (
    <button
      className={`${buttons['secondary'] ?? ''} ${
        inHeader ? '' : `${buttons['small'] ?? ''} ${styles['toggle'] ?? ''}`
      }`}
      type="button"
      aria-expanded={shown}
      aria-keyshortcuts="Control+H Meta+H"
      onClick={toggle}
    >
      <Icon name={shown ? 'chevron-left' : 'chevron-right'} />
      <span>{shown ? 'Hide panels' : 'Show panels'}</span>
    </button>
  );
}

export function EditorFrame({
  label,
  palette,
  paletteLabel = 'Palette',
  canvas,
  canvasLabel = 'Canvas',
  inspector,
  inspectorLabel = 'Inspector',
  panel,
  panelLabel = 'Panel',
  canvasFirst = false,
  toolbar,
  fit = false,
  panels,
}: EditorFrameProps) {
  const wide = useMediaQuery(DESKTOP_WIDTH_QUERY);
  const hasPalette = filled(palette);
  const hasInspector = filled(inspector);
  // An inspector alone opens with what is chosen and closes itself; a toggle
  // for it came and went with every click on the drawing. With no toggle to
  // bring it back, it is never hidden either, whatever was chosen in another
  // editor: a rack keeps its list of devices there.
  const inspectorAlone = panels === undefined && !hasPalette;
  const ownToggle = wide && hasPalette && panels === undefined;
  const own = useEditorPanels(ownToggle);
  const [panelsShown] = panels ?? own;
  // Hiding is a desktop idea: the phone's single column has no side to hide,
  // so the palette and the inspector are always part of its flow.
  const sidesShown = !wide || inspectorAlone || panelsShown;
  const showPalette = hasPalette && sidesShown;
  const showInspector = hasInspector && sidesShown;
  const paletteRegion = showPalette ? (
    <aside className={styles['palette']} aria-label={paletteLabel}>
      {palette}
    </aside>
  ) : null;
  return (
    <div
      className={styles['frame']}
      role="group"
      aria-label={label}
      data-palette={showPalette ? '' : undefined}
      data-inspector={showInspector ? '' : undefined}
      data-fit={fit ? '' : undefined}
    >
      {filled(toolbar) || ownToggle ? (
        <div className={styles['bar']}>
          {toolbar}
          {ownToggle ? <PanelsToggle panels={own} /> : null}
        </div>
      ) : null}
      {canvasFirst ? null : paletteRegion}
      <section className={styles['canvas']} aria-label={canvasLabel}>
        {canvas}
      </section>
      {canvasFirst ? paletteRegion : null}
      {showInspector ? (
        // The aside fills its column and the element inside it is what
        // follows the drawing down: a sticky grid item is held to the whole
        // grid rather than to its own area, so an aside that stuck itself
        // slid over the panel beneath and swallowed its clicks.
        <aside className={styles['inspector']} aria-label={inspectorLabel}>
          <div className={styles['follows']}>{inspector}</div>
        </aside>
      ) : null}
      {filled(panel) ? (
        <section className={styles['panel']} aria-label={panelLabel}>
          {panel}
        </section>
      ) : null}
    </div>
  );
}
