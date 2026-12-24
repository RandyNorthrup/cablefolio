// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatDay } from '../../shared/date-format.ts';
import {
  type ShareLink,
  type ShareLinkInput,
  shareLinkState,
} from '../../shared/schemas/share-link.ts';
import { shownCreator } from '../../shared/schemas/user.ts';
import { useCreateShareLink, useRevokeShareLink, useShareLinks } from '../api/share-links.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ShareLinkForm } from './forms/ShareLinkForm.tsx';
import { Icon } from './Icon.tsx';
import {
  LockedAction,
  PlanLimitNote,
  PlanNote,
  usePlanFeature,
  usePlanLimit,
} from './PlanFeature.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { SecretReveal } from './SecretReveal.tsx';
import { Section } from './Section.tsx';
import { describeRelativeTime } from './security/relative-time.ts';
import styles from './ShareLinks.module.css';
import type { FormMutation } from './form/use-submit.ts';

// The Share section of a property page, for managers only. A share link opens a
// read-only copy of this property's report to anyone holding its URL, with no
// account: the section leads with what that means, hands the URL over exactly
// once through the same SecretReveal an API token uses, and puts Revoke behind
// the same RemoveSheet every other list uses. On a tier without share links the
// new-link action is drawn locked with the plan that has it; the links already
// made can still be revoked.
//
// Nothing here can recover a secret: a row carries only the prefix, and
// the URL below comes from the create reply, held in this component's own
// state until the page is left.

const NEW_LINK = 'New share link';

const STATE_LABELS = { live: 'Live', revoked: 'Revoked', expired: 'Expired' } as const;

function linkName(share: ShareLink): string {
  return share.label === '' ? `Link ${share.prefix}` : share.label;
}

interface RowProps {
  readonly share: ShareLink;
  readonly now: number;
  readonly onRevoke: (share: ShareLink) => void;
}

function Row({ share, now, onRevoke }: RowProps) {
  const state = shareLinkState(share, now);
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-text']}>
        <p className={surfaces['row-name']}>
          {linkName(share)}
          <code className={surfaces['code']}>{share.prefix}…</code>
          {state === 'live' ? null : (
            <span className={`${surfaces['pill'] ?? ''} ${surfaces['pill-quiet'] ?? ''}`}>
              {STATE_LABELS[state]}
            </span>
          )}
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>
            {share.revokedAt === null
              ? `${state === 'expired' ? 'Expired' : 'Expires'} ${formatDay(share.expiresAt)}`
              : `Revoked ${formatDay(share.revokedAt)}`}
          </span>
          <span>{share.viewCount === 1 ? '1 view' : `${String(share.viewCount)} views`}</span>
          {share.lastViewedAt === null ? null : (
            <span>
              {t('share_links.last_opened')} {describeRelativeTime(share.lastViewedAt, now)}
            </span>
          )}
          {share.createdByUsername === '' ? null : (
            <span>
              {t('credential_exchange.made_by')} {shownCreator(share)}
            </span>
          )}
        </p>
      </div>
      {state === 'live' ? (
        <button
          className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-label={`Revoke ${linkName(share)}`}
          onClick={() => {
            onRevoke(share);
          }}
        >
          {t('credential_exchange.revoke')}
        </button>
      ) : null}
    </li>
  );
}

interface ShareLinksProps {
  readonly propertyId: string;
}

export function ShareLinks({ propertyId }: ShareLinksProps) {
  const shares = useShareLinks(propertyId, true);
  const create = useCreateShareLink(propertyId);
  const revoke = useRevokeShareLink();
  const plan = usePlanFeature('share_links');
  // The plan's cap on live links (the Free and Starter plans keep one).
  const cap = usePlanLimit('shareLinks');
  const open = plan.included && !cap.reached;
  const [madeUrl, setMadeUrl] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ShareLink | null>(null);
  const closeRevoke = () => {
    setRevoking(null);
  };
  // "Live" is decided against the moment the list was fetched, which is
  // what its dates were true at; a later render does not expire a row.
  const now = shares.dataUpdatedAt;

  // The create reply carries the only copy of the URL, so the form's
  // mutation is wrapped rather than passed straight through: the reply is
  // kept here, and the form still gets the plain success it expects.
  const formMutation: FormMutation<ShareLinkInput> = {
    isPending: create.isPending,
    mutate: (variables, options) => {
      create.mutate(variables, {
        onSuccess: (reply) => {
          setMadeUrl(reply.url);
          options?.onSuccess?.();
        },
        onError: (error) => {
          options?.onError?.(error);
        },
      });
    },
  };

  return (
    <Section
      title={t('share_links.share')}
      count={shares.data?.shares.length}
      addLabel={open ? NEW_LINK : undefined}
      addForm={
        open
          ? (close) => (
              <ShareLinkForm
                mutation={formMutation}
                submitLabel={NEW_LINK}
                onSaved={close}
                onCancel={close}
              />
            )
          : undefined
      }
      actions={open ? undefined : <LockedAction label={NEW_LINK} reason={cap.sentence} />}
    >
      <PlanNote feature="share_links" />
      {plan.included ? <PlanLimitNote limit="shareLinks" /> : null}
      <p className={styles['note']}>{t('share_links.a_share_link_opens_a')}</p>
      {madeUrl === null ? null : (
        <SecretReveal
          label={t('share_links.share_link')}
          secret={madeUrl}
          hint={t('share_links.send_this_address_to_whoever')}
          onDone={() => {
            setMadeUrl(null);
          }}
        />
      )}
      <QueryState
        query={shares}
        what="share links"
        render={({ shares: list }) => {
          const live = list.filter((share) => shareLinkState(share, now) === 'live');
          const past = list.filter((share) => shareLinkState(share, now) !== 'live');
          return (
            <>
              {live.length === 0 ? (
                <div className={surfaces['empty']}>
                  <Icon name="link" size="1.5rem" />
                  <p>{t('share_links.no_live_share_links')}</p>
                </div>
              ) : (
                <ul className={surfaces['rows']} aria-label={t('share_links.share_links')}>
                  {live.map((share) => (
                    <Row key={share.id} share={share} now={now} onRevoke={setRevoking} />
                  ))}
                </ul>
              )}
              {past.length === 0 ? null : (
                <details className={styles['history']}>
                  <summary>
                    {t('share_links.expired_and_revoked')}
                    {past.length})
                  </summary>
                  <ul
                    className={surfaces['rows']}
                    aria-label={t('share_links.expired_and_revoked_share_links')}
                  >
                    {past.map((share) => (
                      <Row key={share.id} share={share} now={now} onRevoke={setRevoking} />
                    ))}
                  </ul>
                </details>
              )}
            </>
          );
        }}
      />
      {revoking === null ? null : (
        <RemoveSheet
          title={`Revoke ${linkName(revoking)}?`}
          verb="Revoke"
          pendingLabel="Revoking…"
          id={revoking.id}
          mutation={revoke}
          onClose={closeRevoke}
        >
          <p className={confirm['text']}>{t('share_links.the_link_stops_working_at')}</p>
        </RemoveSheet>
      )}
    </Section>
  );
}
