// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { APP_NAME } from '../app-name.ts';
import { Icon } from '../components/Icon.tsx';
import { t } from '../i18n/first-load.ts';
import styles from './LoginPage.module.css';

/** The mark and name at the top of the sign-in, forgot, and reset cards. */
export function AuthBrand() {
  return (
    <div className={styles['brand']}>
      <span className={styles['mark']} aria-hidden="true">
        <Icon name="layers" size="1.4rem" />
      </span>
      <h1 className={styles['title']}>{APP_NAME}</h1>
    </div>
  );
}

/** What a page a mailed link opens says when the link has lost its token. */
export function MissingTokenNote() {
  return (
    <p className={styles['lead']} role="alert">
      {t('auth_brand.this_link_is_missing_its')}
    </p>
  );
}
