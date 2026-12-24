// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import styles from './SkipLink.module.css';

// The first tab stop of a shell — the app's and the client portal's — and the
// id of the landmark it jumps to. Both are written here, once: a skip link
// naming an id no main element carries is a link to nowhere, and that is
// exactly what a second copy of either eventually becomes.

/** The id of the `<main>` a shell draws its page into, which the skip link names. */
export const MAIN_ID = 'main';

/** The link before everything else: off-screen until it has focus, then over the header. */
export function SkipLink() {
  return (
    <a className={styles['skip']} href={`#${MAIN_ID}`}>
      {t('skip_link.skip_to_content')}
    </a>
  );
}
