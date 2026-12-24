// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId } from 'react';
import { Link, useLocation } from 'wouter';
import { Icon } from '../components/Icon.tsx';
import rail from '../components/SidebarNav.module.css';
import { t } from '../i18n/index.ts';
import { currentSection, SETTINGS_HREF, type SettingsGroup } from './sections.ts';
import styles from './SettingsNav.module.css';
import { useSettingsGroups } from './use-settings-groups.ts';

// The rail on a Settings page: what the client tree is everywhere else. Its
// rows are the tree rail's own (SidebarNav.module.css), so the two rails read
// as one design; a group's label names its list for a screen reader as well as
// the eye. The help pages open outside the shell, so they are on the Settings
// page rather than here.

function Group({ group, current }: { readonly group: SettingsGroup; readonly current: string }) {
  const labelId = useId();
  return (
    <div className={styles['group']}>
      <p id={labelId} className={rail['heading']}>
        {group.label}
      </p>
      <ul className={rail['list']} aria-labelledby={labelId}>
        {group.sections.map((section) => (
          <li key={section.href}>
            <Link
              className={rail['entry']}
              href={section.href}
              aria-current={section.href === current ? 'page' : undefined}
            >
              <Icon name={section.icon} className={rail['icon']} />
              <span className={rail['label']}>{section.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SettingsNav() {
  const [location] = useLocation();
  const groups = useSettingsGroups();
  const current = currentSection(location)?.href ?? '';
  return (
    <nav className={rail['nav']} aria-label={t('app_shell.settings')}>
      <Link className={rail['back']} href="/">
        <Icon name="arrow-left" size="1rem" />
        {t('sidebar_nav.all_clients')}
      </Link>
      <Link
        className={`${rail['client'] ?? ''} ${styles['title'] ?? ''}`}
        href={SETTINGS_HREF}
        aria-current={location === SETTINGS_HREF ? 'page' : undefined}
      >
        <Icon name="settings" className={rail['icon']} />
        <span className={rail['label']}>{t('app_shell.settings')}</span>
      </Link>
      {groups.map((group) => (
        <Group key={group.label} group={group} current={current} />
      ))}
    </nav>
  );
}
