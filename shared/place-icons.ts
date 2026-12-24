// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { IconName } from './icons.ts';
import type { PropertyKind } from './schemas/property.ts';

// Which glyph a place gets. A property is drawn as what it is; a client is
// drawn as a home only when every one of its properties is a home, and as
// a business otherwise (including a client with no properties yet, and a
// client with both kinds: the office is the safer default for a company
// that also looks after its owner's house).

export const PROPERTY_KIND_ICONS: Readonly<Record<PropertyKind, IconName>> = {
  business: 'building',
  residential: 'home',
};

/** The glyph for one property. */
export function propertyIcon(kind: PropertyKind): IconName {
  return PROPERTY_KIND_ICONS[kind];
}

/** The glyph for a client, from the kinds of its properties. */
export function clientIcon(kinds: readonly PropertyKind[]): IconName {
  return kinds.length > 0 && kinds.every((kind) => kind === 'residential')
    ? PROPERTY_KIND_ICONS.residential
    : PROPERTY_KIND_ICONS.business;
}
