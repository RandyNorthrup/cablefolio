// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The public website's configuration (cablefolio.com).
//
// `signupOpen` is the ONE switch between the two launch states. While it is
// false every primary call to action reads "Join early access" and leads to
// the waitlist form; set it to true and rebuild, and every one of them reads
// "Start free trial" and leads to `trialUrl`, with no other edit anywhere
// (site/src/cta.ts is the only reader; site/src/cta.test.ts holds both states).
//
// What is per deployment rather than per build — the Turnstile site key, the
// Web Analytics beacon token, where mail goes — is not here: the forms Worker
// reads it from its own vars and secrets (site/wrangler.jsonc), so turning
// analytics on or rotating a key needs no rebuild.

export interface SiteConfig {
  /** The canonical origin: the apex, https, no trailing slash. www redirects here. */
  readonly origin: string;
  /** Where the app itself runs; the site links to it only for "Sign in". */
  readonly appOrigin: string;
  /** false: "Join early access" (the waitlist); true: "Start free trial" (`trialUrl`). */
  readonly signupOpen: boolean;
  /** Where "Start free trial" leads once sign-up opens. */
  readonly trialUrl: string;
  /** The free trial's length, in days, and that it needs no card. */
  readonly trialDays: number;
  /** The published support address. */
  readonly supportEmail: string;
  /** The public repository: the source code, its license, its issues, and its releases. */
  readonly sourceUrl: string;
  /** How to run your own Cablefolio (docs/self-hosting.md in the repository). */
  readonly selfHostingUrl: string;
  /** The year the copyright line starts. */
  readonly copyrightYear: number;
  /** The legal entity named in the footer and the legal pages. */
  readonly owner: string;
  /**
   * Claims the copy may make only once they are true.
   * Each is off until the thing it describes is built or verified; the copy
   * reads it (site/content/*.ts) instead of saying it outright.
   */
  readonly claims: {
    /** Label reading (OCR) and NFC tags field-tested on phones; until then the copy calls them beta. */
    readonly scanningFieldTested: boolean;
  };
}

// The hosted app will run at app.cablefolio.com. Nothing reads
// appOrigin or trialUrl while signupOpen is false, so they can name it before it
// exists; flip signupOpen only once it serves.
export const SITE: SiteConfig = {
  origin: 'https://cablefolio.com',
  appOrigin: 'https://app.cablefolio.com',
  signupOpen: false,
  trialUrl: 'https://app.cablefolio.com/signup',
  trialDays: 14,
  supportEmail: 'support@cablefolio.com',
  sourceUrl: 'https://github.com/RandyNorthrup/cablefolio',
  selfHostingUrl: 'https://github.com/RandyNorthrup/cablefolio/blob/main/docs/self-hosting.md',
  copyrightYear: 2026,
  owner: 'Secure Coast Network Solutions',
  claims: {
    scanningFieldTested: false,
  },
};
