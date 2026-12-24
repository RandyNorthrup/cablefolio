// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import { isTheme, THEMES, type Theme, useTheme } from '../theme/theme.ts';
import fields from './form/fields.module.css';
import styles from './ThemeSelect.module.css';

const LABELS: Record<Theme, string> = {
  system: 'System theme',
  light: 'Light theme',
  dark: 'Dark theme',
};

export function ThemeSelect() {
  const [theme, setTheme] = useTheme();
  return (
    <label className={styles['wrapper']}>
      <span className={styles['label']}>{t('theme_select.theme')}</span>
      {/* The app's own select (its box and chevron), not the browser's: in a
          portal's or a document's foot it stood out as the one control drawn
          another way, a size larger than the links beside it. */}
      <select
        className={`${fields['input'] ?? ''} ${fields['select'] ?? ''} ${styles['select'] ?? ''}`}
        value={theme}
        onChange={(event) => {
          const next: unknown = event.target.value;
          if (isTheme(next)) {
            setTheme(next);
          }
        }}
      >
        {THEMES.map((option) => (
          <option key={option} value={option}>
            {LABELS[option]}
          </option>
        ))}
      </select>
    </label>
  );
}
