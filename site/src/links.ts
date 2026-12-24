// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Turning a link written in a document into an address on the site. The
// site's own copy links to site paths (`/features/racks/`); the app's guide,
// written for the app, links to the app's paths: `/help/<page>#section`,
// which the site serves at the same address with its trailing slash, and a
// few screens of the app itself, which the site either maps to its nearest
// page or shows as plain text. A link that is none of these fails the build,
// so a new link in the guide is noticed and given a home rather than
// published broken.

/** Screens of the app the guide links to, and what the site does with each: a page, or text. */
export const APP_PATHS: Readonly<Record<string, string | null>> = {
  '/api-reference': '/features/api-and-webhooks/',
  '/recycle-bin': null,
  '/presets': null,
  // The import review queue's page in the app, named by the guide's importing page.
  '/imports': null,
};

/** Resolve one href: the site address, or null to show the link's words as plain text. */
export type LinkResolver = (href: string) => string | null;

const FRAGMENT = '#';

/** A resolver over the site's page paths and the files written beside them (site/src/paths.ts SITE_FILES). */
export function linkResolver(
  pagePaths: ReadonlySet<string>,
  filePaths: ReadonlySet<string> = new Set(),
): LinkResolver {
  return (href) => {
    if (href.startsWith(FRAGMENT) || href.startsWith('https://') || filePaths.has(href)) {
      return href;
    }
    const at = href.indexOf(FRAGMENT);
    const path = at === -1 ? href : href.slice(0, at);
    const fragment = at === -1 ? '' : href.slice(at);
    const page = path.endsWith('/') ? path : `${path}/`;
    if (pagePaths.has(page)) {
      return `${page}${fragment}`;
    }
    if (Object.hasOwn(APP_PATHS, path)) {
      return APP_PATHS[path] ?? null;
    }
    throw new Error(
      `The link "${href}" names no page of the site; add the page or an APP_PATHS entry`,
    );
  };
}
