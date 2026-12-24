// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ICON_PATHS } from '../../../shared/icons.ts';
import { midSentence } from '../../../shared/mid-sentence.ts';
import { plural } from '../../../shared/plural.ts';
import { PORT_STATE_LABELS, type PortConnectionState } from '../../../shared/port-state.ts';
import { type DeviceFace as FaceGeometry, type FacePort } from '../../../shared/rack-svg.ts';
import styles from './DeviceFace.module.css';

// A device's ports drawn as SVG in the rack elevation: each port the connector
// it is (an RJ45 jack with its clip notch and link lights, an SFP cage with its
// bail, a duplex LC pair, a small jack), colored by its connection state, with
// the hovered connection chain lit. The geometry comes from shared/rack-svg.ts
// so the drawing and its tests share one layout; this file is only the paint.

interface DeviceFaceProps {
  readonly geometry: FaceGeometry;
  /** The A6 state of each numbered port. */
  readonly state: (port: number) => PortConnectionState;
  /** Ports switched off, drawn dimmed. */
  readonly dimmed?: ((port: number) => boolean) | undefined;
  /** Ports on the hovered connection chain; the exact hovered one is `hovered`. */
  readonly highlight?: ReadonlySet<number> | undefined;
  readonly hovered?: number | null | undefined;
  /** A label per port for the hover title, e.g. "Port 1: complete · AP Lobby". */
  readonly title?: ((port: number) => string) | undefined;
  readonly onPortEnter?: ((port: number) => void) | undefined;
  readonly onPortLeave?: (() => void) | undefined;
  /** The accessible name of the whole face; defaults to a state summary. */
  readonly label?: string | undefined;
  /**
   * Where the ports sit when the box is wider than they are: at its start, or
   * at its end — a chassis carries its label at the left and its ports run in
   * from the right, the way a switch is laid out.
   */
  readonly align?: 'start' | 'center' | 'end' | undefined;
}

/** The token color that fills or outlines a port of the given state. */
const STATE_FILL: Readonly<Record<PortConnectionState, string>> = {
  complete: 'var(--port-complete)',
  incomplete: 'var(--port-incomplete)',
  landed: 'var(--port-landed)',
  none: 'var(--port-none)',
};

/** Complete and incomplete are filled; a landed run and a free port are outlined. */
function filled(state: PortConnectionState): boolean {
  return state === 'complete' || state === 'incomplete';
}

/** Where the ports sit when the face is wider than their drawing. */
const ASPECT_BY_ALIGN = {
  start: 'xMinYMid meet',
  center: 'xMidYMid meet',
  end: 'xMaxYMid meet',
} as const;

// Drawing insets, in viewBox units (a port cell is 22 × 20). The jack body
// sits under a strip that carries its link lights; a small jack (console,
// USB, power) is inset a quarter of the cell so it reads as a smaller box;
// the landed dash pattern and the corner radius are fixed.
const RECT_MARGIN = 2;
const SMALL_DIVISOR = 4;
const CORNER_RADIUS = 2;
const LANDED_DASH = '3 2';
/** The strip above an RJ45 jack where its two link lights sit. */
const LED_STRIP = 4;
const LED_RADIUS = 1.2;
const LED_INSET = 5;
/** The jack's opening, inset from its body, and the clip notch under it. */
const OPENING_INSET = 3;
const NOTCH_WIDTH = 6;
const NOTCH_HEIGHT = 3;
/** An SFP cage's bail: a short bar along its foot. */
const BAIL_HEIGHT = 2;
/** A duplex LC pair: two ferrules side by side in one housing. */
const FERRULE_RADIUS = 3;
const FERRULE_SPACING = 5;

/** A count of ports in each state, for the face's spoken summary. */
function summarize(
  ports: readonly FacePort[],
  state: (port: number) => PortConnectionState,
): string {
  const tally = new Map<PortConnectionState, number>();
  for (const port of ports) {
    const value = state(port.number);
    tally.set(value, (tally.get(value) ?? 0) + 1);
  }
  const parts = [...tally.entries()]
    .filter(([, n]) => n > 0)
    .map(([value, n]) => `${String(n)} ${midSentence(PORT_STATE_LABELS[value])}`);
  return `${plural(ports.length, 'port', 'ports')}: ${parts.join(', ')}`;
}

interface GlyphProps {
  readonly port: FacePort;
  readonly state: PortConnectionState;
}

/** An RJ45 jack: two link lights over a housing with an opening and a clip notch. */
function Rj45({ port, state }: GlyphProps) {
  const color = STATE_FILL[state];
  const body = filled(state) ? color : 'var(--color-surface)';
  const x = port.x + RECT_MARGIN;
  const y = port.y + LED_STRIP;
  const w = port.w - RECT_MARGIN * 2;
  const h = port.h - LED_STRIP - 1;
  const lit = state === 'complete';
  return (
    <>
      <circle
        className={styles['led']}
        cx={port.x + LED_INSET}
        cy={port.y + LED_STRIP / 2}
        r={LED_RADIUS}
        fill={lit ? 'var(--device-led-on)' : 'var(--device-led-off)'}
      />
      <circle
        className={styles['led']}
        cx={port.x + port.w - LED_INSET}
        cy={port.y + LED_STRIP / 2}
        r={LED_RADIUS}
        fill={lit ? color : 'var(--device-led-off)'}
      />
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={CORNER_RADIUS}
        fill={body}
        stroke={color}
        strokeDasharray={state === 'landed' ? LANDED_DASH : undefined}
      />
      <rect
        className={styles['opening']}
        x={x + OPENING_INSET}
        y={y + OPENING_INSET}
        width={w - OPENING_INSET * 2}
        height={h - OPENING_INSET * 2 - NOTCH_HEIGHT}
        rx={1}
      />
      <rect
        className={styles['opening']}
        x={x + w / 2 - NOTCH_WIDTH / 2}
        y={y + h - OPENING_INSET - NOTCH_HEIGHT}
        width={NOTCH_WIDTH}
        height={NOTCH_HEIGHT}
      />
    </>
  );
}

/** An SFP cage: a wide housing with its dark opening and a bail along the foot. */
function Sfp({ port, state }: GlyphProps) {
  const color = STATE_FILL[state];
  const body = filled(state) ? color : 'var(--color-surface)';
  const x = port.x + 1;
  const y = port.y + RECT_MARGIN;
  const w = port.w - 2;
  const h = port.h - RECT_MARGIN * 2;
  return (
    <>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={1}
        fill={body}
        stroke={color}
        strokeDasharray={state === 'landed' ? LANDED_DASH : undefined}
      />
      <rect
        className={styles['opening']}
        x={x + RECT_MARGIN}
        y={y + RECT_MARGIN}
        width={w - RECT_MARGIN * 2}
        height={h - RECT_MARGIN * 2 - BAIL_HEIGHT - 1}
      />
      <rect
        className={styles['bail']}
        x={x + RECT_MARGIN}
        y={y + h - RECT_MARGIN - BAIL_HEIGHT}
        width={w - RECT_MARGIN * 2}
        height={BAIL_HEIGHT}
      />
    </>
  );
}

/** A duplex fiber pair: two ferrules in one housing. */
function Fiber({ port, state }: GlyphProps) {
  const color = STATE_FILL[state];
  const body = filled(state) ? color : 'var(--color-surface)';
  const cx = port.x + port.w / 2;
  const cy = port.y + port.h / 2;
  return (
    <>
      <rect
        x={port.x + RECT_MARGIN}
        y={port.y + RECT_MARGIN}
        width={port.w - RECT_MARGIN * 2}
        height={port.h - RECT_MARGIN * 2}
        rx={CORNER_RADIUS}
        fill={body}
        stroke={color}
        strokeDasharray={state === 'landed' ? LANDED_DASH : undefined}
      />
      <circle className={styles['opening']} cx={cx - FERRULE_SPACING} cy={cy} r={FERRULE_RADIUS} />
      <circle className={styles['opening']} cx={cx + FERRULE_SPACING} cy={cy} r={FERRULE_RADIUS} />
    </>
  );
}

/** A small jack (console, USB, power): a box inset a quarter of its cell. */
function Small({ port, state }: GlyphProps) {
  const color = STATE_FILL[state];
  const body = filled(state) ? color : 'var(--color-surface)';
  const insetX = port.w / SMALL_DIVISOR;
  const insetY = port.h / SMALL_DIVISOR;
  return (
    <rect
      x={port.x + insetX}
      y={port.y + insetY}
      width={port.w - insetX * 2}
      height={port.h - insetY * 2}
      rx={CORNER_RADIUS}
      fill={body}
      stroke={color}
      strokeDasharray={state === 'landed' ? LANDED_DASH : undefined}
    />
  );
}

/** The drawn glyph of one port: its connector's shape, filled or outlined by state. */
function PortMark({
  port,
  state,
  dim,
  lit,
  strong,
  title,
  onEnter,
  onLeave,
}: {
  readonly port: FacePort;
  readonly state: PortConnectionState;
  readonly dim: boolean;
  readonly lit: boolean;
  readonly strong: boolean;
  readonly title: string;
  readonly onEnter: (() => void) | undefined;
  readonly onLeave: (() => void) | undefined;
}) {
  const shape =
    port.shape === 'fiber' ? (
      <Fiber port={port} state={state} />
    ) : port.shape === 'sfp' ? (
      <Sfp port={port} state={state} />
    ) : port.shape === 'small' ? (
      <Small port={port} state={state} />
    ) : (
      <Rj45 port={port} state={state} />
    );
  return (
    <g
      className={`${styles['port'] ?? ''} ${lit ? (styles['lit'] ?? '') : ''} ${strong ? (styles['strong'] ?? '') : ''}`}
      data-port={port.number}
      data-state={state}
      data-shape={port.shape}
      data-dim={dim ? '' : undefined}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onFocus={onEnter}
      onBlur={onLeave}
    >
      <title>{title}</title>
      {shape}
    </g>
  );
}

export function DeviceFace({
  geometry,
  state,
  dimmed,
  highlight,
  hovered,
  title,
  onPortEnter,
  onPortLeave,
  label,
  align = 'start',
}: DeviceFaceProps) {
  const active = highlight !== undefined && highlight.size > 0;
  return (
    <svg
      className={styles['face']}
      viewBox={`0 0 ${String(geometry.width)} ${String(geometry.height)}`}
      preserveAspectRatio={ASPECT_BY_ALIGN[align]}
      role="img"
      aria-label={label ?? summarize(geometry.ports, state)}
      data-active={active ? '' : undefined}
    >
      {geometry.texts?.map((text) => (
        <text key={`${String(text.x)}:${String(text.y)}`} x={text.x} y={text.y} fill="currentColor">
          {text.text}
        </text>
      ))}
      {geometry.icons?.map((icon) => {
        const path = Object.entries(ICON_PATHS).find(([name]) => name === icon.icon)?.[1];
        return (
          <g
            key={`${String(icon.x)}:${String(icon.y)}`}
            transform={`translate(${String(icon.x)} ${String(icon.y)})`}
          >
            <title>{icon.icon}</title>
            {path === undefined ? (
              <text fill="currentColor">{icon.icon}</text>
            ) : (
              <path d={path} fill="none" stroke="currentColor" />
            )}
          </g>
        );
      })}
      {geometry.ports.map((port) => (
        <PortMark
          key={port.number}
          port={port}
          state={state(port.number)}
          dim={dimmed?.(port.number) ?? false}
          lit={highlight?.has(port.number) ?? false}
          strong={hovered === port.number}
          title={
            title?.(port.number) ??
            `${port.name ?? `Port ${String(port.number)}`}: ${state(port.number)}`
          }
          onEnter={
            onPortEnter === undefined
              ? undefined
              : () => {
                  onPortEnter(port.number);
                }
          }
          onLeave={onPortLeave}
        />
      ))}
    </svg>
  );
}
