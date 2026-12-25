// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/first-load.ts';
import type { TermsLinks } from '../../shared/schemas/terms.ts';

// The pages a hosted service is offered under, linked by name: on the sign-in
// and sign-up pages, and where an organization agrees to them. They live on the
// public site, so each opens in a tab of its own, and what was being filled in
// is still there after.

/** Each page's address among the terms, and what it is called. */
const PAGES = {
  terms: { url: 'termsUrl', label: 'terms.terms_of_service' },
  dpa: { url: 'dpaUrl', label: 'terms.data_processing_agreement' },
  privacy: { url: 'privacyUrl', label: 'terms.privacy_policy' },
} as const;

interface TermsLinkProps {
  readonly terms: TermsLinks;
  readonly page: keyof typeof PAGES;
  readonly className?: string | undefined;
}

export function TermsLink({ terms, page, className }: TermsLinkProps) {
  const { url, label } = PAGES[page];
  return (
    <a className={className} href={terms[url]} target="_blank" rel="noopener noreferrer">
      {t(label)}
    </a>
  );
}
