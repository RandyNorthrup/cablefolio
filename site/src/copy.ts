// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ArticleBlock, parseArticle } from '../../shared/article-body.ts';
import { fillSiteDocument } from './documents.ts';

// The site's own copy (site/content) is Markdown in the subset the app's
// documents use, read the same way: placeholders filled, then parsed in
// document mode, so a link or a {{CONSTANT}} in the copy is checked exactly
// as one in the guide is.

export function copyBlocks(markdown: string): ArticleBlock[] {
  return parseArticle(fillSiteDocument(markdown), { document: true });
}
