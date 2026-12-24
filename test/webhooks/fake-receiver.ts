// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';

// A stand-in for a webhook receiver, wired as the test Worker's outbound
// service (test/fake-outbound.ts) so deliveries run end to end without the
// network. It runs in Node, outside workerd, and keeps every request it
// was sent; a test reads them back through a control path on the same host
// (a test's own fetch goes through the outbound service too). The path
// picks the outcome:
//
//   /ok/<anything>        200
//   /fail/<anything>      500
//   /redirect/<anything>  302 to /ok/…, which a delivery must not follow
//   /_received?path=…     GET: the requests sent to that path, oldest first
//
// Paths carry a per-test token so tests that run in one process do not
// see each other's deliveries.

export const RECEIVER_HOST = 'hooks.example.test';
export const RECEIVER_ORIGIN = `https://${RECEIVER_HOST}`;
const RECEIVED_PATH = '/_received';

export interface ReceivedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

const received: ReceivedRequest[] = [];

export async function fakeReceiver(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === RECEIVED_PATH) {
    const path = url.searchParams.get('path') ?? '';
    return Response.json(received.filter((entry) => entry.path === path));
  }
  received.push({
    method: request.method,
    path: url.pathname,
    headers: Object.fromEntries(request.headers),
    body: await request.text(),
  });
  if (url.pathname.startsWith('/ok/')) {
    return new Response('received', { status: HTTP_STATUS.OK });
  }
  if (url.pathname.startsWith('/fail/')) {
    return new Response('receiver broke', { status: HTTP_STATUS.INTERNAL_SERVER_ERROR });
  }
  if (url.pathname.startsWith('/redirect/')) {
    return new Response(null, {
      status: HTTP_STATUS.FOUND,
      headers: { Location: `${RECEIVER_ORIGIN}/ok${url.pathname.slice('/redirect'.length)}` },
    });
  }
  return new Response('no such hook', { status: HTTP_STATUS.NOT_FOUND });
}
