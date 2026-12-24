// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { isSafeHttpUrl } from '../../shared/schemas/common.ts';
import styles from '../styles/facts.module.css';

export interface Fact {
  readonly label: string;
  readonly value: string;
  /** Optional safe external http(s) URL linking the value (e.g. a PSA ticket). */
  readonly href?: string | undefined;
  /**
   * The value reads as a sentence (an address, the way in, the hours), so it
   * takes the room of two facts rather than a column a few words wide.
   */
  readonly wide?: boolean | undefined;
  /**
   * The value is a count, so a table sets its column against the end, where
   * figures of different lengths line up digit under digit.
   */
  readonly numeric?: boolean | undefined;
}

/** The facts that say something: one with no value is not drawn. */
export function recordedFacts(facts: readonly Fact[]): readonly Fact[] {
  return facts.filter((fact) => fact.value !== '');
}

/** What is recorded about a thing, each fact's label over its value, on the one grid. */
export function Facts({ facts }: { readonly facts: readonly Fact[] }) {
  return (
    <dl className={styles['grid']}>
      {recordedFacts(facts).map((fact) => (
        <div
          key={fact.label}
          className={styles['fact']}
          data-wide={fact.wide === true ? '' : undefined}
        >
          <dt>{fact.label}</dt>
          <dd>
            {fact.href !== undefined && isSafeHttpUrl(fact.href) ? (
              <a href={fact.href} target="_blank" rel="noopener noreferrer">
                {fact.value}
              </a>
            ) : (
              fact.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
