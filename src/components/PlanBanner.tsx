// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link, useLocation } from 'wouter';
import { formatDay } from '../../shared/date-format.ts';
import { READ_ONLY_STANDINGS, type Organization } from '../../shared/schemas/organization.ts';
import { useOrganization } from '../api/identity.ts';
import { useManages } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { BILLING_HREF, TERMS_HREF } from '../settings/sections.ts';
import { BannerLine } from './OfflineBanner.tsx';
import styles from './PlanBanner.module.css';

// The plan's banner, above every page of a staff account: while a payment is
// overdue but the grace period runs, that everything still works and until
// when; once the organization is read-only (the grace period over, the trial
// ended unsubscribed, or the subscription canceled), that it is, why, and that
// reading and exporting go on. An owner or admin gets the way to Billing
// (except on Billing itself); anyone else, whom to ask. A second line is for
// those who manage it alone: that the service's terms changed, on which day, and
// the way to the page that accepts them. Nothing is drawn while the organization
// is in good standing and has agreed to the terms in force. It sits at the top of the page's
// column, with the page's own gap below it before the heading.

/** A day the banner names, or "soon" before the Worker has said which. */
function day(iso: string | null): string {
  return iso === null ? 'soon' : formatDay(iso);
}

/**
 * What a manager is told of the service's terms, or null when they are agreed
 * to. An organization that never agreed to any is held at the page that asks
 * (auth/TermsGate.tsx), except on the Organization page, where this line says
 * why nothing else opens.
 */
function termsText({ terms }: Organization): string | null {
  if (terms === null || terms.state === 'accepted') {
    return null;
  }
  return terms.state === 'needed'
    ? t('plan_banner.terms_needed')
    : t('plan_banner.terms_changed', { day: formatDay(terms.version) });
}

/** What the banner says, or null when there is nothing to say. */
function bannerText(organization: Organization): string | null {
  const { billing } = organization;
  if (billing.standing === 'grace') {
    return `A payment failed. Everything keeps working until ${day(billing.graceEndsAt)}; after that this organization is read-only until the bill is paid.`;
  }
  if (!READ_ONLY_STANDINGS.has(billing.standing)) {
    return null;
  }
  const why =
    billing.standing === 'trial_ended'
      ? 'the trial has ended with more people than the Free plan has seats, so subscribe, or remove people to move to the Free plan'
      : billing.standing === 'cancelled'
        ? `the subscription ended, and its data is kept until ${day(billing.keptUntil)}`
        : 'payment is overdue';
  return `This organization is read-only: ${why}. Everything can still be read and exported.`;
}

export function PlanBanner() {
  const organization = useOrganization().data?.organization;
  const manages = useManages();
  const [location] = useLocation();
  const text = organization === undefined ? null : bannerText(organization);
  const terms =
    organization === undefined || !manages || location === TERMS_HREF
      ? null
      : termsText(organization);
  return (
    // Always in the document (empty until there is something to say) so the
    // announcement lands, as the offline banner's does.
    <div aria-live="polite" className={styles['plan']}>
      {text === null || organization === undefined ? null : (
        <BannerLine tone={organization.billing.standing === 'grace' ? 'info' : 'alert'}>
          <span>
            {text}{' '}
            {manages ? (
              location === BILLING_HREF ? null : (
                <Link href={BILLING_HREF}>{t('plan_banner.go_to_billing')}</Link>
              )
            ) : (
              'Ask an owner or admin to see to it.'
            )}
          </span>
        </BannerLine>
      )}
      {terms === null ? null : (
        <BannerLine tone="info">
          <span>
            {terms} <Link href={TERMS_HREF}>{t('plan_banner.read_and_accept_them')}</Link>
          </span>
        </BannerLine>
      )}
    </div>
  );
}
