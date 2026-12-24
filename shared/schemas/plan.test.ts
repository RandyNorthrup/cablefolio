// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  clampFraction,
  isPlanImage,
  PLAN_PIN_NODE_TYPES,
  planPinFractionSchema,
  planPinInputSchema,
  planPinNodeTypeSchema,
  planPinPercent,
  planPinSchema,
} from './plan.ts';

// The shape of a pin: what it may point at, where it may sit, and which
// files count as a plan the app can draw pins on.

const ID = '11111111-1111-4111-8111-111111111111';
const AT = '2026-09-06T00:00:00.000Z';

const pin = {
  id: ID,
  attachmentId: ID,
  nodeType: 'item' as const,
  nodeId: ID,
  x: 0.25,
  y: 0.75,
  name: 'Core switch',
  path: [{ type: 'client' as const, id: ID, name: 'Acme' }],
  createdAt: AT,
  updatedAt: AT,
};

describe('what a pin points at', () => {
  it('accepts a device, a rack, and a run, and nothing a plan is of', () => {
    expect([...PLAN_PIN_NODE_TYPES]).toEqual(['item', 'rack', 'drop']);
    for (const type of PLAN_PIN_NODE_TYPES) {
      expect(z.parse(planPinNodeTypeSchema, type)).toBe(type);
    }
    for (const type of ['room', 'property', 'client', '', 'Item']) {
      expect(() => z.parse(planPinNodeTypeSchema, type)).toThrow();
    }
  });
});

describe('where a pin may sit', () => {
  it('takes a fraction of the image and refuses anything off it', () => {
    for (const value of [0, 0.5, 1]) {
      expect(z.parse(planPinFractionSchema, value)).toBe(value);
    }
    for (const value of [-0.001, 1.001, 2, Number.NaN, Number.POSITIVE_INFINITY, '0.5', null]) {
      expect(() => z.parse(planPinFractionSchema, value)).toThrow();
    }
  });

  it('takes exactly x and y in a place-or-move body', () => {
    expect(z.parse(planPinInputSchema, { x: 0.1, y: 0.2 })).toEqual({ x: 0.1, y: 0.2 });
    for (const body of [{ x: 0.1 }, { y: 0.2 }, { x: 0.1, y: 0.2, z: 0.3 }, {}]) {
      expect(() => z.parse(planPinInputSchema, body)).toThrow();
    }
  });

  it('carries the pinned node’s name and path back to the app', () => {
    expect(z.parse(planPinSchema, pin)).toEqual(pin);
    expect(() => z.parse(planPinSchema, { ...pin, nodeType: 'room' })).toThrow();
    expect(() => z.parse(planPinSchema, { ...pin, x: 1.5 })).toThrow();
    expect(() =>
      z.parse(planPinSchema, { ...pin, path: [{ type: 'client', id: 'nope' }] }),
    ).toThrow();
  });
});

describe('which files are plans', () => {
  it('is an image of kind plan, and nothing else', () => {
    expect(isPlanImage({ kind: 'plan', contentType: 'image/png' })).toBe(true);
    expect(isPlanImage({ kind: 'plan', contentType: 'image/jpeg' })).toBe(true);
    expect(isPlanImage({ kind: 'plan', contentType: 'application/pdf' })).toBe(false);
    expect(isPlanImage({ kind: 'other', contentType: 'image/png' })).toBe(false);
    expect(isPlanImage({ kind: 'manual', contentType: 'application/pdf' })).toBe(false);
  });
});

describe('drawing a fraction', () => {
  it('writes it as a percentage of the image', () => {
    expect(planPinPercent(0)).toBe('0%');
    expect(planPinPercent(0.25)).toBe('25%');
    expect(planPinPercent(1)).toBe('100%');
    expect(planPinPercent(0.125)).not.toBe('12%');
  });

  it('pulls a drag or a nudge back inside the image', () => {
    expect(clampFraction(-0.4)).toBe(0);
    expect(clampFraction(1.4)).toBe(1);
    expect(clampFraction(0.4)).toBe(0.4);
  });
});
