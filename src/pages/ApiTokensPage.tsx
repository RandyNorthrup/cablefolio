// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useCreateToken, useMyTokens, useRevokeToken } from '../api/api-tokens.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { LockedAction, PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { Section } from '../components/Section.tsx';
import { ConnectAiClient } from '../components/tokens/ConnectAiClient.tsx';
import { RevokeTokenSheet } from '../components/tokens/RevokeTokenSheet.tsx';
import { TokenCreateForm } from '../components/tokens/TokenCreateForm.tsx';
import { TokenRows } from '../components/tokens/TokenRows.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import styles from './ApiTokensPage.module.css';
import { QueryState } from './query-state.tsx';
import type { ApiToken } from '../../shared/schemas/api-token.ts';

// One's own API tokens, for every role: what a script signs in with instead of
// the cookie (README "Authentication for scripts"). Minting shows the secret
// once; the list shows names and first characters; a revoke ends a token at
// once and keeps its row for the record. Below the list, "Connect an AI client"
// shows how to point an AI assistant at the MCP server with one of these
// tokens.

/** What no token may do: BEARER_REFUSED_PATHS and BEARER_READ_ONLY_PATHS in worker/auth/api-token.ts, in words. */
function tokenLimits(): readonly string[] {
  return [
    t('api_tokens_page.never_secrets'),
    t('api_tokens_page.never_accounts'),
    t('api_tokens_page.never_own_account'),
    t('api_tokens_page.never_tokens'),
    t('api_tokens_page.never_share'),
    t('api_tokens_page.never_organization'),
    t('api_tokens_page.never_backups'),
  ];
}

export function ApiTokensPage() {
  useDocumentTitle('API tokens');
  const tokens = useMyTokens();
  const create = useCreateToken();
  const revoke = useRevokeToken();
  const [revoking, setRevoking] = useState<ApiToken | null>(null);
  const close = () => {
    setRevoking(null);
  };
  const live = tokens.data?.tokens.filter((token) => token.revokedAt === null).length;
  const plan = usePlanFeature('api_tokens');

  return (
    <>
      <PageHeader
        title={t('api_tokens_page.api_tokens')}
        lead={
          <>
            {t('api_tokens_page.a_token_lets_a_script')}{' '}
            <code className={styles['code']}>{t('api_tokens_page.authorization_bearer')}</code>
            {t('api_tokens_page.what_a_token_can_do')}
          </>
        }
      />
      <Section
        title={t('api_tokens_page.personal_api_tokens')}
        count={live}
        addLabel={plan.included ? 'Create token' : undefined}
        addForm={
          plan.included
            ? (done) => (
                <TokenCreateForm
                  mutation={create}
                  onDone={() => {
                    create.reset();
                    done();
                  }}
                />
              )
            : undefined
        }
        actions={
          plan.included ? undefined : <LockedAction label={t('token_create_form.create_token')} />
        }
      >
        <PlanNote feature="api_tokens" />
        <QueryState
          query={tokens}
          what="tokens"
          render={({ tokens: list }) => (
            <TokenRows
              tokens={list}
              label={t('api_tokens_page.personal_api_tokens')}
              now={tokens.dataUpdatedAt}
              onRevoke={setRevoking}
            />
          )}
        />
        <details className={styles['never']}>
          <summary>{t('api_tokens_page.what_a_token_can_never_do')}</summary>
          <ul>
            {tokenLimits().map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </details>
      </Section>
      <ConnectAiClient settled={!tokens.isPending} />
      {revoking === null ? null : (
        <RevokeTokenSheet token={revoking} mutation={revoke} onClose={close}>
          <strong>{revoking.name}</strong> ({revoking.prefix}
          {t('api_tokens_page.stops_working_at_once_anything')}
        </RevokeTokenSheet>
      )}
    </>
  );
}
