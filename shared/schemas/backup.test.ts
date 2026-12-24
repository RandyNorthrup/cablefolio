// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  backupDestinationInputSchema,
  backupDestinationPatchSchema,
  endpointOrigin,
  endpointProblem,
  normalisedPrefix,
} from './backup.ts';

// A backup destination's rules: the endpoint is an outbound https origin and
// nothing more, the bucket and region are named as S3 names them, the prefix is
// a safe folder path, and the passphrase is long enough.

/** Plain http, kept apart from its slashes so no tool rewrites the scheme the test is about. */
const PLAIN_HTTP = 'http:';

const VALID = {
  name: 'Offsite',
  provider: 'r2',
  endpoint: 'https://account.r2.cloudflarestorage.com',
  region: 'auto',
  bucket: 'docs-backups',
  prefix: 'nightly',
  accessKeyId: 'AKID',
  secretAccessKey: 'secret',
  passphrase: 'a passphrase of enough length',
  keep: 7,
  hourUtc: 3,
};

describe('endpointProblem', () => {
  it('takes an https origin, with or without a trailing slash', () => {
    expect(endpointProblem('https://s3.us-east-1.amazonaws.com')).toBeNull();
    expect(endpointProblem('https://account.r2.cloudflarestorage.com/')).toBeNull();
  });

  it('refuses plain http, a private address, and anything after the host', () => {
    expect(endpointProblem(`${PLAIN_HTTP}//s3.example.com`)).toBe('Must start with https://');
    expect(endpointProblem('https://192.168.1.10')).toMatch(/private/u);
    expect(endpointProblem('https://s3.example.com/bucket')).toMatch(/nothing after the host/u);
    expect(endpointProblem('https://s3.example.com/?x=1')).toMatch(/nothing after the host/u);
    expect(endpointProblem('https://s3.example.com/#top')).toMatch(/nothing after the host/u);
    expect(endpointProblem('not a url')).toBe('Not a URL');
  });

  it('stores the origin alone', () => {
    expect(endpointOrigin('https://Account.R2.cloudflarestorage.com/')).toBe(
      'https://account.r2.cloudflarestorage.com',
    );
  });
});

describe('normalisedPrefix', () => {
  it('leaves a blank prefix blank and ends any other with one slash', () => {
    expect(normalisedPrefix('')).toBe('');
    expect(normalisedPrefix('  ')).toBe('');
    expect(normalisedPrefix(' nightly ')).toBe('nightly/');
    expect(normalisedPrefix('a/b/')).toBe('a/b/');
  });
});

describe('backupDestinationInputSchema', () => {
  it('takes a whole destination and turns it on by default', () => {
    expect(z.parse(backupDestinationInputSchema, VALID)).toMatchObject({ enabled: true });
  });

  it('refuses a bucket, region, prefix, passphrase, keep, or hour S3 or the app would not take', () => {
    for (const [field, value] of [
      ['bucket', 'Upper'],
      ['bucket', 'ab'],
      ['bucket', '-dash'],
      ['region', 'US East'],
      ['prefix', '/root'],
      ['prefix', 'a/../b'],
      ['prefix', 'semi;colon'],
      ['passphrase', 'short'],
      ['keep', 91],
      ['hourUtc', -1],
      ['provider', 'gcs'],
    ] as const) {
      const parsed = z.safeParse(backupDestinationInputSchema, { ...VALID, [field]: value });
      expect({ field, value, ok: parsed.success }).toEqual({ field, value, ok: false });
    }
  });

  it('takes a change of any one field, the secret and passphrase only when sent', () => {
    expect(z.parse(backupDestinationPatchSchema, { keep: 3 })).toEqual({ keep: 3 });
    expect(z.safeParse(backupDestinationPatchSchema, { secretAccessKey: '' }).success).toBe(false);
    expect(z.safeParse(backupDestinationPatchSchema, { unknown: 1 }).success).toBe(false);
  });
});
