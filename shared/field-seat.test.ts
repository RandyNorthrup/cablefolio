// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  CAPTURE_TEMPLATES,
  fieldOracle,
  READ_METHODS,
  REFUSED_READ_TEMPLATES,
} from '../test/field-oracle.ts';
import { fieldSeatMay } from './field-seat.ts';

// The field seat's boundary as a property: for any method and any path,
// `fieldSeatMay` agrees with the oracle written from the approved list in plain
// route templates (test/field-oracle.ts) — capture writes allowed, the
// organization's own reads refused, a person's own account kept, API tokens
// never. The generator is seeded, so a failure names a request that reproduces.

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

/** A small seeded generator (xorshift32), so every run asks the same requests. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4_294_967_296;
  };
}

/** The words routes are made of, real and near-real, an id, and nothing. */
const WORDS = [
  'api',
  'users',
  'me',
  'tokens',
  'clients',
  'properties',
  'rooms',
  'racks',
  'items',
  'drops',
  'photos',
  'readings',
  'attachments',
  'nfc-tags',
  'checklists',
  'checklist-items',
  'signoff',
  'work-orders',
  'audit-walk',
  'verify',
  'finish',
  'export',
  'export.csv',
  'export.xlsx',
  'resources',
  'exposure',
  'exposure.csv',
  'invitations',
  'audit',
  'webhooks',
  'organization',
  'billing',
  'openapi.json',
  'batch',
  'notes',
  'move',
  'duplicate',
  'archive',
  'reveal',
  'vault',
  'naming',
  'presets',
  'mfa',
  'id-7',
  '42',
  '',
  'API',
  'Photos',
  '..',
];
const GENERATED = 20_000;
const MAX_SEGMENTS = 6;
/** The share of wandering paths that start where the API does. */
const UNDER_API = 0.9;
/** The share of generated requests made from an approved route, as it is or a step off it. */
const NEAR_MISSES = 0.4;

describe('the field seat’s boundary, as a property', () => {
  it('allows every capture route, and refuses its neighbors', () => {
    for (const entry of CAPTURE_TEMPLATES) {
      const [method = '', template = ''] = entry.split(' ');
      const path = template.replaceAll(':id', 'abc');
      expect(fieldSeatMay(method, path), `allowed: ${entry}`).toBe(true);
      // The same path by any other write, or a step further, is not capture.
      for (const other of METHODS.filter((verb) => verb !== method && !READ_METHODS.has(verb))) {
        expect(fieldSeatMay(other, path), `${other} ${path}`).toBe(false);
      }
      expect(fieldSeatMay(method, `${path}/`), `${method} ${path}/`).toBe(false);
      expect(fieldSeatMay(method, `${path}/extra`), `${method} ${path}/extra`).toBe(false);
      expect(fieldSeatMay(method, path.replace('/api/', '/api/x/')), `${method} nested`).toBe(
        false,
      );
    }
  });

  it('refuses the reads that run the organization, and API tokens however they are asked for', () => {
    for (const template of REFUSED_READ_TEMPLATES) {
      const path = template.replaceAll(':id', 'abc').replace('/**', '');
      expect(fieldSeatMay('GET', path), `GET ${path}`).toBe(false);
    }
    expect(fieldSeatMay('GET', '/api/users/me/tokens')).toBe(false);
    expect(fieldSeatMay('POST', '/api/users/me/tokens')).toBe(false);
    expect(fieldSeatMay('DELETE', '/api/users/u1/tokens/t1')).toBe(false);
    expect(fieldSeatMay('GET', '/api/audit/export.csv')).toBe(false);
    expect(fieldSeatMay('GET', '/api/organization/billing/plans')).toBe(false);
  });

  it('reads the map and keeps a person’s own account', () => {
    expect(fieldSeatMay('GET', '/api/properties/p1/offline')).toBe(true);
    expect(fieldSeatMay('GET', '/api/sync/manifest')).toBe(true);
    expect(fieldSeatMay('GET', '/api/organization')).toBe(true);
    expect(fieldSeatMay('GET', '/api/vault/v1/reveal')).toBe(true);
    expect(fieldSeatMay('PATCH', '/api/users/me')).toBe(true);
    expect(fieldSeatMay('POST', '/api/users/me/password')).toBe(true);
    expect(fieldSeatMay('POST', '/api/users/me/organizations/switch')).toBe(true);
  });

  it(`agrees with the approved list on ${String(GENERATED)} generated requests`, () => {
    const random = seeded(20_261_114);
    const pick = <T>(list: readonly T[]): T => {
      const chosen = list[Math.floor(random() * list.length)];
      if (chosen === undefined) {
        throw new Error('Nothing to pick from');
      }
      return chosen;
    };
    /** Any words, mostly under the API. */
    const wandering = (): [string, string] => {
      const length = 1 + Math.floor(random() * MAX_SEGMENTS);
      const segments = Array.from({ length }, () => pick(WORDS));
      return [pick(METHODS), `/${random() < UNDER_API ? 'api/' : ''}${segments.join('/')}`];
    };
    /** An approved capture route, as it is or one step off it: the near misses. */
    const nearMiss = (): [string, string] => {
      const [verb = '', template = ''] = pick(CAPTURE_TEMPLATES).split(' ');
      const path = template.replaceAll(':id', pick(['abc', '42', '']));
      const step = pick(['as-is', 'longer', 'shorter', 'method', 'deeper']);
      if (step === 'longer') {
        return [verb, `${path}/${pick(WORDS)}`];
      }
      if (step === 'shorter') {
        return [verb, path.replace(/\/[^/]*$/u, '')];
      }
      if (step === 'method') {
        return [pick(METHODS), path];
      }
      return step === 'deeper'
        ? [verb, path.replace('/api/', `/api/${pick(WORDS)}/`)]
        : [verb, path];
    };
    let allowedWrites = 0;
    for (let count = 0; count < GENERATED; count += 1) {
      const [method, path] = random() < NEAR_MISSES ? nearMiss() : wandering();
      const expected = fieldOracle(method, path);
      expect(fieldSeatMay(method, path), `${method} ${path}`).toBe(expected);
      if (expected && !READ_METHODS.has(method)) {
        allowedWrites += 1;
      }
    }
    // The generator reaches the allowed writes, not only the refusals.
    expect(allowedWrites).toBeGreaterThan(0);
  });
});
