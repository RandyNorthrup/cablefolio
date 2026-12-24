// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef } from 'react';
import { Link } from 'wouter';
import { shownName } from '../../shared/schemas/user.ts';
import { useSwitchOrganization } from '../api/identity.ts';
import { type SessionUser, useSession } from '../auth/session.ts';
import { usePopover } from '../hooks/use-dismiss.ts';
import { t } from '../i18n/index.ts';
import { useOfflineState } from '../offline/state.ts';
import { PROFILE_HREF } from '../settings/sections.ts';
import surfaces from '../styles/surfaces.module.css';
import styles from './AccountMenu.module.css';
import { Avatar } from './Avatar.tsx';
import { Icon } from './Icon.tsx';

// The avatar's menu: who is signed in, the organization switcher for someone in
// more than one (the session moves on the Worker, then the app starts afresh in
// the organization chosen), the way to their profile, and sign out — the
// profile used to be a link on the avatar and again in the Settings popover,
// and Sign out a button of its own on a full bar. A disclosure (a button and
// the panel it shows), not an ARIA menu: its items are a link and a button,
// reached with Tab like any others. Escape or a press outside closes it, and
// the focus goes back to the avatar.

interface AccountMenuProps {
  readonly user: SessionUser;
  readonly onSignOut: () => void;
  /** Sign out is under way: its button waits. */
  readonly signingOut: boolean;
}

export function AccountMenu({ user, onSignOut, signingOut }: AccountMenuProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const session = useSession();
  const switching = useSwitchOrganization();
  const organizations = session.data?.organizations ?? [];
  const current = session.data?.organizationId;
  // Switching clears the offline copy, so it waits for the queue to empty.
  const { queued, failed, conflicts } = useOfflineState();
  const waiting = queued + failed + conflicts;
  const { open, setOpen, id, rootRef } = usePopover(buttonRef);
  const name = shownName(user);
  return (
    <div ref={rootRef} className={styles['root']}>
      {/* Named by its own words, not an aria-label, so what a screen reader
          says contains the name the eye reads beside the picture (WCAG
          2.5.3); the lead is for the ear. On a phone the picture alone shows. */}
      <button
        ref={buttonRef}
        className={styles['trigger']}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        data-tooltip={name}
        onClick={() => {
          setOpen((previous) => !previous);
        }}
      >
        <Avatar user={user} size="1.75rem" />
        <span className={styles['name']} data-tooltip-label="">
          {/* The space stays outside the lead: a name is built from each
              element's own trimmed words, so inside it would be lost. */}
          <span className={styles['lead']}>{t('account_menu.account')}</span> {name}
        </span>
        <Icon name="chevron-down" size="1rem" className={styles['caret']} />
      </button>
      {open ? (
        <div
          id={id}
          className={`${surfaces['popover'] ?? ''} ${styles['panel'] ?? ''}`}
          role="group"
          aria-label={t('account_menu.account_2')}
        >
          <div className={styles['who']}>
            <Avatar user={user} size="2.5rem" />
            <span className={styles['who-text']}>
              <span className={styles['who-name']}>{name}</span>
              {user.username === name ? null : (
                <span className={styles['who-username']}>{user.username}</span>
              )}
            </span>
          </div>
          {organizations.length > 1 ? (
            <div
              className={styles['organizations']}
              role="group"
              aria-labelledby={`${id}-organizations`}
            >
              <p id={`${id}-organizations`} className={styles['group-label']}>
                {t('account_menu.organisation')}
              </p>
              {organizations.map((organization) => (
                <button
                  key={organization.id}
                  className={styles['item']}
                  type="button"
                  aria-current={organization.id === current ? 'true' : undefined}
                  disabled={switching.isPending || waiting > 0}
                  onClick={() => {
                    if (organization.id !== current) {
                      switching.mutate({ organizationId: organization.id });
                    }
                  }}
                >
                  <Icon
                    name={organization.id === current ? 'check' : 'layers'}
                    className={styles['item-icon']}
                  />
                  {organization.name}
                </button>
              ))}
              {waiting > 0 ? (
                <p className={styles['wait']}>{t('account_menu.changes_are_waiting_to_be')}</p>
              ) : null}
            </div>
          ) : null}
          <Link
            className={styles['item']}
            href={PROFILE_HREF}
            onClick={() => {
              setOpen(false);
            }}
          >
            <Icon name="user" className={styles['item-icon']} />
            {t('account_menu.profile')}
          </Link>
          <button
            className={styles['item']}
            type="button"
            onClick={onSignOut}
            disabled={signingOut}
          >
            <Icon name="log-out" className={styles['item-icon']} />
            {t('password_change_gate.sign_out')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
