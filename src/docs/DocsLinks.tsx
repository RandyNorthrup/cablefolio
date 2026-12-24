// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { t } from '../i18n/first-load.ts';

// The app's pages about itself — the user guide, what is new, the accessibility
// statement, and the privacy notice — named once, and the row of links every
// way in carries: the sign-in page, the portal, the Settings menu, and the docs
// frame itself. They are readable signed out, so each opens in the docs frame
// rather than inside the staff shell or portal.

export const DOCS_PAGES = [
  { href: '/help', label: 'User guide' },
  { href: '/about', label: 'What’s new' },
  { href: '/accessibility', label: 'Accessibility' },
  { href: '/privacy', label: 'Privacy' },
] as const;

interface DocsLinksProps {
  readonly className?: string | undefined;
  readonly linkClassName?: string | undefined;
  /** Called as a link is followed: a menu closes itself. */
  readonly onNavigate?: () => void;
}

/** The four pages as a labeled row of links. */
export function DocsLinks({ className, linkClassName, onNavigate }: DocsLinksProps) {
  return (
    <nav className={className} aria-label={t('docs_frame.about_this_app')}>
      {DOCS_PAGES.map((page) => (
        <Link key={page.href} className={linkClassName} href={page.href} onClick={onNavigate}>
          {page.label}
        </Link>
      ))}
    </nav>
  );
}
