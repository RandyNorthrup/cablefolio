// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useLayoutEffect, useState } from 'react';
import styles from './PageLayout.module.css';

// A node page's two columns. The main column is the header and the data the
// page is for; the aside is what every node carries alongside — photos, files,
// notes, tags, who is responsible, history, the report. On a wide screen they
// sit side by side and the page fills the room it has; below that the aside
// follows the main column, which is the order a phone reads.

interface PageLayoutProps {
  readonly children: ReactNode;
  /**
   * The page's trail and heading, across both columns: a readable page's, which
   * must keep to the readable width with the columns under it.
   */
  readonly head?: ReactNode;
  /** The sections that sit beside the main column on a wide screen. */
  readonly aside?: ReactNode;
  /**
   * A page of settings or of one list of rows (accounts, tokens, the recycle
   * bin): held to a readable width rather than the whole screen, so on a 3440px
   * monitor a row's buttons sit beside its words instead of 2,500px away, and a
   * form's fields are as wide as what goes in them. A page of wide tables
   * (Resources) leaves this off and keeps the room. On the widest screens the
   * readable column is centered in the room beside the rail. A readable page
   * may still have an aside (an article and its review): it sits beside the
   * text, inside the readable width.
   */
  readonly readable?: boolean | undefined;
  /**
   * The page has no navigation rail beside it (the client portal), so its two
   * columns fit from a narrower screen: from 64rem rather than 100rem. A 1280px
   * screen gave the portal's 1140px page one column, its contact cards and
   * report as wide as the page with their words in the first 330px.
   */
  readonly noRail?: boolean | undefined;
  /**
   * Below the width where the columns sit side by side, the aside comes before
   * the main column instead of after it: for a reference whose aside is how to
   * read it — how to authenticate, and an index of its groups — rather than
   * what a node carries alongside. After three hundred operations it was
   * 16,000px down a phone. Beside the main column it is still on the right.
   */
  readonly asideFirst?: boolean | undefined;
}

/** The app bar's height and the gap kept under it: what a pinned aside sits below. */
const PINNED_TOP_REM = 5;

/**
 * Whether the aside fits the screen below the app bar, so it can stay pinned as
 * the page scrolls. One taller than the screen was held to the screen's height
 * with its own scrollbar, and its lower sections — Responsible person,
 * Relationships, History — sat cut off below the fold where scrolling the page
 * never reached them. Taller, it now scrolls with the page instead.
 */
function useFitsScreen(aside: HTMLDivElement | null): boolean {
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    if (aside === null) {
      return;
    }
    const measure = (): void => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      setFits(aside.scrollHeight <= window.innerHeight - PINNED_TOP_REM * rem);
    };
    measure();
    // jsdom has no ResizeObserver; there the window's size is all there is to hear.
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(aside);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [aside]);
  return fits;
}

/**
 * Neighboring sections of a node page's main column — a room's racks, its cable
 * drops and its sub-rooms; a client's WLANs and circuits — side by side once
 * the column has the room, one after another below that: two from 80rem, three
 * from 120rem. Each across the whole of a 3440px screen, a three-column table
 * spread its cells 800px apart and an empty section's box ran 2,500px; the wide
 * screen is filled with columns instead.
 */
export function Abreast({ children }: { readonly children: ReactNode }) {
  return (
    <div className={styles['abreast']}>
      <div className={styles['abreast-row']}>{children}</div>
    </div>
  );
}

/**
 * Two stacks of sections side by side where there is room, the first over the
 * second where there is not: a part of a page made of short sections — its
 * documents beside its photos, its reports beside who they are shared with. Each
 * stack runs at its own pace, so a short section is followed by the next one
 * and not by the hole a taller neighbor would leave under it.
 */
export function Columns({
  first,
  second,
}: {
  readonly first: ReactNode;
  readonly second: ReactNode;
}) {
  return (
    <div className={styles['abreast']}>
      <div className={styles['columns']}>
        <div className={styles['main']}>{first}</div>
        <div className={styles['main']}>{second}</div>
      </div>
    </div>
  );
}

export function PageLayout({
  children,
  head,
  aside,
  readable = false,
  noRail = false,
  asideFirst = false,
}: PageLayoutProps) {
  const [asideNode, setAsideNode] = useState<HTMLDivElement | null>(null);
  const pinned = useFitsScreen(asideNode);
  const main = <div className={styles['main']}>{children}</div>;
  const side =
    aside === undefined ? null : (
      <div
        ref={setAsideNode}
        className={styles['aside']}
        data-page-aside=""
        data-pinned={pinned ? '' : undefined}
      >
        {aside}
      </div>
    );
  return (
    <div
      className={styles['page']}
      data-readable={readable ? '' : undefined}
      data-no-rail={noRail ? '' : undefined}
      data-aside-first={asideFirst && side !== null ? '' : undefined}
    >
      {head === undefined ? null : <div className={styles['head']}>{head}</div>}
      {/* The order a phone reads, which a screen reader follows at every width. */}
      {asideFirst ? side : main}
      {asideFirst ? main : side}
    </div>
  );
}
