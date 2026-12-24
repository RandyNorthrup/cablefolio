// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { IDS } from './fixtures.ts';

// The choices a run form offers in the fixture site: where a run starts.

export const dropOrigins = [
  { type: 'item' as const, id: IDS.panel, label: 'Device: Panel A (Rack 1)' },
  { type: 'room' as const, id: IDS.room, label: 'Room: Server closet' },
];
