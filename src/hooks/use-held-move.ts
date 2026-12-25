// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { PLAN_SAVE_DELAY_MS } from '../constants.ts';
import { useDelayedSave } from './use-delayed-save.ts';
import type { PlanPoint } from '../../shared/plan-geometry.ts';

// A shape on a floor plan between the moment it is moved and the moment the
// server's answer is drawn. A held-down arrow key moves a shape many times a
// second: each step starts from the last one, not from where the server still
// has the shape, and the whole run of them is one save.

/** Where a shape has been moved to, before its save has been answered. */
export interface HeldMove {
  readonly id: string;
  readonly points: readonly PlanPoint[];
}

interface HeldMoves {
  /** The shape to draw somewhere other than where it was read. */
  readonly held: HeldMove | null;
  /** A move that is over (a drop): save it now. */
  readonly drop: (move: HeldMove) => void;
  /** One step of a run: save it once the steps stop. */
  readonly step: (move: HeldMove) => void;
  /** This shape is being erased: forget any move of it that is still unsaved. */
  readonly forget: (id: string) => void;
}

/**
 * Holds a moved shape where it was put, and calls `save` once per move. `save`
 * calls `release` when the move is answered, or never will be: the shape is
 * then drawn where it was read again, unless it has moved on since.
 */
export function useHeldMove(save: (move: HeldMove, release: () => void) => void): HeldMoves {
  const [held, setHeld] = useState<HeldMove | null>(null);
  const saveAndRelease = (move: HeldMove) => {
    save(move, () => {
      setHeld((current) => (current === move ? null : current));
    });
  };
  const steps = useDelayedSave(saveAndRelease, PLAN_SAVE_DELAY_MS);

  /** Another shape is moved while the last one's steps are unsaved: save those first. */
  const settleOther = (id: string) => {
    if (steps.waiting()?.id === id) {
      steps.forget();
    } else {
      steps.flush();
    }
  };

  return {
    held,
    drop: (move) => {
      settleOther(move.id);
      setHeld(move);
      saveAndRelease(move);
    },
    step: (move) => {
      settleOther(move.id);
      setHeld(move);
      steps.later(move);
    },
    forget: (id) => {
      if (steps.waiting()?.id === id) {
        steps.forget();
      }
      setHeld((current) => (current?.id === id ? null : current));
    },
  };
}
