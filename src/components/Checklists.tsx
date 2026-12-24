// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { templateLabel } from '../../shared/checklists.ts';
import { formatDay } from '../../shared/date-format.ts';
import { checklistProgress, type ChecklistSummary } from '../../shared/schemas/checklist.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { useChecklists } from '../api/checklists.ts';
import { t } from '../i18n/index.ts';
import { checklistHref } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import { NodeList, type NodeListEntry } from './NodeList.tsx';

// A property's checklists as tappable rows: the name, which template it
// followed and who made it, how far along it is ("7 of 10 done"), whether the
// customer signed it off, and a check for one that is complete. Each opens the
// checklist's own page.

interface ChecklistsProps {
  readonly propertyId: string;
}

/** "Commissioning · Complete · Signed off · by Randy N": what the row says under the name. */
function subtitle(list: ChecklistSummary): string {
  return [
    templateLabel(list.templateName),
    list.completedAt === null ? '' : 'Complete',
    // A due date only while the list is still open.
    list.dueOn === null || list.completedAt !== null ? '' : `Due ${formatDay(list.dueOn)}`,
    list.signedOffAt === null ? '' : 'Signed off',
    `by ${shownName(list)}`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

function entryOf(list: ChecklistSummary): NodeListEntry {
  return {
    id: list.id,
    href: checklistHref(list.id),
    title: list.name,
    subtitle: subtitle(list),
    icon: list.completedAt === null ? 'file-text' : 'check',
    meta: checklistProgress(list),
  };
}

export function Checklists({ propertyId }: ChecklistsProps) {
  const checklists = useChecklists(propertyId);
  return (
    <QueryState
      query={checklists}
      what="checklists"
      render={({ checklists: list }) => (
        <NodeList
          label={t('checklists.checklists')}
          entries={list.map((entry) => entryOf(entry))}
          emptyText={t('checklists.no_checklists_yet_add_one')}
          emptyIcon="check"
        />
      )}
    />
  );
}
