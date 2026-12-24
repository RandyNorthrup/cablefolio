// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// One address per page: the apex is canonical, and the www custom domain
// (site/wrangler.jsonc) answers every request with a permanent redirect to the
// same path and query on the apex; a page asked for without its trailing
// slash is sent, permanently, to the address with it. Links, search engines,
// and the sitemap's URLs all agree.

const WWW_PREFIX = 'www.';
const MOVED_PERMANENTLY = 301;

/**
 * The asset layer's own trailing-slash redirect (`html_handling:
 * auto-trailing-slash`) is a 307, which tells a search engine the move is
 * temporary; this makes the same move a 301, keeping the query.
 */
export function permanentSlashRedirect(url: URL, response: Response): Response | null {
  const TEMPORARY_REDIRECT = 307;
  const location = response.headers.get('Location');
  if (response.status !== TEMPORARY_REDIRECT || location === null) {
    return null;
  }
  const target = new URL(location, url);
  if (target.pathname !== `${url.pathname}/`) {
    return null;
  }
  target.search = url.search;
  return new Response(null, {
    status: MOVED_PERMANENTLY,
    headers: { Location: `${target.pathname}${target.search}` },
  });
}

/**
 * The redirect to the apex for a www request, or null for any other host. A
 * page asked for without its trailing slash goes straight to the address with
 * it: the asset layer is asked (`lookup`, a HEAD that never follows) whether
 * the apex path would be sent on, so a www link costs one hop, not two.
 */
export async function apexRedirect(
  url: URL,
  lookup: (request: Request) => Promise<Response>,
): Promise<Response | null> {
  if (!url.hostname.startsWith(WWW_PREFIX)) {
    return null;
  }
  const target = new URL(url);
  target.hostname = url.hostname.slice(WWW_PREFIX.length);
  target.protocol = 'https:';
  target.port = '';
  const slash = permanentSlashRedirect(
    target,
    await lookup(new Request(target, { method: 'HEAD', redirect: 'manual' })),
  );
  if (slash !== null) {
    target.pathname = `${target.pathname}/`;
  }
  return Response.redirect(target.toString(), MOVED_PERMANENTLY);
}
