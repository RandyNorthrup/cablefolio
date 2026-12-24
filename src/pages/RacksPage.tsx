// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { RESOURCE_TABS } from '../../shared/schemas/resources.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { ResourceView } from './ResourcesPage.tsx';

// The Racks quick page: every rack across every client with where it sits,
// searchable, sortable, click-through, and CSV — the racks tab of the Resources
// view as its own address, so a rack list is one click from anywhere rather
// than buried behind the tab bar.
//
// The "In use" and "PoE" columns say how full each rack is, colored by the one
// capacity key the floor plan's room coloring uses, so a full rack and a full
// room read the same. A rack whose height was never set, or one holding no
// switch that declares a PoE budget, reads "—" and takes no color: not knowing
// how big a thing is is not the same as it being empty. Each figure wears its
// band's mark, the key's own swatch and shape.

export function RacksPage() {
  useReportCurrentClient(null);
  useDocumentTitle('Racks');
  return (
    <>
      <PageHeader title={t('racks_page.racks')} lead={RESOURCE_TABS.racks.lead} />
      <ResourceView type="racks" title={t('racks_page.all_racks')} />
    </>
  );
}
