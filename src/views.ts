// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { IconName } from './components/Icon.tsx';

// The views: the clients, then what is seen across all of them. The bar and the
// command palette list the same ones, by the same words and glyphs.

export interface View {
  readonly href: string;
  readonly label: string;
  readonly icon: IconName;
  /** Whether the page at `path` is this view, for marking its link current. */
  readonly current: (path: string) => boolean;
}

/** A page of something a client has: every node, and the work and the documents that hang off one. */
const IN_A_CLIENT =
  /^\/(?:clients|properties|rooms|racks|items|drops|checklists|work-orders|vlans|imports)\//u;

/**
 * Where there is to go, first on the bar and at every width: the clients, then
 * what is seen across all of them. A rack's own page is a node in a client's
 * tree, not the Racks list, so only the list marks Racks current.
 */
export const VIEWS: readonly View[] = [
  {
    href: '/',
    label: 'Clients',
    icon: 'building',
    current: (path) => path === '/' || IN_A_CLIENT.test(path),
  },
  {
    href: '/resources',
    label: 'Resources',
    icon: 'layers',
    current: (path) => path === '/resources' || path.startsWith('/resources/'),
  },
  { href: '/racks', label: 'Racks', icon: 'rack', current: (path) => path === '/racks' },
  { href: '/stock', label: 'Stock', icon: 'box', current: (path) => path === '/stock' },
  { href: '/map', label: 'Property map', icon: 'map-pin', current: (path) => path === '/map' },
];
