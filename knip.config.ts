// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { KnipConfig } from 'knip';

// Dead-code gate. Knip reasons across the whole project graph and finds
// three things ESLint and tsc structurally cannot:
//   1. unused FILES        - modules nothing imports (including .css)
//   2. unused EXPORTS      - exported symbols nobody consumes
//   3. unused DEPENDENCIES - packages in package.json nothing requires
//
// Run as a gate:  knip --treat-config-hints-as-errors
//
// NOT `knip --strict`: in knip 6 that flag implies production mode, which only
// analyzes entry/project patterns suffixed with `!`. With this config it
// analyzed nothing and exited 0 against a planted unused file (verified
// 2026-09-02). Plain mode reports unused files, exports, types, dependencies,
// devDependencies, unlisted and unresolved imports, duplicates, and binaries,
// and the rules below make every one of them an error.
//
// `cycles` is deliberately absent: knip 6 has the rule but it has been
// observed silent against a real circular pair. `dpdm` (see the `deadcode`
// script) is the verified cycle gate.
//
// Entry points for the Worker, the SPA, Vitest, Playwright, and the CI
// workflow are discovered by knip's wrangler/vite/vitest/playwright/github
// plugins; listing them here again is reported as a redundant pattern.

const CSS_IMPORT = /@import\s+['"](?<specifier>[^'"]+)['"]/gu;

const config: KnipConfig = {
  // The public website (site/) has three entries knip's
  // plugins cannot see: its build and check scripts, the page module the build
  // loads through Vite by path (site/src/site.tsx), and the client script it
  // bundles (site/client/main.ts). Its Worker is site/wrangler.jsonc's main.
  entry: ['scripts/**/*.ts', 'site/scripts/*.ts', 'site/src/site.tsx', 'site/client/main.ts'],

  project: [
    'src/**/*.{ts,tsx,css}',
    'worker/**/*.ts',
    'shared/**/*.ts',
    'test/**/*.ts',
    'e2e/**/*.ts',
    'scripts/**/*.ts',
    'site/**/*.{ts,tsx}',
    '!site/dist/**',
    '!site/.wrangler/**',
  ],

  // The site's Playwright suite has its own config beside the app's.
  playwright: { config: ['playwright.config.ts', 'site/playwright.config.ts'] },

  // Stylesheets are project files so an orphaned .css module is reported. The
  // compiler only has to surface what a stylesheet imports.
  compilers: {
    css: (text: string) =>
      [...text.matchAll(CSS_IMPORT)]
        .map((match) => match.groups?.['specifier'])
        .filter((specifier): specifier is string => specifier !== undefined)
        .map((specifier) => `import '${specifier}';`)
        .join('\n'),
  },

  // Binaries invoked from package.json scripts that are not npm packages:
  // gitleaks is a system install, semgrep runs from CI's Python environment.
  ignoreBinaries: ['gitleaks', 'semgrep'],

  ignoreExportsUsedInFile: true,

  // error = fails the run; warn = reported only.
  rules: {
    files: 'error',
    dependencies: 'error',
    devDependencies: 'error',
    unlisted: 'error',
    unresolved: 'error',
    exports: 'error',
    types: 'error',
    duplicates: 'error',
    binaries: 'error',
    enumMembers: 'error',
  },
};

// eslint-disable-next-line import-x/no-default-export -- knip loads its config from the default export
export default config;
