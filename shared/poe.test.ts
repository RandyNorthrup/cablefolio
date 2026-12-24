// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { poeBudgetWatts, poeFigure, poeWattsUsed, roundWatts } from './poe.ts';

const port = { number: 1, label: '', vlan: '', connectedTo: '', poe: true };

describe('PoE figures', () => {
  it('adds up what the ports draw, counting a port without a figure as none', () => {
    expect(
      poeWattsUsed({
        ports: [
          { ...port, poeWatts: 15.4 },
          { ...port, number: 2 },
          { ...port, number: 3, poeWatts: 30 },
        ],
      }),
    ).toBe(45.4);
    expect(poeWattsUsed({ ports: [] })).toBe(0);
    expect(poeWattsUsed({})).toBe(0);
    expect(poeWattsUsed({ ports: 'junk' })).toBe(0);
    expect(poeBudgetWatts({ poeBudgetWatts: 370 })).toBe(370);
    expect(poeBudgetWatts({ poeBudgetWatts: '370' })).toBe(0);
    expect(poeBudgetWatts({})).toBe(0);
  });

  it('says the draw against the budget for a switch, and nothing when there is nothing', () => {
    expect(
      poeFigure({
        type: 'switch',
        details: { poeBudgetWatts: 370, ports: [{ ...port, poeWatts: 45 }] },
      }),
    ).toBe('45 of 370 W');
    expect(poeFigure({ type: 'switch', details: { poeBudgetWatts: 370 } })).toBe('0 of 370 W');
    expect(poeFigure({ type: 'switch', details: { ports: [{ ...port, poeWatts: 45 }] } })).toBe(
      '45 W drawn',
    );
    expect(poeFigure({ type: 'switch', details: { ports: [port] } })).toBeNull();
    // Tenths added as binary floats (0.1 + 0.2) still read as the tenths they are.
    expect(
      poeFigure({
        type: 'switch',
        details: {
          poeBudgetWatts: 370,
          ports: [
            { ...port, poeWatts: 0.1 },
            { ...port, number: 2, poeWatts: 0.2 },
          ],
        },
      }),
    ).toBe('0.3 of 370 W');
    // Only a switch supplies PoE from a budget; a router's ports carry no figure.
    expect(
      poeFigure({ type: 'router', details: { ports: [{ ...port, poeWatts: 45 }] } }),
    ).toBeNull();
  });

  it('rounds a total of draws to the tenth of a watt a port records', () => {
    // The demo dashboard printed "56.099999999999994 of 2220 W drawn".
    expect(roundWatts(56.099999999999994)).toBe(56.1);
    expect(roundWatts(0.1 + 0.2)).toBe(0.3);
    expect(roundWatts(45)).toBe(45);
    expect(roundWatts(0)).toBe(0);
  });
});
