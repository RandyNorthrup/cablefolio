// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link, useLocation } from 'wouter';
import { APP_NAME } from '../app-name.ts';
import { BrandLink } from '../components/BrandLink.tsx';
import { Icon } from '../components/Icon.tsx';
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx';
import { ThemeSelect } from '../components/ThemeSelect.tsx';
import { t } from '../i18n/index.ts';
import styles from './DocsFrame.module.css';
import { DOCS_PAGES } from './DocsLinks.tsx';
import type { ReactNode } from 'react';

// The frame of the app's own pages about itself: the user guide, What's new,
// the accessibility statement, and the privacy notice. They are readable signed
// out — a portal user, someone holding a share link, and a technician whose
// session has ended all reach them — so they have a frame of their own rather
// than the staff shell or the portal's: the product's name back to the app, the
// four pages, and the theme.

function isCurrent(location: string, href: string): boolean {
  return location === href || location.startsWith(`${href}/`);
}

export function DocsFrame({ children }: { readonly children: ReactNode }) {
  const [location] = useLocation();
  return (
    <div className={styles['shell']}>
      <SkipLink />
      <header className={styles['topbar']}>
        <BrandLink className={styles['brand']} />
        <nav className={styles['nav']} aria-label={t('docs_frame.about_this_app')}>
          {DOCS_PAGES.map((page) => (
            <Link
              key={page.href}
              className={styles['nav-link']}
              href={page.href}
              aria-current={isCurrent(location, page.href) ? 'page' : undefined}
            >
              {page.label}
            </Link>
          ))}
        </nav>
        <ThemeSelect />
      </header>
      <main id={MAIN_ID} className={styles['main']} tabIndex={-1}>
        {children}
      </main>
      <footer className={styles['foot']}>
        <Link className={styles['back']} href="/">
          <Icon name="arrow-left" />
          {t('docs_frame.back_to')} {APP_NAME}
        </Link>
      </footer>
    </div>
  );
}
