// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { SEARCH_QUERY_MIN_LENGTH } from '../../shared/constants.ts';
import { NODE_TYPES } from '../../shared/schemas/common.ts';
import { ARCHIVED_MARK } from '../../shared/status-marks.ts';
import { searchable, useSearchResults } from '../api/search.ts';
import fields from '../components/form/fields.module.css';
import { Icon } from '../components/Icon.tsx';
import { NODE_KINDS as KIND, nodeIcon } from '../components/node-kinds.ts';
import { NodeList, type NodeListEntry } from '../components/NodeList.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './SearchPage.module.css';
import type { SearchResult } from '../../shared/schemas/search.ts';

// Search results: what matched and where it sits, grouped by kind, each a
// link to the node's page. The query lives in the address so a result page
// can be shared or returned to.

function queryFrom(search: string): string {
  return new URLSearchParams(search).get('q') ?? '';
}

/** A found node as a row: what matched, and where it sits. */
function entryOf(hit: SearchResult): NodeListEntry {
  return {
    id: hit.id,
    href: hit.href ?? nodeHref(hit.type, hit.id),
    title: hit.name,
    icon: nodeIcon(hit.type, hit.itemType),
    mark: hit.archived === true ? ARCHIVED_MARK : null,
    facts: [
      { label: 'What matched', value: hit.matched },
      { label: 'Where', value: hit.path.map((entry) => entry.name).join(' › ') },
    ],
  };
}

export function SearchPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const query = queryFrom(search);
  const [draft, setDraft] = useState(query);
  const inputId = useId();
  const results = useSearchResults(query);
  useDocumentTitle('Search');

  return (
    <>
      <PageHeader title={t('app_shell.search')} />
      <form
        className={styles['form']}
        role="search"
        aria-label={t('search_page.search_everything')}
        onSubmit={(event) => {
          event.preventDefault();
          navigate(`/search?q=${encodeURIComponent(draft.trim())}`);
        }}
      >
        <label className={`${fields['label'] ?? ''} ${styles['what'] ?? ''}`} htmlFor={inputId}>
          {t('search_page.names_addresses_serials_ips_port')}
        </label>
        <div className={styles['row']}>
          <input
            id={inputId}
            className={fields['input']}
            type="search"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
          />
          <button className={buttons['primary']} type="submit">
            <Icon name="search" />
            <span>{t('app_shell.search')}</span>
          </button>
        </div>
      </form>
      {searchable(query) ? (
        <QueryState
          query={results}
          what="search results"
          render={({ results: hits, truncated }) => {
            if (hits.length === 0) {
              return (
                <div className={surfaces['empty']}>
                  <Icon name="search" size="1.5rem" />
                  <p>
                    {t('search_page.nothing_contains')}
                    {query}”.
                  </p>
                </div>
              );
            }
            return (
              <>
                <p className={styles['hint']} role="status">
                  {hits.length} {hits.length === 1 ? 'result' : 'results'} {t('search_page.for')}
                  {query}”{truncated ? '; narrow the search to see the rest' : ''}.
                </p>
                {NODE_TYPES.map((type) => {
                  const ofKind = hits.filter((hit) => hit.type === type);
                  if (ofKind.length === 0) {
                    return null;
                  }
                  return (
                    <Section key={type} title={KIND[type].plural} count={ofKind.length}>
                      <NodeList
                        label={KIND[type].plural}
                        entries={ofKind.map((hit) => entryOf(hit))}
                        emptyText={t('search_page.nothing_contains')}
                        filterable={false}
                      />
                    </Section>
                  );
                })}
              </>
            );
          }}
        />
      ) : (
        <p className={styles['hint']}>
          {t('search_page.type_at_least')} {SEARCH_QUERY_MIN_LENGTH}{' '}
          {t('search_page.characters_and_press_search')}
        </p>
      )}
    </>
  );
}
