// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type MarkdownDocument } from '../../shared/documents.ts';
import { baseLocaleOf, type SupportedLocale } from '../../shared/i18n/core.ts';
import { DocumentBody } from '../components/ArticleBody.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { useLocale } from '../i18n/index.ts';
import styles from './DocsPages.module.css';

// The accessibility statement and the privacy notice: two documents in the
// repository (docs/accessibility.md, docs/privacy.md), converted at build time
// with their figures filled from the constants the code runs on, so what they
// say is what the app does. Readable signed out, and linked from the sign-in
// page, the portal, a shared report, a one-time link, and the Settings menu.

// Converted at build time by scripts/vite-markdown.ts; a glob, so the import
// is typed without a module declaration for Markdown.
const DOCUMENTS = import.meta.glob<MarkdownDocument>('../../docs/{accessibility,privacy}.md', {
  query: '?document',
  import: 'default',
  eager: true,
});

const LOCALIZED_DOCUMENTS = import.meta.glob<MarkdownDocument>(
  '../../docs/locales/*/{accessibility,privacy}.md',
  {
    query: '?document',
    import: 'default',
    eager: true,
  },
);

/** A trust page's document for `locale`, falling back to English when untranslated. */
function documentAt(name: 'accessibility' | 'privacy', locale: SupportedLocale): MarkdownDocument {
  const base = baseLocaleOf(locale);
  const localized = LOCALIZED_DOCUMENTS[`../../docs/locales/${base}/${name}.md`];
  if (localized !== undefined) {
    return localized;
  }
  const path = `../../docs/${name}.md`;
  const document = DOCUMENTS[path];
  if (document === undefined) {
    throw new Error(`${path} was not bundled`);
  }
  return document;
}

function TrustPage({ document }: { readonly document: MarkdownDocument }) {
  useDocumentTitle(document.title);
  return (
    <article className={styles['reading']}>
      <PageHeader title={document.title} />
      <DocumentBody blocks={document.blocks} />
    </article>
  );
}

export function AccessibilityPage() {
  return <TrustPage document={documentAt('accessibility', useLocale())} />;
}

export function PrivacyPage() {
  return <TrustPage document={documentAt('privacy', useLocale())} />;
}
