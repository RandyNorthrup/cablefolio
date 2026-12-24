// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { ApiError, describeApiFailure } from '../api/http.ts';
import { DeadEnd } from '../components/DeadEnd.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import styles from './query-state.module.css';
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

interface QueryStateProps<T> {
  readonly query: UseQueryResult<T>;
  readonly what: string;
  readonly render: (data: T) => ReactNode;
}

/** Loading, not-found, and failure states for a page's main query. */
export function QueryState<T>({ query, what, render }: QueryStateProps<T>) {
  if (query.isPending) {
    return (
      <StatusMessage landing>
        {t('query_state.loading')} {what}…
      </StatusMessage>
    );
  }
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === HTTP_STATUS.NOT_FOUND) {
      return <DeadEnd title={t('query_state.gone', { what })} lead={t('query_state.gone_lead')} />;
    }
    return (
      <div className={styles['failed']}>
        <StatusMessage tone="error">
          {t('query_state.could_not_load_the')} {what}. {describeApiFailure(query.error)}
        </StatusMessage>
        <button
          className={buttons['secondary']}
          type="button"
          disabled={query.isFetching}
          onClick={() => {
            void query.refetch();
          }}
        >
          {query.isFetching ? 'Trying again…' : 'Try again'}
        </button>
      </div>
    );
  }
  return render(query.data);
}

interface QueriesStateProps {
  /** Every read the part is drawn from. */
  readonly queries: readonly UseQueryResult[];
  readonly what: string;
  readonly render: () => ReactNode;
}

/**
 * The same states for a part drawn from several reads at once, such as a rack's
 * devices and the links between them: nothing is drawn until every one has
 * answered, and the first that failed says so. Drawn from the devices alone,
 * the part would say that nothing is plugged in.
 */
export function QueriesState({ queries, what, render }: QueriesStateProps) {
  const unread = queries.find((query) => query.isError) ?? queries.find((query) => query.isPending);
  return unread === undefined ? (
    render()
  ) : (
    <QueryState query={unread} what={what} render={() => null} />
  );
}
