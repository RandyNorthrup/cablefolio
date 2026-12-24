// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DeadEnd } from '../components/DeadEnd.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <DeadEnd
      title={t('not_found_page.page_not_found')}
      lead={t('not_found_page.that_address_does_not_exist')}
    />
  );
}
