// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ANALYTICS_SCRIPT_URL } from '../constants.ts';

// What the Worker writes into a page as it is served (site/worker/index.ts):
// the per-deployment values the static build does not know, so turning
// analytics on or rotating the Turnstile key is a var change, not a rebuild.
//
//   <meta name="turnstile-site-key">  gets the site key (the form script
//                                      reads it and renders the widget)
//   <script data-turnstile-api>        is removed when no key is set, so a
//                                      page never loads a widget that cannot work
//   </body>                            gets the Web Analytics beacon when a
//                                      token is set, and nothing otherwise

export interface PageValues {
  readonly turnstileSiteKey: string;
  readonly analyticsToken: string;
}

/** The beacon tag, its token JSON-encoded inside a single-quoted attribute. */
export function beaconTag(token: string): string {
  const config = JSON.stringify({ token }).replaceAll("'", '&#39;');
  return `<script defer src="${ANALYTICS_SCRIPT_URL}" data-cf-beacon='${config}'></script>`;
}

/** A page with the deployment's values written in. */
export function fillPage(response: Response, values: PageValues): Response {
  let rewriter = new HTMLRewriter()
    .on('meta[name="turnstile-site-key"]', {
      element(element) {
        element.setAttribute('content', values.turnstileSiteKey);
      },
    })
    .on('script[data-turnstile-api]', {
      element(element) {
        if (values.turnstileSiteKey === '') {
          element.remove();
        }
      },
    });
  if (values.analyticsToken !== '') {
    rewriter = rewriter.on('body', {
      element(element) {
        element.append(beaconTag(values.analyticsToken), { html: true });
      },
    });
  }
  return rewriter.transform(response);
}
