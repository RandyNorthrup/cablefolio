// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { clientIcon } from '../../shared/place-icons.ts';
import type { IconName } from '../../shared/icons.ts';
import type { ClientSummary } from '../../shared/schemas/responses.ts';

/**
 * The client list carries counts, not kinds: a client is drawn as a home
 * when every one of its properties is one, the same rule
 * `shared/place-icons.ts` applies to the kinds themselves.
 */
export function clientIconFromSummary(summary: ClientSummary): IconName {
  const kinds = [
    ...Array.from({ length: summary.residential }, () => 'residential' as const),
    ...Array.from({ length: summary.properties - summary.residential }, () => 'business' as const),
  ];
  return clientIcon(kinds);
}
