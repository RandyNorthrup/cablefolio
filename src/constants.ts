// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Client-only tunables: timing and limits that shape how the SPA behaves in
// the browser and that no other layer shares. Anything the Worker or the
// schemas also need lives in shared/constants.ts.

/** How long a toast stays before it dismisses itself. */
export const TOAST_DURATION_MS = 4000;

/**
 * How long a read stays in memory after nothing is using it. A day, so a
 * technician walking a site with no signal moves between rooms without
 * every page having to go back to the offline copy.
 */
export const QUERY_CACHE_TIME_MS = 24 * 60 * 60 * 1000;

/** How many times a read that failed to reach the server is retried. */
export const QUERY_RETRY_LIMIT = 2;
/** The wait before the first retry; each later retry doubles it. */
export const QUERY_RETRY_BASE_DELAY_MS = 1000;
/** The longest wait between retries, however many have happened. */
export const QUERY_RETRY_MAX_DELAY_MS = 4000;

/** The history state a sheet pushes so the back button closes it. */
export const SHEET_HISTORY_STATE = { sheet: true } as const;

/** The key the command palette answers to (with Ctrl or Cmd). */
export const SEARCH_SHORTCUT_KEY = 'k';
/** The key that toggles the tree sidebar (with Ctrl or Cmd). */
export const SIDEBAR_SHORTCUT_KEY = 'b';
/** The key that opens the keyboard-shortcut overlay, outside a field. */
export const SHORTCUTS_KEY = '?';
/** The key that also focuses search, when focus is not in a field. */
/** Local-storage key for whether the tree side panel is hidden on this device. */
// The `project-map.` prefix predates the per-deployment name (2026-11-13) and
// stays: renaming it would forget what every device already saved.
export const SIDEBAR_STORAGE_KEY = 'project-map.sidebar';
export const SEARCH_SLASH_KEY = '/';

// --- Editor pages ---------------------------------------------

/**
 * Where the editor pages stop being one column and become a board: palette
 * left, canvas center, inspector right, panel along the bottom. The same
 * width the rack inspector has used since A10, named once so the component
 * and its stylesheet cannot drift apart.
 */
export const DESKTOP_WIDTH_QUERY = '(width >= 64rem)';
/**
 * Below this width four short choices in one segmented control no longer fit
 * one row of a phone (Connect an AI client), so they wrap two by two. The
 * component's stylesheet stretches the control at the same width.
 */
export const NARROW_WIDTH_QUERY = '(width < 36rem)';
/**
 * A finger rather than a mouse: a phone or a tablet. The NFC note is only worth
 * a line where a tag could be tapped at all.
 */
export const COARSE_POINTER_QUERY = '(pointer: coarse)';
/** The key that hides and shows an editor's side panels (with Ctrl or Cmd). */
export const EDITOR_PANELS_SHORTCUT_KEY = 'h';
/** Local-storage key for whether the editor side panels are hidden on this device. */
// The `project-map.` prefix predates the per-deployment name (2026-11-13) and
// stays: renaming it would forget what every device already saved.
export const EDITOR_PANELS_STORAGE_KEY = 'project-map.editor-panels';

// --- Security page ---------------------------------------------------------

/** Digits an authenticator app shows (TOTP_DIGITS in worker/auth/totp-constants.ts). */
export const MFA_APP_CODE_LENGTH = 6;
/** How long a copy button says "Copied" before it offers to copy again. */
export const COPIED_FOR_MS = 1500;
/** "Last active" reads as a relative time up to this age, then as a date. */
export const RELATIVE_TIME_MAX_DAYS = 7;
export const SECONDS_PER_MINUTE = 60;
export const MINUTES_PER_HOUR = 60;
export const HOURS_PER_DAY = 24;

// --- API page -------------------------------------------------------------

/** The expiries the token form offers, in days; "never" is the other choice. */
export const TOKEN_EXPIRY_DAY_CHOICES = [30, 90, 365] as const;
/** The choice the form starts on. */
export const TOKEN_EXPIRY_DEFAULT_DAYS = 90;
/** The value of the form's "never expires" choice. */
export const TOKEN_EXPIRY_NEVER = 'never';

// --- Needs attention (src/pages/AttentionPage.tsx) --------------------------

/**
 * How many rows of one "Needs attention" list are drawn before the rest wait
 * behind a "Show N more" button. Twenty gaps, each holding up to the Worker's
 * `ATTENTION_ROW_LIMIT`, laid out hundreds of rows nobody had scrolled to.
 */
export const ATTENTION_PAGE_ROWS = 50;

// --- Client and property lists ---------------------------------------------

/**
 * How many rows or cards one page of a location list draws before the rest
 * wait behind "Show N more": the dashboard's clients table, the same list as
 * cards, and a client's properties as cards. Fifty is what the attention
 * lists page by as well, but it is named apart from `ATTENTION_PAGE_ROWS`
 * because the two answer to different pressures — twenty short gap lists on
 * one page there, one list of every client the estate holds here — and
 * either can be tuned without moving the other.
 */
export const LOCATION_PAGE_ROWS = 50;

/**
 * How many clients the rail lists before the rest wait behind "Show N more".
 * Smaller than a page of the table: the rail is one narrow column beside the
 * page, and twenty-five 2.5rem rows are about a screen of it. The filter box
 * above the list, not the button, is how a technician with 1,400 clients
 * reaches one that sorts past here.
 */
export const SIDEBAR_CLIENT_PAGE_ROWS = 25;

/**
 * Changes a history list draws before "Show 10 more": all fifty at once ran
 * to five times the height of whatever sat beside them.
 */
export const HISTORY_SHOWN_ROWS = 10;

/** The same on the dashboard, where the figures wait below the newest changes. */
export const DASHBOARD_CHANGE_ROWS = 5;

/** Signed-in devices drawn before "Show 5 more", so the second factor below them is in view. */
export const SESSION_ROWS = 5;

// --- Notes log -------------------------------------------------------------

/** The note form shows how much room is left once within this many characters of the limit. */
export const NOTE_COUNTER_FROM_REMAINING = 500;

// --- Runs from a pattern ---------------------------------------------------

/** How many of the labels a batch would make the form reads back, before "… last". */
export const DROP_BATCH_PREVIEW_LABELS = 3;

// --- Label sheets (src/pages/LabelsPage.tsx) --------------------------------

// The stocks' geometry is the maker's datasheet, in shared/labels.ts, where the
// layout math that uses it lives. What this device last chose is kept here,
// like the other per-device view choices.

/** Local-storage key for the label stock this device last printed on. */
// The `project-map.` prefix predates the per-deployment name (2026-11-13) and
// stays: renaming it would forget what every device already saved.
export const LABEL_STOCK_STORAGE_KEY = 'project-map.label-stock';
/** Local-storage key for the lines this device last chose to print under a label's name. */
// The `project-map.` prefix predates the per-deployment name (2026-11-13) and
// stays: renaming it would forget what every device already saved.
export const LABEL_FIELDS_STORAGE_KEY = 'project-map.label-fields';
// --- Photo annotation (src/photos/annotate.ts) -----------------------------

// Marks are sized as a fraction of the image's longest edge, so the same
// shape list reads the same on the 2048 px image and on its 320 px
// thumbnail. Every mark is a dark halo with a bright stroke over it, which
// is what makes an arrow visible on a white wall plate and on a black rack.

/** The bright pass: amber reads against both ends of the range a site photo covers. */
export const ANNOTATION_COLOUR = '#ffc400';
/** The halo under it. */
export const ANNOTATION_HALO_COLOUR = '#101010';
/** Stroke width as a fraction of the longest edge (about 8 px on a 2048 px photo). */
export const ANNOTATION_STROKE_RATIO = 0.004;
/** The halo is wider than the stroke, so it shows on both sides of it. */
export const ANNOTATION_HALO_RATIO = 0.009;
/** An arrow head's barbs, as a fraction of the longest edge. */
export const ANNOTATION_ARROW_HEAD_RATIO = 0.045;
/** How far each barb turns off the shaft, in radians (30°). */
export const ANNOTATION_ARROW_HEAD_ANGLE = Math.PI / 6;
/** The one text size: a fraction of the longest edge (about 74 px on a 2048 px photo). */
export const ANNOTATION_FONT_RATIO = 0.036;
/** Text is drawn in the app's own stack, so no font has to be fetched to burn it in. */
export const ANNOTATION_FONT_STACK =
  'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
/** A mark drawn with less than this much movement is a tap, not a shape, and is discarded. */
export const ANNOTATION_MIN_DRAG = 0.01;

// --- Customer signature pad (src/photos/signature.ts) -------------

// The pad is a sheet of paper three times as wide as it is tall: dark ink on
// white whatever the theme, because the same picture is printed in the report
// and shown on a dark screen alike. The stroke scales with the pad's height,
// so a signature drawn on a phone and on a desk reads the same weight.

/** The stored signature's size in pixels; the pad on screen is this shape, scaled. */
export const SIGNATURE_WIDTH_PX = 900;
export const SIGNATURE_HEIGHT_PX = 300;
/** The ink: the report's own text color, so the signature prints like the words beside it. */
export const SIGNATURE_INK_COLOUR = '#1c2430';
/** The paper behind it, filled into the image so it reads on a dark page too. */
export const SIGNATURE_PAPER_COLOUR = '#ffffff';
/** Stroke width as a fraction of the pad's height (about 6 px on the stored image). */
export const SIGNATURE_STROKE_RATIO = 0.02;

// --- Barcode scanning (src/scan/) ------------------------------------------

/** Milliseconds between decode attempts on the camera preview: fast enough to feel live. */
export const SCAN_FRAME_INTERVAL_MS = 250;

/**
 * How many recently viewed places this device remembers per account: the
 * handful of sites a technician moves between in a week, not a history — the
 * change log is the history.
 */
export const RECENT_PLACES_LIMIT = 10;
// --- Reading a label's text (src/scan/ReadTextPanel.tsx) --------

/**
 * How much the cropped label is enlarged before OCR: Tesseract reads best at
 * a text height of about 30 px, and a label held at arm's length is smaller.
 */
export const OCR_UPSCALE = 2;
/** The crop a single line starts as, as fractions of the frame: a band across the middle. */
export const OCR_LINE_CROP = { x: 0.1, y: 0.4, width: 0.8, height: 0.2 } as const;
/** The crop a block of text starts as: most of the frame. */
export const OCR_BLOCK_CROP = { x: 0.1, y: 0.25, width: 0.8, height: 0.5 } as const;
/** A dragged crop smaller than this fraction of the frame on either side is a tap, kept as it was. */
export const OCR_MIN_CROP = 0.05;
/** How far one press of an arrow button moves the crop, or its corner, as a fraction of the frame. */
export const OCR_CROP_STEP = 0.05;
/** The characters a field's label holds, for OCR to choose among (upper and lower case alike). */
export const OCR_SERIAL_CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-./:';
export const OCR_MAC_CHARACTERS = '0123456789ABCDEFabcdef:-.';

// --- First run -----------------------------------------------------

/**
 * Local-storage key for Hide on the Clients page's guided path: a per-device
 * convenience. The `project-map.` prefix matches the keys before it.
 */
export const GET_STARTED_STORAGE_KEY = 'project-map.get-started';
export const GET_STARTED_HIDDEN = 'hidden';

// --- Accessibility: WCAG 2.5.7 non-dragging movement controls -------

/** One arrow-key or nudge-button step on the topology canvas (SVG units). */
export const TOPOLOGY_NUDGE_STEP = 20;
/** Multiplier when holding Shift with arrow keys on the topology canvas. */
export const TOPOLOGY_NUDGE_SHIFT_MULTIPLIER = 4;
/** One nudge-button step on a floor plan, as a fraction of the floor's size. */
export const PLAN_NUDGE_RATIO = 0.025;
/** How many small steps (PLAN_NUDGE_UNITS) an arrow key moves by on a floor plan while Shift is down. */
export const PLAN_NUDGE_SHIFT_MULTIPLIER = 10;
/** How long after the last step or letter a floor plan's shape is saved. */
export const PLAN_SAVE_DELAY_MS = 400;
/** Default inserted polygon/line half-span on a floor plan, as a fraction of floor size. */
export const PLAN_DEFAULT_SPAN_RATIO = 0.1;
/** One nudge-button step on photo annotations (normalized 0..1 image coords). */
export const PHOTO_NUDGE_STEP = 0.04;
/** Default inserted arrow/box span on photo annotations (normalized 0..1 coords). */
export const PHOTO_DEFAULT_SPAN = 0.2;
