// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The public website's tunables (cablefolio.com): one
// constants module for the site's layer, as shared/constants.ts is for the
// app's. The build, the forms Worker, the client script, and the checks all
// read their numbers and fixed names from here.

/** The site's product name, written literally: it never changes per deployment. */
export const SITE_NAME = 'Cablefolio';

/** Field lengths the forms accept, in characters; the Worker's schemas and the form's `maxLength` agree. */
export const NAME_MAX_LENGTH = 120;
export const EMAIL_MAX_LENGTH = 254;
export const COMPANY_MAX_LENGTH = 160;
export const ROLE_MAX_LENGTH = 120;
export const MESSAGE_MIN_LENGTH = 10;
export const MESSAGE_MAX_LENGTH = 5000;
/** A KB page path a "Was this helpful?" answer names: `/help/<slug>/`. */
export const FEEDBACK_PATH_MAX_LENGTH = 200;

/** A form body larger than this is refused before it is parsed (16 KiB is ample for 5,000 characters). */
export const FORM_BODY_MAX_BYTES = 16_384;

/**
 * Per-address limits, counted over a rolling hour. A person signing up or
 * writing in does it once or twice; these leave room for a typo and a retry
 * and stop a script well before it costs anything.
 */
export const RATE_WINDOW_SECONDS = 3600;
export const WAITLIST_PER_WINDOW = 5;
export const CONTACT_PER_WINDOW = 5;
export const FEEDBACK_PER_WINDOW = 30;
/**
 * How long an early-access request and a contact message are kept, in months
 * from the day they were (last) sent: the privacy policy says it, and the
 * Worker's daily run deletes what is older (site/worker/store.ts).
 */
export const FORM_RETENTION_MONTHS = 24;
/** Rate-limit rows (a hashed address and a time) are deleted after a day. */
export const RATE_ROW_RETENTION_SECONDS = 86_400;

/** Cloudflare Turnstile's verification endpoint. */
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** The widget script, loaded only on the two pages with a form, and only when a site key is set. */
export const TURNSTILE_SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
/** The action each form's widget is rendered with; the Worker requires the token to carry it. */
export const TURNSTILE_ACTION = { waitlist: 'waitlist', contact: 'contact' } as const;

/** Cloudflare Web Analytics: cookieless, off until a beacon token is configured. */
export const ANALYTICS_SCRIPT_URL = 'https://static.cloudflareinsights.com/beacon.min.js';
export const ANALYTICS_ORIGIN = 'https://static.cloudflareinsights.com';
export const ANALYTICS_REPORT_ORIGIN = 'https://cloudflareinsights.com';

/** The honeypot field: hidden from people, filled in by naive bots. */
export const HONEYPOT_FIELD = 'website';

/** HSTS for a year, as the app sends it. */
export const HSTS_VALUE = 'max-age=31536000; includeSubDomains';
/** Hashed build output under /assets/ never changes; a new build writes new names. */
export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

/** Open Graph card size, the size every network crops to. */
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

/** How many released versions the changelog page, its feeds, and llms-full.txt carry. */
export const CHANGELOG_RELEASES_ON_SITE = 12;
/** security.txt must expire within a year (RFC 9116 §2.5.5); the build writes a date this far out. */
export const SECURITY_TXT_VALID_DAYS = 330;

/** The local preview server's port for the site's Playwright suite (the app's dev server uses 5173/5174/5197). */
export const SITE_PREVIEW_PORT = 5198;

/** Search: a query shorter than this lists nothing; results are capped. */
export const SEARCH_MIN_QUERY_LENGTH = 2;
export const SEARCH_MAX_RESULTS = 20;
/** A search index entry carries this much of the page's text. */
export const SEARCH_TEXT_MAX_LENGTH = 1200;

/** The two pages with a Turnstile-protected form; only their CSP names Turnstile's origin. */
export const WAITLIST_PATH = '/early-access/';
export const SUPPORT_PATH = '/support/';
export const FORM_PAGE_PATHS: readonly string[] = [WAITLIST_PATH, SUPPORT_PATH];

/** HTTP 405, which shared/constants.ts HTTP_STATUS does not carry (the app never answers it). */
export const METHOD_NOT_ALLOWED = 405;

/** A screenshot's widths in pixels: desktop at 1440 and half that, phone at 393 × 2. */
export const SHOT_DESKTOP_WIDTH = 1440;
export const SHOT_DESKTOP_HALF_WIDTH = 720;
export const SHOT_PHONE_WIDTH = 786;

/** `YYYY-MM-DD`: the length of an ISO date. */
export const ISO_DATE_LENGTH = 10;
