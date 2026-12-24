// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { webhookUrlProblem } from './webhook.ts';

// Where the Worker may be told to send a request. An address inside a private
// network is refused however it is written: as four numbers, as one, in
// hexadecimal, in octal, or wrapped in IPv6.

const octet = fc.nat(255);
/** The networks nothing outside may be sent to, as the first octets that name them. */
const privateAddress = fc.oneof(
  fc.tuple(fc.constantFrom(0, 10, 127), octet, octet, octet),
  fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), octet, octet),
  fc.tuple(fc.constant(192), fc.constant(168), octet, octet),
  fc.tuple(fc.constant(169), fc.constant(254), octet, octet),
  fc.tuple(fc.constant(100), fc.integer({ min: 64, max: 127 }), octet, octet),
);

type Address = readonly [number, number, number, number];

const asNumber = ([a, b, c, d]: Address) => ((a * 256 + b) * 256 + c) * 256 + d;
const hex = (value: number) => value.toString(16).padStart(2, '0');

const SPELLINGS: readonly ((address: Address) => string)[] = [
  (address) => address.join('.'),
  (address) => String(asNumber(address)),
  (address) => `0x${asNumber(address).toString(16)}`,
  (address) => address.map((part) => `0x${hex(part)}`).join('.'),
  (address) => address.map((part) => `0${part.toString(8)}`).join('.'),
  ([a, b, c, d]) => `[::ffff:${String(a)}.${String(b)}.${String(c)}.${String(d)}]`,
  ([a, b, c, d]) => `[::ffff:${hex(a)}${hex(b)}:${hex(c)}${hex(d)}]`,
];

describe('a webhook address, fuzzed', () => {
  it('never points into a private network, however the address is spelled', async () => {
    await fc.assert(
      fc.property(
        privateAddress,
        fc.constantFrom(...SPELLINGS),
        fc.webPath(),
        (address, spell, path) => {
          expect(webhookUrlProblem(`https://${spell(address)}${path}`)).not.toBeNull();
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('is taken when it is an https address of a public host', async () => {
    await fc.assert(
      fc.property(fc.domain(), fc.webPath(), (host, path) => {
        expect(webhookUrlProblem(`https://${host}${path}`)).toBeNull();
        expect(webhookUrlProblem(`http://${host}${path}`)).toBe('Must start with https://');
      }),
    );
  });

  it('answers any text with a reason or with null, and never throws', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (text) => {
        const problem = webhookUrlProblem(text);
        expect(problem === null || problem.length > 0).toBe(true);
      }),
    );
  });
});
