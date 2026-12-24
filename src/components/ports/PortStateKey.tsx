// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { portStateMarks } from '../../../shared/status-marks.ts';
import { t } from '../../i18n/index.ts';
import { StatusLegend } from '../StatusMark.tsx';
import styles from './port-state.module.css';
import type { PortConnectionState } from '../../../shared/port-state.ts';

// The shared color key for port connection states. The rack drawing, the ports
// screen, and the item page all render this same legend, so the four colors
// mean the same thing everywhere. Since P6 the key itself is the app-wide
// `StatusLegend`, drawn from the app-wide vocabulary, so a port state is keyed
// exactly as a capacity band or a tester's verdict is.

/** The CSS-module class carrying a state's fill and its readable text color. */
export const PORT_STATE_CLASS: Readonly<Record<PortConnectionState, string>> = {
  complete: styles['complete'] ?? '',
  incomplete: styles['incomplete'] ?? '',
  landed: styles['landed'] ?? '',
  none: styles['none'] ?? '',
};

interface PortStateKeyProps {
  /** States to leave out (a switch has no "keystone in" panel state, say). */
  readonly omit?: readonly PortConnectionState[];
}

export function PortStateKey({ omit = [] }: PortStateKeyProps) {
  return <StatusLegend label={t('port_state_key.port_state_key')} marks={portStateMarks(omit)} />;
}
