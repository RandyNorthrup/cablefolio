// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';

// Replaces global fetch with a tiny router keyed by "METHOD path". Handlers
// can be static replies or functions that receive the parsed JSON body, so
// component tests exercise real request/response handling without a server.

export interface FakeReply {
  readonly status: number;
  readonly body?: unknown;
  /**
   * Answer with `text` of this type rather than with `body` as JSON: what the
   * routes that serve bytes (a preset's product picture) reply with.
   */
  readonly contentType?: string;
  /** The body those replies carry, as the bytes a browser would read. */
  readonly text?: string;
  /** Further headers on those replies: a download's Content-Disposition. */
  readonly headers?: Readonly<Record<string, string>>;
}

export type FakeHandler = FakeReply | ((body: unknown) => FakeReply | Promise<FakeReply>);

/** An answer that waits until the test lets it go: what a page shows meanwhile. */
export function heldAnswer(body: unknown): {
  readonly handler: FakeHandler;
  readonly release: () => void;
} {
  const gate: { open?: () => void } = {};
  const opened = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  return {
    handler: async () => {
      await opened;
      return { status: HTTP_STATUS.OK, body };
    },
    release: () => {
      gate.open?.();
    },
  };
}

export interface FakeApiCall {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

export function fakeApi(routes: Record<string, FakeHandler>): { calls: FakeApiCall[] } {
  const calls: FakeApiCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const path =
        typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, path, body });
      const handler = routes[`${method} ${path}`];
      if (handler === undefined) {
        return await Promise.resolve(
          Response.json(
            { error: 'not_found', message: `no fake for ${method} ${path}` },
            { status: HTTP_STATUS.NOT_FOUND },
          ),
        );
      }
      const reply = typeof handler === 'function' ? await handler(body) : handler;
      if (reply.status === HTTP_STATUS.NO_CONTENT) {
        return await Promise.resolve(new Response(null, { status: reply.status }));
      }
      if (reply.contentType !== undefined) {
        return await Promise.resolve(
          new Response(reply.text ?? '', {
            status: reply.status,
            headers: { ...reply.headers, 'Content-Type': reply.contentType },
          }),
        );
      }
      return await Promise.resolve(Response.json(reply.body ?? null, { status: reply.status }));
    }),
  );
  return { calls };
}
