// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// `compression` publishes Express-flavored types (@types/compression) whose
// request parameter is Express's Request, which Vite's connect server does
// not provide. The runtime only touches Node's IncomingMessage/ServerResponse,
// so this declares the connect-compatible signature the project actually uses.
declare module 'compression' {
  import type { IncomingMessage, ServerResponse } from 'node:http';

  type ConnectMiddleware = (
    req: IncomingMessage,
    res: ServerResponse,
    next: (error?: unknown) => void,
  ) => void;

  function compression(): ConnectMiddleware;
  export = compression;
}
