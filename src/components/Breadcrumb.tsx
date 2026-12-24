// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef } from 'react';
import { Link } from 'wouter';
import { usePopover } from '../hooks/use-dismiss.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, parentEntry } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import styles from './Breadcrumb.module.css';
import { Icon } from './Icon.tsx';
import type { PathEntry } from '../../shared/schemas/common.ts';

interface BreadcrumbProps {
  readonly path: readonly PathEntry[];
  /**
   * Where the back arrow leads when the page was opened from one part of its
   * container's page: a checklist goes back to the property's work. The
   * container's own page when left out.
   */
  readonly back?: string;
}

/** How many crumbs at the end of the trail a phone always shows: the parent and the page. */
const SHOWN_AT_END = 2;

/**
 * The crumbs between "Clients" and the page's parent, behind one "…" on a phone
 * (Breadcrumb.module.css hides them there and shows this). Each used to shrink
 * to an ellipsis and a letter, which said nothing; the button names what it
 * holds and opens a list of them, each a link as in the trail.
 */
function HiddenCrumbs({ entries }: { readonly entries: readonly PathEntry[] }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { open, setOpen, id, rootRef } = usePopover(buttonRef);
  return (
    <li className={`${styles['entry'] ?? ''} ${styles['more-entry'] ?? ''}`}>
      <Icon name="chevron-right" className={styles['separator']} size="0.9rem" />
      <div ref={rootRef}>
        <button
          ref={buttonRef}
          className={styles['more-button']}
          type="button"
          aria-label={t('breadcrumb.show_the_whole_trail')}
          aria-expanded={open}
          aria-controls={id}
          data-tooltip={entries.map((entry) => entry.name).join(' › ')}
          onClick={() => {
            setOpen((was) => !was);
          }}
        >
          …
        </button>
        {open ? (
          <ul id={id} className={styles['menu']} aria-label={t('breadcrumb.the_rest_of_the_trail')}>
            {entries.map((entry, index) => (
              <li key={`${entry.id}:${String(index)}`}>
                <Link
                  className={surfaces['menu-link']}
                  href={nodeHref(entry.type, entry.id)}
                  onClick={() => {
                    setOpen(false);
                  }}
                >
                  {entry.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

/**
 * Trail from the client list down to the current node. The last entry is the
 * page itself, and a back arrow leads to the container. The trail stays on one
 * line: when it is wider than the row, the crumbs in the middle give way first,
 * each down to an ellipsis and a letter, then "Clients", and the current page
 * last of all (Breadcrumb.module.css); a shortened crumb shows its whole name
 * on hover. On a phone the crumbs in the middle go behind one "…" that lists
 * them, so the parent and the page keep the room. It used to scroll sideways,
 * which on a phone cut the first crumb off mid-word with no sign anything was
 * missing. The short-ID path belongs to the page header, under the name, and is
 * not repeated here.
 */
export function Breadcrumb({ path, back }: BreadcrumbProps) {
  const parent = parentEntry(path);
  const backHref = back ?? (parent === undefined ? '/' : nodeHref(parent.type, parent.id));
  const backLabel = parent === undefined ? 'Back to clients' : `Back to ${parent.name}`;
  const middle = path.slice(0, Math.max(0, path.length - SHOWN_AT_END));
  return (
    <div className={styles['nav']}>
      <Link className={styles['back']} href={backHref} aria-label={backLabel}>
        <Icon name="arrow-left" />
      </Link>
      <nav aria-label={t('breadcrumb.breadcrumb')} className={styles['trail']}>
        <ol className={styles['list']}>
          <li className={styles['entry']}>
            <Link className={styles['link']} href="/" data-tooltip="Clients">
              {t('breadcrumb.clients')}
            </Link>
          </li>
          {middle.length === 0 ? null : <HiddenCrumbs entries={middle} />}
          {path.map((entry, index) => (
            // Keyed by place as well as id: a page inside a node (ports,
            // topology, a checklist) ends the trail with that node's id again.
            <li
              key={`${entry.id}:${String(index)}`}
              className={styles['entry']}
              data-middle={index < middle.length ? '' : undefined}
            >
              <Icon name="chevron-right" className={styles['separator']} size="0.9rem" />
              {index === path.length - 1 ? (
                <span className={styles['current']} aria-current="page" data-tooltip={entry.name}>
                  {entry.name}
                </span>
              ) : (
                <Link
                  className={styles['link']}
                  href={nodeHref(entry.type, entry.id)}
                  data-tooltip={entry.name}
                >
                  {entry.name}
                </Link>
              )}
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}
