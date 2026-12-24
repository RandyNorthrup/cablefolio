// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode } from 'react';
import { Link } from 'wouter';
import { Icon } from './Icon.tsx';
import styles from './PageHeader.module.css';

// The top of every page that is not a node's own (those draw EntityHeader): the
// page's name, a sentence on what it is for, and what can be done to all of it
// at the end of the row. One component, so the name, the sentence and the first
// panel under them stand in the same place on every page.

interface PageHeaderProps {
  readonly title: ReactNode;
  /** One or two sentences on what the page is for. */
  readonly lead?: ReactNode;
  /** The Help button that stands beside the name, when the page has more to explain. */
  readonly help?: ReactNode;
  /** What acts on the whole page: an export, a print. */
  readonly actions?: ReactNode;
  /** The page this one was opened from, when no breadcrumb says so. */
  readonly back?: { readonly href: string; readonly label: string } | undefined;
}

export function PageHeader({ title, lead, help, actions, back }: PageHeaderProps) {
  return (
    <div className={styles['header']} data-page-header="">
      {back === undefined ? null : (
        <Link className={styles['back']} href={back.href}>
          <Icon name="chevron-left" size="1rem" />
          <span>{back.label}</span>
        </Link>
      )}
      <div className={styles['top']}>
        <div className={styles['text']}>
          <div className={styles['name']}>
            <h1 className={styles['title']}>{title}</h1>
            {help}
          </div>
          {lead === undefined ? null : <p className={styles['lead']}>{lead}</p>}
        </div>
        {actions === undefined ? null : <div className={styles['actions']}>{actions}</div>}
      </div>
    </div>
  );
}
