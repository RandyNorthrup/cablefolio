// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { usePopover } from '../hooks/use-dismiss.ts';
import { useElementWidth } from '../hooks/use-element-width.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { Icon } from './Icon.tsx';
import styles from './TabStrip.module.css';

// A row of links between the parts of a page: a node's own (RecordNav), the
// kinds of record on Resources. They are links and not tabs, so one can be
// opened beside another, sent to someone, and gone back to; the one being read
// carries aria-current. The row is one line at every width. What does not fit
// — most of a property's parts on a phone — is behind More at its end, where a
// row that scrolled sideways would hide that there is any more.

export interface Tab {
  readonly href: string;
  readonly label: string;
  readonly current: boolean;
}

/**
 * Which tabs a row of `room` pixels holds, by their widths: all of them, or as
 * many from the start as leave room for More (`more` wide). The current one is
 * always among them, in the last place when it would not have made it.
 */
export function tabsThatFit(
  widths: readonly number[],
  room: number,
  more: number,
  current: number,
): readonly number[] {
  const all = widths.map((_width, index) => index);
  const total = (shown: readonly number[]) =>
    shown.reduce((sum, index) => sum + (widths[index] ?? 0), 0);
  if (total(all) <= room) {
    return all;
  }
  for (let count = all.length - 1; count > 0; count -= 1) {
    const first = all.slice(0, count);
    const shown = first.includes(current) ? first : [...first.slice(0, -1), current];
    if (total(shown) <= room - more) {
      return shown;
    }
  }
  return [current];
}

/** How far, in pixels, a drawn tab may be from its measured width: the browser's own rounding. */
const WIDTH_TOLERANCE = 0.5;

interface TabStripProps {
  /** What the links are between: "Parts of this page", "Record types". */
  readonly label: string;
  readonly tabs: readonly Tab[];
}

export function TabStrip({ label, tabs }: TabStripProps) {
  const current = tabs.findIndex((tab) => tab.current);
  const [frameRef, room] = useElementWidth(true);
  const listRef = useRef<HTMLUListElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const { open, setOpen, id: menuId, rootRef } = usePopover(moreRef);
  // Each tab's width, read while every one of them is drawn, and More's; null
  // while they are drawn to be read.
  const [measured, setMeasured] = useState<{ widths: readonly number[]; more: number } | null>(
    null,
  );
  // A tab chosen from the menu leaves the menu for the row, taking the focus.
  const chosen = useRef(false);
  useLayoutEffect(() => {
    if (measured === null) {
      const entries = [...(listRef.current?.children ?? [])];
      setMeasured({
        widths: entries.map((entry) => entry.getBoundingClientRect().width),
        more: moreRef.current?.getBoundingClientRect().width ?? 0,
      });
    }
  }, [measured]);
  // Wider words (a reader's own text spacing, a larger font) change the tabs
  // and not the row, so a tab off its measured width has them all read again.
  useEffect(() => {
    const list = listRef.current;
    if (measured === null || list === null || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      const moved = [...list.querySelectorAll('li')].some((entry) => {
        const width = measured.widths[Number(entry.dataset['index'])] ?? 0;
        return Math.abs(entry.getBoundingClientRect().width - width) > WIDTH_TOLERANCE;
      });
      if (moved) {
        setMeasured(null);
      }
    });
    observer.observe(list);
    return () => {
      observer.disconnect();
    };
  }, [measured]);
  useLayoutEffect(() => {
    if (chosen.current) {
      chosen.current = false;
      listRef.current?.querySelector<HTMLElement>('[aria-current]')?.focus();
    }
  }, [current]);
  const shown =
    measured === null
      ? tabs.map((_tab, index) => index)
      : tabsThatFit(measured.widths, room, measured.more, current);
  const rest = tabs.filter((_tab, index) => !shown.includes(index));
  return (
    <nav className={styles['nav']} aria-label={label} data-tab-strip="">
      <div ref={frameRef} className={styles['frame']}>
        <ul ref={listRef} className={styles['list']}>
          {shown.map((index) => {
            const tab = tabs[index];
            return tab === undefined ? null : (
              <li key={tab.href} data-index={index}>
                <Link
                  className={styles['tab']}
                  href={tab.href}
                  aria-current={tab.current ? 'page' : undefined}
                >
                  {tab.label}
                </Link>
              </li>
            );
          })}
        </ul>
        {measured !== null && rest.length === 0 ? null : (
          <div ref={rootRef} className={styles['more']}>
            <button
              ref={moreRef}
              className={styles['tab']}
              type="button"
              aria-expanded={open}
              aria-controls={menuId}
              onClick={() => {
                setOpen((was) => !was);
              }}
            >
              {t('record_nav.more')}
              <Icon name="chevron-down" size="1rem" />
            </button>
            <ul
              id={menuId}
              className={`${surfaces['popover'] ?? ''} ${styles['menu'] ?? ''}`}
              hidden={!open}
            >
              {rest.map((tab) => (
                <li key={tab.href}>
                  <Link
                    className={surfaces['menu-link']}
                    href={tab.href}
                    onClick={() => {
                      chosen.current = true;
                      setOpen(false);
                    }}
                  >
                    {tab.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </nav>
  );
}
