// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';

// The Back at the foot of a step of an import (the device, property, and
// migration imports): a secondary button before the step's way forward.

export function BackButton({ onBack }: { readonly onBack: () => void }) {
  return (
    <button className={buttons['secondary']} type="button" onClick={onBack}>
      {t('back_button.back')}
    </button>
  );
}
