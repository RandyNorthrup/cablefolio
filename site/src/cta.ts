// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SITE, type SiteConfig } from '../config.ts';
import { WAITLIST_PATH } from '../constants.ts';

// The site's primary call to action, from the one switch in site/config.ts.
// Every "Join early access" / "Start free trial" button, the header's, the
// hero's, each page's closing band, and the pricing cards, is drawn from
// this, so flipping `signupOpen` changes every one of them and nothing else
// needs editing.

export interface CallToAction {
  readonly label: string;
  readonly href: string;
  /** The line under the button: what happens when it is pressed. */
  readonly note: string;
}

export function primaryCta(config: SiteConfig = SITE): CallToAction {
  if (config.signupOpen) {
    return {
      label: 'Start free trial',
      href: config.trialUrl,
      note: `${String(config.trialDays)}-day free trial of Pro. No card needed.`,
    };
  }
  return {
    label: 'Join early access',
    href: WAITLIST_PATH,
    note: 'The hosted service is not open yet. We will write when it is.',
  };
}

/** Whether the waitlist page is built: only while sign-up is not open. */
export function waitlistOpen(config: SiteConfig = SITE): boolean {
  return !config.signupOpen;
}

/** "Sign in" appears in the header once there are accounts to sign in to. */
export function signInHref(config: SiteConfig = SITE): string | null {
  return config.signupOpen ? config.appOrigin : null;
}
