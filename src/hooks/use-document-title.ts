// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect } from 'react';
import { APP_NAME } from '../app-name.ts';

/** The browser-tab title for a page: "<page> · <the deployment's name>", or the name alone. */
export function documentTitle(page: string | undefined): string {
  return page === undefined || page === '' ? APP_NAME : `${page} · ${APP_NAME}`;
}

/**
 * Sets the document title while the page is shown. Pass `undefined` until
 * the page knows its own name (a node page waiting on its query), so the
 * tab reads as the app rather than a stale previous page.
 */
export function useDocumentTitle(page: string | undefined): void {
  useEffect(() => {
    document.title = documentTitle(page);
  }, [page]);
}
