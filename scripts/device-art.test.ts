// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The rack's photoreal chassis art: RackElevation's CSS names each picture by
// URL, and a URL with no file behind it draws nothing at all, with no error
// anywhere. This holds the CSS and `public/device-art/` to each other: every
// picture the rack asks for exists, and every picture shipped is drawn by some
// type. Made by `scripts/device-art/crop.py` and `normalize.py` (the growth-run
// playbook's `rack-art` flow).

const ROOT = path.resolve(import.meta.dirname, '..');
const ART_DIR = path.join(ROOT, 'public', 'device-art');
const RACK_CSS = path.join(ROOT, 'src', 'components', 'RackElevation.module.css');
// `<type>-<N>u.webp`: one picture per height the kit is racked at.
const ART_URL = /url\('\/device-art\/(?<file>[a-z_]+-\d+u\.webp)'\)/gu;

function namedInCss(): Set<string> {
  const css = readFileSync(RACK_CSS, 'utf8');
  return new Set([...css.matchAll(ART_URL)].map((match) => match.groups?.['file'] ?? ''));
}

describe('rack device art', () => {
  it('has a file for every picture the rack CSS draws', () => {
    const shipped = new Set(readdirSync(ART_DIR));
    const missing = [...namedInCss()].filter((file) => !shipped.has(file));
    expect(missing).toEqual([]);
  });

  it('draws every picture it ships', () => {
    const named = namedInCss();
    const unused = readdirSync(ART_DIR).filter((file) => !named.has(file));
    expect(unused).toEqual([]);
  });
});
