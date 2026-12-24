// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { webhookInputSchema, webhookUrlProblem } from './webhook.ts';

/** Plain http, spelled so the lint that prefers https does not read it as a slip. */
const PLAIN_HTTP = 'http:';

// The one rule for where a webhook may point, as the form and the Worker
// both apply it: https, no credentials, and nothing inside a private
// network written as an address.

describe('webhookUrlProblem', () => {
  it.each([
    'https://hooks.example.com/project-map',
    'https://hooks.example.com:8443/path?query=1',
    'https://203.0.113.9/hook',
    'https://[2001:db8::1]/hook',
    'https://8.8.8.8/',
  ])('accepts %s', (url) => {
    expect(webhookUrlProblem(url)).toBeNull();
  });

  it.each([
    ['not a url', 'Not a URL'],
    [`${PLAIN_HTTP}//hooks.example.com/`, 'Must start with https://'],
    ['ftp://hooks.example.com/', 'Must start with https://'],
    ['https://user:pw@hooks.example.com/', 'Must not carry a username or password'],
    ['https://token@hooks.example.com/', 'Must not carry a username or password'],
    ['https://localhost/', 'Must not point at this host'],
    ['https://LOCALHOST:8443/', 'Must not point at this host'],
    ['https://app.localhost/', 'Must not point at this host'],
  ])('refuses %s', (url, problem) => {
    expect(webhookUrlProblem(url)).toBe(problem);
  });

  it.each([
    'https://127.0.0.1/',
    'https://127.9.9.9/',
    'https://10.0.0.5/',
    'https://172.16.0.1/',
    'https://172.31.255.255/',
    'https://192.168.1.1/',
    'https://169.254.169.254/latest/meta-data',
    'https://100.64.0.1/',
    'https://0.0.0.0/',
    'https://224.0.0.1/',
    'https://255.255.255.255/',
    'https://[::1]/',
    'https://[::]/',
    'https://[0:0:0:0:0:0:0:1]/',
    'https://[fe80::1]/',
    'https://[fc00::1]/',
    'https://[fd12:3456::1]/',
    'https://[::ffff:127.0.0.1]/',
    'https://[::ffff:10.1.2.3]/',
  ])('refuses the private, local, or loopback literal %s', (url) => {
    expect(webhookUrlProblem(url)).toBe('Must not point at a private, local, or loopback address');
  });

  it.each([
    'https://172.15.0.1/',
    'https://172.32.0.1/',
    'https://100.63.0.1/',
    'https://11.0.0.1/',
  ])('accepts the public neighbor %s of a private range', (url) => {
    expect(webhookUrlProblem(url)).toBeNull();
  });
});

describe('webhookInputSchema', () => {
  it('carries the URL rule as the field error and wants at least one event', () => {
    const bad = z.safeParse(webhookInputSchema, { url: 'https://10.0.0.1/', events: [] });
    expect(bad.success).toBe(false);
    const messages = bad.success
      ? []
      : bad.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    expect(messages).toEqual([
      'url: Must not point at a private, local, or loopback address',
      'events: Pick at least one event',
    ]);
    const good = z.safeParse(webhookInputSchema, {
      url: ' https://hooks.example.com/x ',
      events: ['change'],
    });
    expect(good.success && good.data).toEqual({
      url: 'https://hooks.example.com/x',
      events: ['change'],
    });
  });
});
