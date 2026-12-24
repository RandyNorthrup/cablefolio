// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';

// Which client the visible page belongs to, so the desktop sidebar can show
// that client's tree. Node pages report it from their breadcrumb path.

interface CurrentClient {
  readonly clientId: string | null;
  readonly setClientId: (clientId: string | null) => void;
}

const CurrentClientContext = createContext<CurrentClient | null>(null);

export function CurrentClientProvider({ children }: { readonly children: ReactNode }) {
  const [clientId, setClientId] = useState<string | null>(null);
  const value = useMemo(() => ({ clientId, setClientId }), [clientId]);
  return <CurrentClientContext value={value}>{children}</CurrentClientContext>;
}

export function useCurrentClient(): CurrentClient {
  const context = useContext(CurrentClientContext);
  if (context === null) {
    throw new Error('useCurrentClient must be used inside CurrentClientProvider');
  }
  return context;
}

/** Called by node pages once their path is known (null on the client list). */
export function useReportCurrentClient(clientId: string | null): void {
  const { setClientId } = useCurrentClient();
  useEffect(() => {
    setClientId(clientId);
  }, [clientId, setClientId]);
}
