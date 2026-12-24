// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { CallToAction } from './cta.ts';
import type { KbArticle } from './kb.ts';
import type { ScreenCatalog } from './render/parts.tsx';

// What every page builder is handed (site/src/site.tsx): the repository's
// files, the newest commit date of a page's sources, the screenshots that
// exist, the call to action, and the help center's articles, read once.

export interface BuildContext {
  /** A repository file's text, by its repository-relative path. */
  readonly read: (file: string) => string;
  /** The newest commit date (YYYY-MM-DD) among a page's source files. */
  readonly lastmod: (sources: readonly string[]) => string;
  readonly screens: ScreenCatalog;
  readonly cta: CallToAction;
  readonly articles: readonly KbArticle[];
  /** Whether the waitlist page exists (site/src/cta.ts waitlistOpen). */
  readonly waitlist: boolean;
  readonly now: Date;
}
