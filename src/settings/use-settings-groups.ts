// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  useFieldSeat,
  useIsOperator,
  useManages,
  useManagesOneClient,
  useSession,
} from '../auth/session.ts';
import { type SettingsGroup, settingsGroupsFor } from './sections.ts';

/** The Settings sections the signed-in account is shown, on the page and in its rail. */
export function useSettingsGroups(): SettingsGroup[] {
  const session = useSession();
  const manages = useManages();
  const limited = useManagesOneClient();
  const fieldSeat = useFieldSeat();
  const operator = useIsOperator();
  return settingsGroupsFor({
    manages,
    limited,
    fieldSeat,
    billing: session.data?.billing === true,
    platform: operator && session.data?.tenants === true,
  });
}
