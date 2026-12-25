// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

// Which Wrangler configuration a command works on. A checkout holds up to
// three:
//
//   wrangler.jsonc         committed: what a self-hosted installation starts
//                          from, and what the tests and CI run on;
//   wrangler.local.jsonc   ignored by git: one deployment's own database id,
//                          domain, and name (docs/self-hosting.md);
//   wrangler.hosted.jsonc  committed: the paid service, with its plans.
//
// The build, the migrations, and the secrets all ask here, so they cannot
// disagree about which deployment they are for.

const ROOT = path.join(import.meta.dirname, '..');

export const COMMITTED_CONFIG = 'wrangler.jsonc';
export const HOSTED_CONFIG = 'wrangler.hosted.jsonc';
export const LOCAL_CONFIG = 'wrangler.local.jsonc';
/** Names a configuration file outright, ahead of wrangler.local.jsonc. */
export const CONFIG_VARIABLE = 'CABLEFOLIO_CONFIG';

/**
 * The configuration file to use, relative to `root`: the one
 * CABLEFOLIO_CONFIG names, else wrangler.local.jsonc where there is one, else
 * the committed file. A name with no file behind it throws, since falling
 * back would deploy something other than what was asked for.
 */
export function deployConfig(
  named: string | undefined = process.env[CONFIG_VARIABLE],
  root: string = ROOT,
): string {
  if (named !== undefined && named !== '') {
    if (!existsSync(path.join(root, named))) {
      throw new Error(`${CONFIG_VARIABLE} names ${named}, and there is no such file`);
    }
    return named;
  }
  return existsSync(path.join(root, LOCAL_CONFIG)) ? LOCAL_CONFIG : COMMITTED_CONFIG;
}

/** A configuration file's absolute path. */
export function configPath(file: string): string {
  return path.join(ROOT, file);
}

const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

function wranglerArguments(args: readonly string[]): string[] {
  return [WRANGLER, ...args, '--config', configPath(deployConfig())];
}

/**
 * Runs Wrangler on this checkout's deployment and answers its exit code. Node
 * runs it itself, not a shell, so an argument such as "text/plain;
 * charset=utf-8" reaches it whole on every platform.
 */
export function runWrangler(args: readonly string[]): number {
  const result = spawnSync(process.execPath, wranglerArguments(args), { stdio: 'inherit' });
  return result.status ?? 1;
}

/**
 * The same without waiting for it, so several can run at once: its exit code,
 * with what it said only when it failed.
 */
export async function startWrangler(args: readonly string[]): Promise<number> {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, wranglerArguments(args), {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const said: Buffer[] = [];
    child.stdout.on('data', (part: Buffer) => said.push(part));
    child.stderr.on('data', (part: Buffer) => said.push(part));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        process.stderr.write(Buffer.concat(said));
      }
      resolve(code ?? 1);
    });
  });
}
