// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { midSentence } from '../../shared/mid-sentence.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { CopyButton } from './CopyButton.tsx';
import { Icon } from './Icon.tsx';
import styles from './SecretReveal.module.css';

// A secret shown this once: an API token just minted, a webhook's signing
// secret just issued. The value sits in a selectable block beside a copy
// button, under a warning that it will not be shown again; "Done" is the
// only way on, so nobody closes it by accident.

interface SecretRevealProps {
  /** What the value is, for the block's accessible name ("API token"). */
  readonly label: string;
  readonly secret: string;
  /** Where it goes, in the person's words ("Put it in the script's Authorization header…"). */
  readonly hint: string;
  readonly onDone: () => void;
}

export function SecretReveal({ label, secret, hint, onDone }: SecretRevealProps) {
  return (
    <div className={surfaces['card']} role="group" aria-label={label}>
      <p className={styles['warning']} role="alert">
        <Icon name="lock" />
        {t('secret_reveal.copy_this')} {midSentence(label)} {t('secret_reveal.now_it_is_not_shown')}
      </p>
      <p className={styles['hint']}>{hint}</p>
      <p className={styles['secret']} aria-label={`${label} value`}>
        {secret}
      </p>
      <div className={styles['actions']}>
        <CopyButton label={midSentence(label)} value={secret} className={buttons['secondary']} />
        <button className={buttons['primary']} type="button" onClick={onDone}>
          {t('column_picker.done')}
        </button>
      </div>
    </div>
  );
}
