// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { TermsLink } from '../components/TermsLink.tsx';
import { t } from '../i18n/first-load.ts';
import type { TermsLinks } from '../../shared/schemas/terms.ts';

// The app's pages about itself — the user guide, what is new, the accessibility
// statement, and the privacy notice — named once, and the row of links every
// way in carries: the sign-in page, the portal, the Settings menu, and the docs
// frame itself. They are readable signed out, so each opens in the docs frame
// rather than inside the staff shell or portal. Where the installation offers a
// service under terms, the sign-in page's row links those and the service's
// privacy policy, which carries the app's own notice, in place of the notice.

const PRIVACY_NOTICE = '/privacy';

export const DOCS_PAGES = [
  { href: '/help', label: 'User guide' },
  { href: '/about', label: 'What’s new' },
  { href: '/accessibility', label: 'Accessibility' },
  { href: PRIVACY_NOTICE, label: 'Privacy' },
] as const;

interface DocsLinksProps {
  readonly className?: string | undefined;
  readonly linkClassName?: string | undefined;
  /** Called as a link is followed: a menu closes itself. */
  readonly onNavigate?: () => void;
  /** The service's own pages, on the sign-in page of an installation that has terms. */
  readonly terms?: TermsLinks | null;
}

/** The pages as a labeled row of links. */
export function DocsLinks({ className, linkClassName, onNavigate, terms = null }: DocsLinksProps) {
  const pages =
    terms === null ? DOCS_PAGES : DOCS_PAGES.filter((page) => page.href !== PRIVACY_NOTICE);
  return (
    <nav className={className} aria-label={t('docs_frame.about_this_app')}>
      {pages.map((page) => (
        <Link key={page.href} className={linkClassName} href={page.href} onClick={onNavigate}>
          {page.label}
        </Link>
      ))}
      {terms === null ? null : (
        <>
          <TermsLink terms={terms} page="terms" className={linkClassName} />
          <TermsLink terms={terms} page="privacy" className={linkClassName} />
        </>
      )}
    </nav>
  );
}
