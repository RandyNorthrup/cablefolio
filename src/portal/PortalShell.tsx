// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef } from 'react';
import { useLocation } from 'wouter';
import { sessionUser, useLogout, useSession } from '../auth/session.ts';
import { AccountMenu } from '../components/AccountMenu.tsx';
import { BrandLink } from '../components/BrandLink.tsx';
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx';
import { ThemeSelect } from '../components/ThemeSelect.tsx';
import { DocsLinks } from '../docs/DocsLinks.tsx';
import { useOpening } from '../hooks/use-opening.ts';
import { t } from '../i18n/index.ts';
import bar from '../styles/bar.module.css';
import styles from './Portal.module.css';
import type { ReactNode } from 'react';

// The portal's frame: the product's mark, the client's name, and the avatar's
// menu with the person's profile and sign out — the staff bar's own menu at the
// staff bar's height, so the two read as one product and a phone's bar holds
// the mark, the name, and the avatar and nothing that overflows it. At its
// foot: the user guide, what is new, the accessibility and privacy pages, and
// the theme. The portal has no Settings page to hold the theme the way the
// staff app's Appearance does, and a choice made once is not worth a place on a
// phone's bar, so it sits with the other things about the app rather than about
// the client. No search, no estate links, no tree: a client account has one
// client and reads it.

interface PortalShellProps {
  readonly clientName: string;
  readonly children: ReactNode;
}

export function PortalShell({ clientName, children }: PortalShellProps) {
  const logout = useLogout();
  const session = useSession();
  const [, navigate] = useLocation();
  const me = sessionUser(session.data);
  const mainRef = useRef<HTMLElement>(null);
  useOpening(mainRef);
  return (
    <div className={styles['shell']}>
      <SkipLink />
      <header className={bar['topbar']}>
        <BrandLink className={`${bar['brand'] ?? ''} ${styles['brand'] ?? ''}`} />
        <span className={styles['client']}>{clientName}</span>
        <nav className={styles['tools']} aria-label={t('account_menu.account_2')}>
          {me === null ? null : (
            <AccountMenu
              user={me}
              signingOut={logout.isPending}
              onSignOut={() => {
                logout.mutate(undefined, {
                  onSuccess: () => {
                    navigate('/login', { replace: true });
                  },
                });
              }}
            />
          )}
        </nav>
      </header>
      <main
        ref={mainRef}
        id={MAIN_ID}
        className={`${bar['main'] ?? ''} ${styles['main'] ?? ''}`}
        tabIndex={-1}
      >
        {children}
      </main>
      <footer className={styles['foot']}>
        <DocsLinks className={styles['docs']} linkClassName={styles['docs-link']} />
        <ThemeSelect />
      </footer>
    </div>
  );
}
