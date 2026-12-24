// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useRevokeUserToken, useUserTokens } from '../../api/api-tokens.ts';
import { t } from '../../i18n/index.ts';
import { QueryState } from '../../pages/query-state.tsx';
import { Sheet } from '../Sheet.tsx';
import { RevokeTokenSheet } from './RevokeTokenSheet.tsx';
import { TokenRows } from './TokenRows.tsx';
import type { ApiToken } from '../../../shared/schemas/api-token.ts';
import type { User } from '../../../shared/schemas/user.ts';

// Someone else's API tokens, for a manager on the Accounts page: the same
// rows as the API page, with a revoke that names whose token it is. The
// Worker refuses this for the owner's account, as the page does not offer
// it.

interface UserTokensSheetProps {
  readonly user: User;
  readonly onClose: () => void;
}

export function UserTokensSheet({ user, onClose }: UserTokensSheetProps) {
  const tokens = useUserTokens(user.id, true);
  const revoke = useRevokeUserToken(user.id);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);
  return (
    <Sheet title={`API tokens of ${user.username}`} onClose={onClose}>
      <QueryState
        query={tokens}
        what="tokens"
        render={({ tokens: list }) => (
          <TokenRows
            tokens={list}
            label={`API tokens of ${user.username}`}
            now={tokens.dataUpdatedAt}
            onRevoke={setRevoking}
          />
        )}
      />
      {revoking === null ? null : (
        <RevokeTokenSheet
          token={revoking}
          mutation={revoke}
          onClose={() => {
            setRevoking(null);
          }}
        >
          <strong>{user.username}</strong>
          {t('user_tokens_sheet.s_token')} <strong>{revoking.name}</strong> ({revoking.prefix}
          {t('user_tokens_sheet.stops_working_at_once')}
        </RevokeTokenSheet>
      )}
    </Sheet>
  );
}
