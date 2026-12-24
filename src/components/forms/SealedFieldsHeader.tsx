// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import editor from './editor.module.css';

// The header above a group of sealed secret fields (access codes, vault
// entry): the "sealed on the server" line and a show/hide toggle, shared by
// the access form and the vault form so the two read the same.

interface SealedFieldsHeaderProps {
  readonly visible: boolean;
  readonly onToggle: () => void;
  /** The toggle's labels, e.g. "Show codes" / "Hide codes". */
  readonly showLabel: string;
  readonly hideLabel: string;
}

export function SealedFieldsHeader({
  visible,
  onToggle,
  showLabel,
  hideLabel,
}: SealedFieldsHeaderProps) {
  return (
    <div className={editor['header']}>
      <p className={editor['empty']}>{t('sealed_fields_header.sealed_on_the_server_revealed')}</p>
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        aria-pressed={visible}
        onClick={onToggle}
      >
        {visible ? hideLabel : showLabel}
      </button>
    </div>
  );
}
