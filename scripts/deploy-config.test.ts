// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseConfigFileTextToJson } from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  COMMITTED_CONFIG,
  configPath,
  deployConfig,
  HOSTED_CONFIG,
  LOCAL_CONFIG,
} from './deploy-config.ts';

const configSchema = z.looseObject({
  vars: z.record(z.string(), z.unknown()),
  d1_databases: z.array(z.looseObject({ binding: z.string(), database_id: z.string() })),
  r2_buckets: z.array(z.looseObject({ binding: z.string() })),
});

function read(file: string) {
  return z.parse(
    configSchema,
    parseConfigFileTextToJson(file, readFileSync(configPath(file), 'utf8')).config,
  );
}

describe('deployConfig', () => {
  let root = '';
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'deploy-config-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true });
  });

  it('is the committed file until the checkout has a wrangler.local.jsonc', () => {
    expect(deployConfig('', root)).toBe(COMMITTED_CONFIG);
    writeFileSync(path.join(root, LOCAL_CONFIG), '{}');
    expect(deployConfig('', root)).toBe(LOCAL_CONFIG);
  });

  it('is the file CABLEFOLIO_CONFIG names, ahead of the local one', () => {
    writeFileSync(path.join(root, LOCAL_CONFIG), '{}');
    writeFileSync(path.join(root, HOSTED_CONFIG), '{}');
    expect(deployConfig(HOSTED_CONFIG, root)).toBe(HOSTED_CONFIG);
  });

  it('refuses a name with no file behind it, rather than deploying another', () => {
    writeFileSync(path.join(root, LOCAL_CONFIG), '{}');
    expect(() => deployConfig('wrangler.typo.jsonc', root)).toThrow(
      'CABLEFOLIO_CONFIG names wrangler.typo.jsonc',
    );
  });
});

describe('the committed configurations', () => {
  const selfHosted = read(COMMITTED_CONFIG);
  const hosted = read(HOSTED_CONFIG);

  it('give a self-hosted installation no plans, no prices, and no one else’s address', () => {
    expect(Object.keys(selfHosted.vars).toSorted()).toEqual(['APP_NAME', 'SELF_SIGNUP']);
    expect(selfHosted.vars['SELF_SIGNUP']).toBe('off');
    expect(selfHosted).not.toHaveProperty('routes');
    expect(selfHosted['workers_dev']).toBe(true);
  });

  it('offer the hosted service under dated terms, and a self-hosted installation under none', () => {
    expect(hosted.vars['TERMS']).toEqual({
      version: '2026-12-25',
      termsUrl: 'https://cablefolio.com/terms/',
      dpaUrl: 'https://cablefolio.com/dpa/',
      privacyUrl: 'https://cablefolio.com/privacy/',
    });
    expect(selfHosted.vars).not.toHaveProperty('TERMS');
  });

  it('carry no real database id, which belongs in wrangler.local.jsonc', () => {
    const ids = [selfHosted, hosted].flatMap((config) =>
      config.d1_databases.map((database) => database.database_id),
    );
    expect(ids).toEqual(ids.map(() => '00000000-0000-0000-0000-000000000000'));
  });

  it('run the same Worker: they differ only in name, address, resources, and vars', () => {
    const shared = (config: typeof selfHosted) => ({
      ...config,
      name: '',
      routes: '',
      workers_dev: '',
      vars: '',
      d1_databases: config.d1_databases.map(({ binding, ...database }) => ({
        binding,
        migrations: database['migrations_dir'],
      })),
      r2_buckets: config.r2_buckets.map(({ binding }) => binding),
    });
    expect(shared(hosted)).toEqual(shared(selfHosted));
  });
});
