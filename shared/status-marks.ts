// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DROP_STATUS_LABELS, type DropStatus } from './cable.ts';
import { type CapacityBand, CAPACITY_BAND_LABELS } from './capacity.ts';
import { COMPLETENESS_MOSTLY_PERCENT } from './constants.ts';
import { PORT_STATE_LABELS, PORT_STATE_ORDER, type PortConnectionState } from './port-state.ts';
import { type ArticleReviewState } from './schemas/article.ts';
import { BACKUP_OUTCOME_LABELS, type BackupOutcome } from './schemas/backup.ts';
import {
  READING_RESULT_LABELS,
  READING_RESULTS,
  type ReadingResult,
} from './schemas/cable-reading.ts';
import {
  CREDENTIAL_REQUEST_PORTAL_LABELS,
  CREDENTIAL_REQUEST_STATE_LABELS,
  type CredentialRequestState,
} from './schemas/credential-request.ts';
import { DEFAULT_ITEM_STATUS, ITEM_STATUS_LABELS, type ItemStatus } from './schemas/item.ts';
import { NOTE_LEVEL_LABELS, type NoteLevel } from './schemas/note.ts';
import { SECRET_LINK_STATE_LABELS, type SecretLinkState } from './schemas/secret-link.ts';
import {
  PORT_STATE_LABELS as PANEL_POSITION_LABELS,
  type PortStateName as PanelPosition,
} from './wiring-colors.ts';

// The one way the app says what state a thing is in. Every state worth showing
// — a port's, a panel position's, a device's, a run's, a tester's verdict, how
// full something is, what a queued write is doing — resolves to a mark: a color
// token and a shape.
//
// Pure, and with no color of its own, exactly as `capacity.ts` is: a mark
// names a CSS custom property and the app resolves it, so one state is one
// color in the light theme and the dark theme without either being written
// down twice.
//
// The shape is not decoration. A drawing printed in gray, or read by someone
// who cannot separate the hues, still has to say which port is patched and
// which reading failed, so no state is told apart by its color alone.

/**
 * How a mark is drawn, beside its color: filled, an empty outline, dashed
 * (present but not carried through), or hatched (a fault).
 */
export type StatusShape = 'filled' | 'outline' | 'dashed' | 'striped';

export interface StatusMark {
  /** Stable key for a list of marks: the state's own name. */
  readonly id: string;
  /** What the state is called, in the words the rest of the app uses. */
  readonly label: string;
  /**
   * The CSS custom property that colors the mark, without its leading `--`.
   * A state on a scale of its own names that scale's token (`capacity-busy`,
   * `port-complete`); a state with no scale names one of the five tones
   * (`status-neutral`, `status-info`, `status-good`, `status-warn`,
   * `status-bad`). All are defined in `src/styles/tokens.css`, for both
   * themes, and nowhere else.
   */
  readonly token: string;
  readonly shape: StatusShape;
}

/** The five tones a state with no scale of its own is drawn in. */
export const STATUS_TONES = {
  neutral: 'status-neutral',
  info: 'status-info',
  good: 'status-good',
  warn: 'status-warn',
  bad: 'status-bad',
} as const;

// --- Port connection state ---------------------------------------------

/**
 * Complete and incomplete are filled — the link is there, and the color says
 * whether it reaches an active device. A landed run is dashed: present, but
 * not carried through. A free port is an empty outline.
 */
const PORT_STATE_MARKS: Readonly<Record<PortConnectionState, StatusMark>> = {
  complete: {
    id: 'complete',
    label: PORT_STATE_LABELS.complete,
    token: 'port-complete',
    shape: 'filled',
  },
  incomplete: {
    id: 'incomplete',
    label: PORT_STATE_LABELS.incomplete,
    token: 'port-incomplete',
    shape: 'filled',
  },
  landed: { id: 'landed', label: PORT_STATE_LABELS.landed, token: 'port-landed', shape: 'dashed' },
  none: { id: 'none', label: PORT_STATE_LABELS.none, token: 'port-none', shape: 'outline' },
};

/** The port-state key, less any state this device cannot be in. */
export function portStateMarks(omit: readonly PortConnectionState[] = []): StatusMark[] {
  return PORT_STATE_ORDER.filter((state) => !omit.includes(state)).map(
    (state) => PORT_STATE_MARKS[state],
  );
}

// --- Panel positions -----------------------------------------------

/**
 * A panel position's four names, painted in the device-port colors they
 * correspond to — patched through is a complete link, one side only an
 * incomplete one — so the schedule and the live faceplate agree.
 */
export const PANEL_POSITION_MARKS: Readonly<Record<PanelPosition, StatusMark>> = {
  free: { id: 'free', label: PANEL_POSITION_LABELS.free, token: 'port-none', shape: 'outline' },
  linked: {
    id: 'linked',
    label: PANEL_POSITION_LABELS.linked,
    token: 'port-complete',
    shape: 'filled',
  },
  landed: {
    id: 'landed',
    label: PANEL_POSITION_LABELS.landed,
    token: 'port-landed',
    shape: 'dashed',
  },
  half: {
    id: 'half',
    label: PANEL_POSITION_LABELS.half,
    token: 'port-incomplete',
    shape: 'filled',
  },
};

// --- Capacity bands ---------------------------------------------------

/**
 * How full a thing is. The color carries the order, cool to hot, so the shape
 * only has to separate the two bands that are not a working level: an empty
 * outline for nothing in it, and hatching for a thing past what it is rated
 * for, which is a fault rather than a busier shade of full.
 */
const CAPACITY_MARKS: Readonly<Record<CapacityBand, StatusMark>> = {
  unknown: {
    id: 'unknown',
    label: CAPACITY_BAND_LABELS.unknown,
    token: 'capacity-empty',
    shape: 'outline',
  },
  empty: {
    id: 'empty',
    label: CAPACITY_BAND_LABELS.empty,
    token: 'capacity-empty',
    shape: 'outline',
  },
  light: {
    id: 'light',
    label: CAPACITY_BAND_LABELS.light,
    token: 'capacity-light',
    shape: 'filled',
  },
  busy: { id: 'busy', label: CAPACITY_BAND_LABELS.busy, token: 'capacity-busy', shape: 'filled' },
  full: { id: 'full', label: CAPACITY_BAND_LABELS.full, token: 'capacity-full', shape: 'filled' },
  over: { id: 'over', label: CAPACITY_BAND_LABELS.over, token: 'capacity-over', shape: 'striped' },
};

/** The mark for how full something is: a band of `shared/capacity.ts`, drawn. */
export function capacityMark(band: CapacityBand): StatusMark {
  return CAPACITY_MARKS[band];
}

/**
 * The capacity key. `unknown` is left out, as it is from `CAPACITY_LEGEND`:
 * it is the absence of a figure rather than a level of fullness, and a key
 * that listed it would invite someone to read gray as a measurement.
 */
export const CAPACITY_LEGEND_MARKS: readonly StatusMark[] = (
  ['empty', 'light', 'busy', 'full', 'over'] satisfies readonly CapacityBand[]
).map((band) => CAPACITY_MARKS[band]);

// --- Item status ------------------------------------------------------------

const ITEM_STATUS_MARKS: Readonly<Record<ItemStatus, StatusMark>> = {
  planned: {
    id: 'planned',
    label: ITEM_STATUS_LABELS.planned,
    token: STATUS_TONES.info,
    shape: 'outline',
  },
  installed: {
    id: 'installed',
    label: ITEM_STATUS_LABELS.installed,
    token: STATUS_TONES.good,
    shape: 'filled',
  },
  spare: {
    id: 'spare',
    label: ITEM_STATUS_LABELS.spare,
    token: STATUS_TONES.neutral,
    shape: 'outline',
  },
  retired: {
    id: 'retired',
    label: ITEM_STATUS_LABELS.retired,
    token: STATUS_TONES.neutral,
    shape: 'dashed',
  },
};

/**
 * The mark beside a device's name: its status when that is not the norm, and
 * nothing when it is. The same rule `itemStatusTag` has always applied — an
 * installed device wears no chip — now carrying a color and a shape as well
 * as the word.
 */
export function itemStatusMark(status: ItemStatus): StatusMark | null {
  return status === DEFAULT_ITEM_STATUS ? null : ITEM_STATUS_MARKS[status];
}

// --- Run status -------------------------------------------------------------

const DROP_STATUS_MARKS: Readonly<Record<DropStatus, StatusMark>> = {
  active: {
    id: 'active',
    label: DROP_STATUS_LABELS.active,
    token: STATUS_TONES.good,
    shape: 'filled',
  },
  spare: {
    id: 'spare',
    label: DROP_STATUS_LABELS.spare,
    token: STATUS_TONES.neutral,
    shape: 'outline',
  },
};

/** A run's state: pulled and carrying links, or pulled and held in reserve. */
export function dropStatusMark(status: DropStatus): StatusMark {
  return DROP_STATUS_MARKS[status];
}

// --- Tester verdicts ---------------------------------------------------

const READING_RESULT_MARKS: Readonly<Record<ReadingResult, StatusMark>> = {
  pass: {
    id: 'pass',
    label: READING_RESULT_LABELS.pass,
    token: STATUS_TONES.good,
    shape: 'filled',
  },
  fail: { id: 'fail', label: READING_RESULT_LABELS.fail, token: STATUS_TONES.bad, shape: 'filled' },
  // Inside the tester's limits but not clear of them: hatched, so "look at
  // this one" survives a gray print.
  marginal: {
    id: 'marginal',
    label: READING_RESULT_LABELS.marginal,
    token: STATUS_TONES.warn,
    shape: 'striped',
  },
};

export function readingResultMark(result: ReadingResult): StatusMark {
  return READING_RESULT_MARKS[result];
}

/** The verdict key, in the order a tester's results are worth reading. */
export const READING_RESULT_LEGEND: readonly StatusMark[] = READING_RESULTS.map(
  (result) => READING_RESULT_MARKS[result],
);

// --- Note levels -------------------------------------------------------

/**
 * A note's level, on a flag banner and in the notes log. Danger is a filled
 * fault, a warning is hatched (look at this, it is not broken), and info is
 * an outline: there, worth reading, nothing wrong.
 */
const NOTE_LEVEL_MARKS: Readonly<Record<NoteLevel, StatusMark>> = {
  info: { id: 'info', label: NOTE_LEVEL_LABELS.info, token: STATUS_TONES.info, shape: 'outline' },
  warning: {
    id: 'warning',
    label: NOTE_LEVEL_LABELS.warning,
    token: STATUS_TONES.warn,
    shape: 'striped',
  },
  danger: {
    id: 'danger',
    label: NOTE_LEVEL_LABELS.danger,
    token: STATUS_TONES.bad,
    shape: 'filled',
  },
};

export function noteLevelMark(level: NoteLevel): StatusMark {
  return NOTE_LEVEL_MARKS[level];
}

// --- Archived ---------------------------------------------------------

/**
 * An archived client or property, and every row under one: dashed and
 * neutral — still there, still readable, no longer in play.
 */
export const ARCHIVED_MARK: StatusMark = {
  id: 'archived',
  label: 'Archived',
  token: STATUS_TONES.neutral,
  shape: 'dashed',
};
/**
 * A record an import made that no one has verified yet: the file's word until a
 * person checks it, so outlined in the warning tone.
 */
export const IMPORTED_MARK: StatusMark = {
  id: 'imported',
  label: 'Imported, not yet verified',
  token: STATUS_TONES.warn,
  shape: 'outline',
};

// --- Checklist steps and sign-off ----------------------------

/**
 * A step marked not applicable: resolved, but not done. Dashed and neutral,
 * so it reads as "set aside" rather than as a check, in color and in gray.
 */
export const STEP_NA_MARK: StatusMark = {
  id: 'na',
  label: 'Not applicable',
  token: STATUS_TONES.neutral,
  shape: 'dashed',
};

/** A step that asks for a photo before its check, and has none yet. */
export const STEP_PHOTO_NEEDED_MARK: StatusMark = {
  id: 'photo-needed',
  label: 'Needs a photo',
  token: STATUS_TONES.warn,
  shape: 'outline',
};

/** A checklist or work order the customer signed off: accepted, and locked. */
export const SIGNED_OFF_MARK: StatusMark = {
  id: 'signed-off',
  label: 'Signed off',
  token: STATUS_TONES.good,
  shape: 'filled',
};

// --- Documentation completeness -----------------------------------

/**
 * How documented a property is, as a mark: complete (every check that applies
 * is full), mostly documented, or with gaps to fill. The percentage itself is
 * always said beside it; the mark says how to read it.
 */
export function completenessMark(percent: number): StatusMark {
  if (percent >= 100) {
    return { id: 'complete', label: 'Complete', token: STATUS_TONES.good, shape: 'filled' };
  }
  if (percent >= COMPLETENESS_MOSTLY_PERCENT) {
    return { id: 'mostly', label: 'Mostly documented', token: STATUS_TONES.info, shape: 'dashed' };
  }
  return { id: 'gaps', label: 'Gaps to fill', token: STATUS_TONES.warn, shape: 'outline' };
}

// --- Knowledge-base articles ------------------------------------

/**
 * A draft article: written, not yet anyone's reference. Dashed and neutral,
 * like a run that is present but not carried through.
 */
export const ARTICLE_DRAFT_MARK: StatusMark = {
  id: 'draft',
  label: 'Draft',
  token: STATUS_TONES.neutral,
  shape: 'dashed',
};

/**
 * Where an article stands against its review-by date: past it is a fault
 * (hatched, bad), due soon a warning (outline), comfortably ahead good. An
 * article with no date set draws no mark at all.
 */
const ARTICLE_REVIEW_MARKS: Readonly<Record<Exclude<ArticleReviewState, 'none'>, StatusMark>> = {
  overdue: {
    id: 'review-overdue',
    label: 'Review overdue',
    token: STATUS_TONES.bad,
    shape: 'striped',
  },
  soon: { id: 'review-soon', label: 'Review due soon', token: STATUS_TONES.warn, shape: 'outline' },
  ok: { id: 'review-up-to-date', label: 'Up to date', token: STATUS_TONES.good, shape: 'filled' },
};

export function articleReviewMark(state: ArticleReviewState): StatusMark | null {
  return state === 'none' ? null : ARTICLE_REVIEW_MARKS[state];
}
// --- Credential exchange ----------------------------------------

/** How each request state is drawn: waiting is an outline, an answer to review is a warning. */
const CREDENTIAL_REQUEST_LOOKS: Readonly<
  Record<CredentialRequestState, Pick<StatusMark, 'token' | 'shape'>>
> = {
  open: { token: STATUS_TONES.info, shape: 'outline' },
  submitted: { token: STATUS_TONES.warn, shape: 'filled' },
  accepted: { token: STATUS_TONES.good, shape: 'filled' },
  rejected: { token: STATUS_TONES.bad, shape: 'striped' },
  cancelled: { token: STATUS_TONES.neutral, shape: 'dashed' },
};

/** A credential request's state, in the team's words or, on the portal, the client's. */
export function credentialRequestMark(
  state: CredentialRequestState,
  audience: 'team' | 'client',
): StatusMark {
  const labels =
    audience === 'team' ? CREDENTIAL_REQUEST_STATE_LABELS : CREDENTIAL_REQUEST_PORTAL_LABELS;
  return { id: state, label: labels[state], ...CREDENTIAL_REQUEST_LOOKS[state] };
}

/** A one-time link: waiting is an outline, opened is done, revoked or expired is set aside. */
export const SECRET_LINK_MARKS: Readonly<Record<SecretLinkState, StatusMark>> = {
  live: {
    id: 'live',
    label: SECRET_LINK_STATE_LABELS.live,
    token: STATUS_TONES.info,
    shape: 'outline',
  },
  viewed: {
    id: 'viewed',
    label: SECRET_LINK_STATE_LABELS.viewed,
    token: STATUS_TONES.good,
    shape: 'filled',
  },
  revoked: {
    id: 'revoked',
    label: SECRET_LINK_STATE_LABELS.revoked,
    token: STATUS_TONES.neutral,
    shape: 'dashed',
  },
  expired: {
    id: 'expired',
    label: SECRET_LINK_STATE_LABELS.expired,
    token: STATUS_TONES.neutral,
    shape: 'dashed',
  },
};

// --- Backup runs -------------------------------------------------------

/** A backup run: running is an outline, succeeded is done, failed is bad and striped. */
export const BACKUP_OUTCOME_MARKS: Readonly<Record<BackupOutcome, StatusMark>> = {
  running: {
    id: 'running',
    label: BACKUP_OUTCOME_LABELS.running,
    token: STATUS_TONES.info,
    shape: 'outline',
  },
  succeeded: {
    id: 'succeeded',
    label: BACKUP_OUTCOME_LABELS.succeeded,
    token: STATUS_TONES.good,
    shape: 'filled',
  },
  failed: {
    id: 'failed',
    label: BACKUP_OUTCOME_LABELS.failed,
    token: STATUS_TONES.bad,
    shape: 'striped',
  },
};
