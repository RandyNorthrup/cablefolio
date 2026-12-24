// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { type SegmentOption, SegmentedControl } from '../components/SegmentedControl.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { type Theme, useTheme } from '../theme/theme.ts';

// Settings › Appearance: the theme. Three choices side by side say at a glance
// which is on; it is kept on this device, like the rail being open or shut.

const THEME_OPTIONS: readonly SegmentOption<Theme>[] = [
  { value: 'system', label: 'System', icon: 'monitor' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
];

export function AppearancePage() {
  useReportCurrentClient(null);
  useDocumentTitle('Appearance');
  const [theme, setTheme] = useTheme();
  return (
    <>
      <PageHeader title={t('appearance_page.appearance')} lead={t('appearance_page.lead')} />
      <Section title={t('theme_select.theme')}>
        <p className={surfaces['lead']}>{t('appearance_page.system_follows_this_device_s')}</p>
        <SegmentedControl
          label={t('theme_select.theme')}
          value={theme}
          onChange={setTheme}
          options={THEME_OPTIONS}
        />
      </Section>
    </>
  );
}
