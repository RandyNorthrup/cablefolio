// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId } from 'react';
import { Link } from 'wouter';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { useOpenShortcuts } from '../components/shortcuts-context.ts';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { DOCS_PAGES } from '../docs/DocsLinks.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { useSettingsGroups } from '../settings/use-settings-groups.ts';
import styles from './SettingsPage.module.css';
import type { SettingsGroup } from '../settings/sections.ts';

// Settings. On a wide screen the rail beside this page lists the same sections;
// this page says what each holds. On a phone, which has no rail, this page is
// the list. The help pages close it: they open in the docs frame, outside the
// app, so they are links here rather than rail rows, and the keyboard shortcuts
// open over the page.

function Group({ group }: { readonly group: SettingsGroup }) {
  const headingId = useId();
  return (
    <section className={styles['group']} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles['group-title']}>
        {group.label}
      </h2>
      <ul className={styles['sections']}>
        {group.sections.map((section) => (
          <li key={section.href}>
            <Link className={styles['section']} href={section.href}>
              <Icon name={section.icon} className={styles['icon']} />
              <span className={styles['text']}>
                <span className={styles['name']}>{section.label}</span>
                <span className={styles['description']}>{section.description}</span>
              </span>
              <Icon name="chevron-right" className={styles['chevron']} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SettingsPage() {
  useReportCurrentClient(null);
  useDocumentTitle('Settings');
  const groups = useSettingsGroups();
  const openShortcuts = useOpenShortcuts();
  const helpId = useId();
  return (
    <>
      <PageHeader
        title={t('app_shell.settings')}
        lead={t('settings_page.your_account_what_everyone_shares')}
      />
      <div className={styles['groups']}>
        {groups.map((group) => (
          <Group key={group.label} group={group} />
        ))}
        <section className={styles['group']} aria-labelledby={helpId}>
          <h2 id={helpId} className={styles['group-title']}>
            {t('settings_page.help')}
          </h2>
          <ul className={styles['sections']}>
            {DOCS_PAGES.map((page) => (
              <li key={page.href}>
                <Link className={styles['section']} href={page.href}>
                  <Icon name="file-text" className={styles['icon']} />
                  <span className={styles['text']}>
                    <span className={styles['name']}>{page.label}</span>
                  </span>
                  <Icon name="chevron-right" className={styles['chevron']} />
                </Link>
              </li>
            ))}
            <li>
              <button
                className={styles['section']}
                type="button"
                aria-keyshortcuts="?"
                onClick={openShortcuts}
              >
                <Icon name="terminal" className={styles['icon']} />
                <span className={styles['text']}>
                  <span className={styles['name']}>
                    {t('shortcuts_overlay.keyboard_shortcuts')}
                  </span>
                  <span className={styles['description']}>
                    {t('settings_page.also_opened_by_pressing')}
                  </span>
                </span>
                {/* Every row of the list ends in the chevron, this one too. */}
                <Icon name="chevron-right" className={styles['chevron']} />
              </button>
            </li>
          </ul>
        </section>
      </div>
    </>
  );
}
