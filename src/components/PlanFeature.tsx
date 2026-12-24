// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import {
  featureTierSentence,
  limitSentence,
  type PlanFeature,
  type PlanLimit,
  PLAN_TIER_LABELS,
  type PlanTier,
} from '../../shared/schemas/organization.ts';
import { useOrganization } from '../api/identity.ts';
import { useManages } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { BILLING_HREF } from '../settings/sections.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { Icon } from './Icon.tsx';
import styles from './PlanFeature.module.css';

// A feature the organization's tier does not include, as a page shows it: the
// action stays where it always is, disabled, and a note says which plan has it,
// with the way to the plans for an owner or admin and whom to ask for anyone
// else. An action nested in a row or a page's tools (Send once on a login,
// Import on a property, Edit on a custom type) is drawn the same way where it
// stands, its tooltip naming the plan. The Worker refuses the same action with
// 402 whatever the page shows (worker/http/plan.ts). Until the organization is
// read, and for the installation's own organization, every feature is open: the
// page never locks what it does not know is locked.

export interface PlanFeatureState {
  readonly included: boolean;
  /** The tier that first has it, when the organization's does not. */
  readonly tier: PlanTier | null;
}

export function usePlanFeature(feature: PlanFeature): PlanFeatureState {
  const organization = useOrganization().data?.organization;
  if (organization === undefined) {
    return { included: true, tier: null };
  }
  return {
    included: organization.features.includes(feature),
    tier: organization.availableIn[feature] ?? null,
  };
}

/**
 * A choice in a list that needs a locked feature (a role, an import's
 * source): drawn but not choosable, its words naming the plan that has it.
 */
export function lockedOption<T extends { readonly label: string }>(
  option: T,
  plan: PlanFeatureState,
): T & { readonly disabled: true } {
  const why =
    plan.tier === null
      ? 'not part of any plan here'
      : `comes with the ${PLAN_TIER_LABELS[plan.tier]} plan`;
  return { ...option, label: `${option.label} — ${why}`, disabled: true };
}

/** Why a feature is locked, and the way to the plans; nothing while it is open. */
export function PlanNote({ feature }: { readonly feature: PlanFeature }) {
  const plan = usePlanFeature(feature);
  const manages = useManages();
  if (plan.included) {
    return null;
  }
  return (
    <LockedPlanNote
      manages={manages}
      text={`${featureTierSentence(feature, plan.tier)}${manages ? '' : ' Ask an owner or admin to change the plan.'}`}
    />
  );
}

function LockedPlanNote({ text, manages }: { readonly text: string; readonly manages: boolean }) {
  return (
    <div className={`${surfaces['empty'] ?? ''} ${styles['note'] ?? ''}`} role="note">
      <Icon name="lock" />
      <p>{text}</p>
      {manages ? (
        <Link
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          href={BILLING_HREF}
        >
          {t('plan_feature.see_the_plans')}
        </Link>
      ) : null}
    </div>
  );
}

/** A cap the plan puts on a volume, as a page needs it: reached or not, and its sentence. */
export interface PlanLimitState {
  readonly reached: boolean;
  /** "The Free plan holds 3 properties, and every one is in use." — null while it is not reached. */
  readonly sentence: string | null;
}

/**
 * Whether the organization holds as many properties, or live share links, as
 * its plan allows. Until the organization is read, and for a plan with no cap
 * on it, nothing is reached: the page never locks what it does not know is
 * locked, and the Worker refuses the same action with 402 either way.
 */
export function usePlanLimit(limit: PlanLimit): PlanLimitState {
  const organization = useOrganization().data?.organization;
  const held = organization?.limits[limit];
  if (
    organization === undefined ||
    organization.tier === null ||
    held === undefined ||
    held.cap === null ||
    held.used < held.cap
  ) {
    return { reached: false, sentence: null };
  }
  return {
    reached: true,
    sentence: limitSentence(limit, held.cap, `${PLAN_TIER_LABELS[organization.tier]} plan`),
  };
}

/** What frees a place under each cap, said after the cap's sentence. */
const LIMIT_WAY_OUT: Readonly<Record<PlanLimit, string>> = {
  properties: 'Archived properties count, since they are kept.',
  shareLinks: 'Revoke one to make another.',
};

/** Why an action is locked by a cap, and the way to the plans; nothing while there is room. */
export function PlanLimitNote({ limit }: { readonly limit: PlanLimit }) {
  const state = usePlanLimit(limit);
  const manages = useManages();
  if (state.sentence === null) {
    return null;
  }
  return (
    <LockedPlanNote
      manages={manages}
      text={`${state.sentence} ${LIMIT_WAY_OUT[limit]}${manages ? '' : ' Ask an owner or admin about a larger plan.'}`}
    />
  );
}

/** How a locked action is drawn: as the open one would be where it stands. */
const LOCKED_LOOK = {
  /** A section's add action, in its heading row. */
  add: ['accent', 'small'],
  /** An action on a row: Send once, Edit. */
  row: ['secondary', 'small'],
  /** One of a page's tools: Import. */
  tool: ['secondary'],
} as const;

interface LockedActionProps {
  readonly label: string;
  /** The accessible name, where the words alone do not say whose action it is ("Send once: Router"). */
  readonly name?: string;
  /** The feature it needs: its sentence ("… comes with the Pro plan") is the control's tooltip. */
  readonly feature?: PlanFeature;
  /** Or the cap it is held by: that cap's sentence is the tooltip. */
  readonly reason?: string | null;
  readonly look?: keyof typeof LOCKED_LOOK;
}

/** An action drawn disabled, with the lock, while its feature is locked or its cap reached. */
export function LockedAction({ label, name, feature, reason, look = 'add' }: LockedActionProps) {
  const organization = useOrganization().data?.organization;
  const tooltip =
    feature === undefined
      ? (reason ?? undefined)
      : featureTierSentence(feature, organization?.availableIn[feature] ?? null);
  return (
    <button
      className={LOCKED_LOOK[look].map((part) => buttons[part] ?? '').join(' ')}
      type="button"
      disabled
      aria-label={name}
      data-tooltip={tooltip}
    >
      <Icon name="lock" />
      {label}
    </button>
  );
}
