// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { clientIcon } from '../../shared/place-icons.ts';
import { isArchived } from '../../shared/schemas/client.ts';
import { useClients, useClientTree, useConnections } from '../api/hooks.ts';
import { SIDEBAR_CLIENT_PAGE_ROWS } from '../constants.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import { Icon } from './Icon.tsx';
import { clientIconFromSummary } from './place-icons.ts';
import { ShowMore, usePagedRows } from './ShowMore.tsx';
import styles from './SidebarNav.module.css';
import { ToolbarSearch } from './Toolbar.tsx';
import { TreeView } from './TreeView.tsx';
import type { ClientListEntry } from '../../shared/schemas/responses.ts';

interface SidebarNavProps {
  /** The client the visible page belongs to, or null on the client list. */
  readonly clientId: string | null;
  /**
   * The node being viewed, highlighted in the tree — and, while a client's
   * page is still loading and the rail is still the client list, the client
   * that list keeps in view whichever page of it that client sits on.
   */
  readonly currentId: string | null;
}

/** The clients whose name or ID holds `find`; a blank box matches every one. */
function findClients(
  clients: readonly ClientListEntry[],
  find: string,
): readonly ClientListEntry[] {
  const needle = find.trim().toLowerCase();
  return needle === ''
    ? clients
    : clients.filter(
        (client) =>
          client.name.toLowerCase().includes(needle) ||
          client.identifier.toLowerCase().includes(needle),
      );
}

/**
 * The page of clients the rail draws: the first `SIDEBAR_CLIENT_PAGE_ROWS`
 * of the matches, and the client whose page is being opened even when it
 * sorts past them, so the rail never loses the client in front of you while
 * its page loads. The open client joins the end of the page rather than
 * jumping the order the rest are read in.
 */
function railClients(
  matching: readonly ClientListEntry[],
  drawn: readonly ClientListEntry[],
  currentId: string | null,
): readonly ClientListEntry[] {
  const open = matching.find((client) => client.id === currentId);
  return open === undefined || drawn.includes(open) ? drawn : [...drawn, open];
}

/** The rail on the client list: every client, one tap away. */
function ClientList({ currentId }: { readonly currentId: string | null }) {
  const clients = useClients();
  const [find, setFind] = useState('');
  // An archived client leaves the rail, unless it is the one open.
  const live = (clients.data?.clients ?? []).filter(
    (client) => !isArchived(client) || client.id === currentId,
  );
  const matching = findClients(live, find);
  const paged = usePagedRows(matching, SIDEBAR_CLIENT_PAGE_ROWS);
  const drawn = railClients(matching, paged.drawn, currentId);
  return (
    <nav className={styles['nav']} aria-label={t('breadcrumb.clients')}>
      <p className={styles['heading']}>{t('breadcrumb.clients')}</p>
      {clients.isPending ? (
        <p className={styles['hint']}>{t('sidebar_nav.loading_clients')}</p>
      ) : null}
      {clients.isError ? (
        <p className={styles['hint']}>{t('sidebar_nav.the_clients_could_not_be')}</p>
      ) : null}
      {clients.data === undefined ? null : clients.data.clients.length === 0 ? (
        <p className={styles['hint']}>{t('sidebar_nav.none_yet_add_a_client')}</p>
      ) : (
        <>
          {/* The way to a client the first page does not reach: an estate of
              1,400 is fifty-six pages of rail, and two keystrokes here is
              quicker than any of them. */}
          <div className={styles['find']}>
            <ToolbarSearch
              label={t('sidebar_nav.find_a_client_by_name')}
              placeholder={t('sidebar_nav.find_a_client')}
              value={find}
              onChange={setFind}
            />
          </div>
          {drawn.length === 0 ? (
            <p className={styles['hint']}>{t('sidebar_nav.no_client_matches_that')}</p>
          ) : (
            <ul className={styles['list']}>
              {drawn.map((client) => (
                <li key={client.id}>
                  <Link
                    className={styles['entry']}
                    href={nodeHref('client', client.id)}
                    aria-current={client.id === currentId ? 'page' : undefined}
                  >
                    <Icon name={clientIconFromSummary(client.summary)} className={styles['icon']} />
                    <span className={styles['label']} title={client.name}>
                      {client.name}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className={styles['more']}>
            <ShowMore more={paged.more} onShowMore={paged.showMore} />
          </div>
        </>
      )}
    </nav>
  );
}

/**
 * Desktop navigation rail: inside a client, a way back plus that client's
 * whole tree; on the client list, a page of the clients with the filter box
 * that reaches the rest.
 */
export function SidebarNav({ clientId, currentId }: SidebarNavProps) {
  const tree = useClientTree(clientId);
  const connections = useConnections(clientId);

  if (clientId === null) {
    return <ClientList currentId={currentId} />;
  }

  return (
    <nav className={styles['nav']} aria-label={t('sidebar_nav.client_tree')}>
      <Link className={styles['back']} href="/">
        <Icon name="arrow-left" />
        {t('sidebar_nav.all_clients')}
      </Link>
      {tree.isPending ? <p className={styles['hint']}>{t('sidebar_nav.loading_tree')}</p> : null}
      {tree.isError ? (
        <p className={styles['hint']}>{t('sidebar_nav.the_tree_could_not_be')}</p>
      ) : null}
      {tree.data === undefined ? null : (
        <>
          <Link
            className={styles['client']}
            href={nodeHref('client', clientId)}
            aria-current={currentId === clientId ? 'page' : undefined}
          >
            <Icon
              name={clientIcon(tree.data.properties.map((entry) => entry.property.kind))}
              className={styles['icon']}
            />
            <span className={styles['label']} title={tree.data.client.name}>
              {tree.data.client.name}
            </span>
          </Link>
          {tree.data.properties.length === 0 ? (
            <p className={styles['hint']}>{t('sidebar_nav.no_properties_yet')}</p>
          ) : (
            <TreeView
              tree={tree.data}
              currentId={currentId}
              connections={connections.data?.connections ?? []}
            />
          )}
        </>
      )}
    </nav>
  );
}
