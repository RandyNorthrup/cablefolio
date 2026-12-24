// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import * as constants from '../shared/constants.ts';
import {
  documentFromMarkdown,
  fillPlaceholders,
  releasesFromChangelog,
} from '../shared/documents.ts';
import { planPassages } from './plan-passages.ts';
import type { PlanValues } from './vite-app-name.ts';
import type { PluginOption } from 'vite';

// The build-time step for the app's own documents. An import of a Markdown file
// with a query names what to make of it:
//
//   docs/guide/03-ports-and-links.md?document   { title, blocks } — the guide,
//                                                the accessibility statement,
//                                                the privacy notice
//   CHANGELOG.md?releases                       { releases: [{ version, date, blocks }] }
//                                                — the latest CHANGELOG_RELEASES_SHOWN
//
// The file is read, its `{{CONSTANT}}` placeholders filled from
// shared/constants.ts, `{{APP_NAME}}` with the deployment's name, and the
// plan placeholders (`{{SUPPORT_PRO}}`, `{{POLICY_PRICE_LOCK}}`, …) from the
// plan matrix and policies (scripts/vite-app-name.ts), and parsed by
// shared/article-body.ts in document mode. Where the deployment has no plans,
// what the documents say about them is left out first
// (scripts/plan-passages.ts), and a page with nothing left is null. The module the app imports is the resulting JSON, so the browser never
// carries the Markdown or the parser.

const DOCUMENT_QUERY = '?document';
const RELEASES_QUERY = '?releases';

/** The constants a document may name: every exported value, by its name. */
const CONSTANTS: Readonly<Record<string, unknown>> = { ...constants };

/** The values a document may name: every constant, the plan matrix's, and the deployment's name. */
function documentValues(
  appName: string,
  plans: PlanValues | null,
): Readonly<Record<string, unknown>> {
  return { ...CONSTANTS, ...plans, APP_NAME: appName };
}

/** The module source for a Markdown import, or null when the id is not one of ours. */
export function markdownModule(
  id: string,
  read: (file: string) => string,
  appName: string,
  plans: PlanValues | null = null,
): string | null {
  const query = id.endsWith(DOCUMENT_QUERY)
    ? DOCUMENT_QUERY
    : id.endsWith(RELEASES_QUERY)
      ? RELEASES_QUERY
      : null;
  if (query === null) {
    return null;
  }
  const file = id.slice(0, -query.length);
  if (!file.endsWith('.md')) {
    return null;
  }
  const kept = planPassages(read(file), plans !== null);
  if (kept.trim() === '') {
    return 'export default null;';
  }
  const source = fillPlaceholders(kept, documentValues(appName, plans));
  const value =
    query === DOCUMENT_QUERY
      ? documentFromMarkdown(source)
      : { releases: releasesFromChangelog(source, constants.CHANGELOG_RELEASES_SHOWN) };
  return `export default ${JSON.stringify(value)};`;
}

export function markdownDocuments(appName: string, plans: PlanValues | null): PluginOption {
  return {
    // The `project-map:` prefix predates the rename; see scripts/vite-app-name.ts.
    name: 'project-map:markdown-documents',
    // The module's file is the id without its query, so Vite's own watcher
    // already reloads a page when the Markdown under it is edited.
    load(id) {
      return markdownModule(id, (file) => readFileSync(file, 'utf8'), appName, plans);
    },
  };
}
