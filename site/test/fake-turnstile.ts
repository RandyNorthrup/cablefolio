// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Turnstile's siteverify, answered in the test runner (vitest.config.ts
// `outboundService` for the site-worker project), so the forms' tests never
// reach the network. The token names the answer:
//
//   pass:<action>         success, for that action, on the test hostname
//   pass:<action>@<host>  success, for that action, on another hostname
//   anything else         refused, as Turnstile refuses a forged token
//
// Any other host is refused outright, so a test that reaches somewhere
// unexpected fails loudly.

export const TURNSTILE_HOST = 'challenges.cloudflare.com';
export const TEST_SITE_HOST = 'cablefolio.com';
const PASS = /^pass:(?<action>[a-z]+)(?:@(?<host>[a-z.]+))?$/u;
const BAD_GATEWAY = 502;
const NOT_FOUND = 404;

export async function fakeTurnstile(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== TURNSTILE_HOST) {
    return new Response(`refused: ${url.hostname}`, { status: BAD_GATEWAY });
  }
  if (url.pathname !== '/turnstile/v0/siteverify' || request.method !== 'POST') {
    return new Response('not found', { status: NOT_FOUND });
  }
  const form = await request.formData();
  const response = form.get('response');
  const secretValue = form.get('secret');
  const token = typeof response === 'string' ? response : '';
  const secret = typeof secretValue === 'string' ? secretValue : '';
  const match = PASS.exec(token);
  if (secret === '' || match?.groups === undefined) {
    return Response.json({ success: false, 'error-codes': ['invalid-input-response'] });
  }
  return Response.json({
    success: true,
    action: match.groups['action'],
    hostname: match.groups['host'] ?? TEST_SITE_HOST,
    'error-codes': [],
  });
}
