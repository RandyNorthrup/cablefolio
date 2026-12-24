// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SHOT_DESKTOP_HALF_WIDTH, SHOT_DESKTOP_WIDTH, SHOT_PHONE_WIDTH } from '../constants.ts';
import type { ScreenName } from './types.ts';

// The app screenshots the site shows. site/e2e/screens.spec.ts captures each
// one from the app's dev server with the demo estate (npm run site:shots), in
// the light and the dark theme, and writes WebP files to site/public/screens/:
//
//   <name>-<theme>-<width>.webp   desktop shots at 1440 and 720 pixels wide,
//                                 phone shots at 786 (393 at 2×)
//
// The build fails when a file named here is missing (site/src/screens.ts), so
// a page can never show a broken picture.

export type ScreenFrame = 'desktop' | 'phone';

export interface Screen {
  readonly name: ScreenName;
  readonly frame: ScreenFrame;
  /** What the picture shows, for a reader who cannot see it. */
  readonly alt: string;
}

export const SCREENS: Readonly<Record<ScreenName, Screen>> = {
  dashboard: {
    name: 'dashboard',
    frame: 'desktop',
    alt: 'The Cablefolio dashboard: totals across every client, what needs attention, activity, and the client list.',
  },
  rack: {
    name: 'rack',
    frame: 'desktop',
    alt: 'A 42U rack elevation, front face: patch panels and switches with their connected ports in green, cable managers, an NVR, and a NAS, each at its rack units.',
  },
  ports: {
    name: 'ports',
    frame: 'desktop',
    alt: 'A 48-port switch faceplate with each port colored by state, and its labels, VLANs, PoE, and what each port reaches.',
  },
  'cable-run': {
    name: 'cable-run',
    frame: 'desktop',
    alt: 'A cable run page: cable ID, length, cable type, both ends, and its certification tester readings, one of them failed.',
  },
  'floor-plan': {
    name: 'floor-plan',
    frame: 'desktop',
    alt: 'A drawn floor plan with rooms outlined, devices pinned in their rooms, and cable runs drawn between them in their cable colors.',
  },
  topology: {
    name: 'topology',
    frame: 'desktop',
    alt: 'A topology map of a client’s network, drawn from the internet down, devices boxed by room and links colored by medium.',
  },
  'topology-wiring': {
    name: 'topology-wiring',
    frame: 'desktop',
    alt: 'The wiring view of a topology map, every cable run colored by its cable type, with a legend.',
  },
  labels: {
    name: 'labels',
    frame: 'desktop',
    alt: 'A sheet of printable labels for racks, devices, and runs, each with a QR code, a name, and the lines chosen to print.',
  },
  report: {
    name: 'report',
    frame: 'desktop',
    alt: 'The first page of a property’s as-built report: documentation score, contacts, networks, and counts of rooms, racks, devices, and runs.',
  },
  checklist: {
    name: 'checklist',
    frame: 'desktop',
    alt: 'A commissioning checklist: finished steps with who did each and when, a step that needs a photo first, and the steps still to do.',
  },
  portal: {
    name: 'portal',
    frame: 'desktop',
    alt: 'The client portal: a customer’s properties, their service requests, the people to call, and the report to view or download.',
  },
  'api-reference': {
    name: 'api-reference',
    frame: 'desktop',
    alt: 'The API reference inside the app: endpoints grouped by area, with their parameters and responses.',
  },
  security: {
    name: 'security',
    frame: 'desktop',
    alt: 'Account security settings: the authenticator-app second factor and the list of signed-in devices.',
  },
  offline: {
    name: 'offline',
    frame: 'desktop',
    alt: 'The offline page: properties kept on the device, with their size, when they were kept, and buttons to refresh or forget them.',
  },
  'phone-property': {
    name: 'phone-property',
    frame: 'phone',
    alt: 'A property on a phone: its address, parking, how to get in, hours, and buttons for directions, with the links to its other parts above.',
  },
  'phone-rack': {
    name: 'phone-rack',
    frame: 'phone',
    alt: 'A rack elevation on a phone, scrolled to its contents.',
  },
  'phone-cable-run': {
    name: 'phone-cable-run',
    frame: 'phone',
    alt: 'A cable run and its tester readings on a phone.',
  },
};

/** The widths each frame is written at, in pixels; the first is the largest. */
export const SCREEN_WIDTHS: Readonly<Record<ScreenFrame, readonly number[]>> = {
  desktop: [SHOT_DESKTOP_WIDTH, SHOT_DESKTOP_HALF_WIDTH],
  phone: [SHOT_PHONE_WIDTH],
};

/** The pixel size of each frame's largest picture: the viewport times the pixel ratio. */
export const SCREEN_SIZES: Readonly<
  Record<ScreenFrame, { readonly width: number; readonly height: number }>
> = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 786, height: 1704 },
};

export const SCREEN_THEMES = ['light', 'dark'] as const;
export type ScreenTheme = (typeof SCREEN_THEMES)[number];

/** A screenshot's file under site/public/screens/. */
export function screenFile(name: ScreenName, theme: ScreenTheme, width: number): string {
  return `screens/${name}-${theme}-${String(width)}.webp`;
}

/** A screenshot's largest light picture: what the structured data names. */
export function primaryScreenFile(name: ScreenName): string {
  const frame = SCREENS[name].frame;
  return screenFile(name, 'light', SCREEN_WIDTHS[frame][0] ?? SCREEN_SIZES[frame].width);
}
