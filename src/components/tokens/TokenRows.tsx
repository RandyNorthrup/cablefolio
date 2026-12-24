// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { formatDay } from '../../../shared/date-format.ts';
import { API_TOKEN_SCOPE_LABELS, type ApiToken } from '../../../shared/schemas/api-token.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import surfaces from '../../styles/surfaces.module.css';
import { Icon } from '../Icon.tsx';
import { describeRelativeTime } from '../security/relative-time.ts';

// The rows of a token list, on the API page (one's own) and in a manager's
// sheet on the Accounts page (someone else's): the name, the first
// characters (all anyone ever sees of the secret again), the scope, when
// it expires, when it was last used, and a revoke button while it is live.
// A revoked token stays in the list, marked, so the record is visible.

interface TokenRowsProps {
  readonly tokens: readonly ApiToken[];
  /** The list's accessible name. */
  readonly label: string;
  /** Measured from when the list was fetched, which is what its times are relative to. */
  readonly now: number;
  readonly onRevoke: (token: ApiToken) => void;
}

function expiry(token: ApiToken, now: number): string {
  if (token.expiresAt === null) {
    return 'Never expires';
  }
  return Date.parse(token.expiresAt) <= now
    ? `Expired ${formatDay(token.expiresAt)}`
    : `Expires ${formatDay(token.expiresAt)}`;
}

export function TokenRows({ tokens, label, now, onRevoke }: TokenRowsProps) {
  if (tokens.length === 0) {
    return (
      <p className={surfaces['empty']}>
        <Icon name="terminal" />
        {t('token_rows.no_api_tokens_yet')}
      </p>
    );
  }
  return (
    <ul className={surfaces['rows']} aria-label={label}>
      {tokens.map((token) => (
        <li key={token.id} className={surfaces['row']}>
          <div className={surfaces['row-text']}>
            <p className={surfaces['row-name']}>
              {token.name}
              <code className={surfaces['code']}>{token.prefix}…</code>
              {token.revokedAt === null ? null : (
                <span className={`${surfaces['pill'] ?? ''} ${surfaces['pill-quiet'] ?? ''}`}>
                  {t('token_rows.revoked')}
                </span>
              )}
            </p>
            <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
              <span className={surfaces['pill']}>{API_TOKEN_SCOPE_LABELS[token.scope]}</span>
              <span>{expiry(token, now)}</span>
              <span>
                {token.lastUsedAt === null
                  ? 'Never used'
                  : `Last used ${describeRelativeTime(token.lastUsedAt, now)}`}
              </span>
              <span>
                {t('token_rows.created')} {formatDay(token.createdAt)}
              </span>
            </p>
          </div>
          {token.revokedAt === null ? (
            <button
              className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Revoke ${token.name}`}
              onClick={() => {
                onRevoke(token);
              }}
            >
              {t('credential_exchange.revoke')}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
