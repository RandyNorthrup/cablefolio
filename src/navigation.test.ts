// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { NODE_TYPES } from '../shared/schemas/common.ts';
import {
  nodeHref,
  nodeIdAt,
  pageAt,
  pathwaysHref,
  RECORD_SECTIONS,
  recordSection,
  sectionHref,
  vlanHref,
} from './navigation.ts';

const ID = '11111111-1111-4111-8111-111111111111';

describe('record addresses', () => {
  it('gives every part of every kind of record an address that reads back as that part', () => {
    for (const type of NODE_TYPES) {
      for (const section of RECORD_SECTIONS[type]) {
        const href = sectionHref(type, ID, section);
        expect(href).toBe(`${nodeHref(type, ID)}/${section}`);
        expect(recordSection(type, section)).toBe(section);
        // Every part is the same page, so moving between two keeps the scroll and the focus.
        expect(pageAt(href)).toBe(nodeHref(type, ID));
        expect(nodeIdAt(href)).toBe(ID);
      }
    }
  });

  it('names no part a kind of record does not have', () => {
    expect(recordSection('client', 'plan')).toBeUndefined();
    expect(recordSection('item', 'reports')).toBeUndefined();
    expect(recordSection('drop', '')).toBeUndefined();
  });

  it('leaves a page of its own under a record as a page of its own', () => {
    // The ports page and the pathways page are not tabs of the record above them.
    expect(pageAt(`/items/${ID}/ports`)).toBe(`/items/${ID}/ports`);
    expect(pageAt(pathwaysHref(ID))).toBe(pathwaysHref(ID));
    expect(nodeIdAt(pathwaysHref(ID))).toBe(ID);
    expect(pageAt('/racks')).toBe('/racks');
    expect(nodeIdAt('/racks')).toBeNull();
    // Each kind of record on Resources is a part of the one page.
    expect(pageAt('/resources/devices')).toBe('/resources');
  });

  it('gives a VLAN a page of its own, which is no part of a record', () => {
    expect(vlanHref(ID)).toBe(`/vlans/${ID}`);
    expect(nodeIdAt(vlanHref(ID))).toBeNull();
  });
});
