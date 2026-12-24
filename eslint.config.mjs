// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Strict flat ESLint config for Cablefolio.
//
// COMPATIBILITY (verified against npm 2026-09-02):
//   - typescript-eslint 8.69 peers typescript ">=4.8.4 <6.1.0" → TypeScript 6.0.3.
//   - eslint-plugin-jsx-a11y 6.10 and eslint-plugin-react 7.37 peer ESLint ≤9,
//     so ESLint is pinned to 9.39.5 (not 10) to keep accessibility lint alive.
//   - eslint-plugin-unicorn 66+ needs ESLint ≥10.4 → unicorn pinned at 65.0.1.
//
// Uses the *TypeChecked* presets, which need a real tsconfig (projectService)
// and catch floating promises, unsafe `any` flow, and bad awaits.
//
// Cycle detection is NOT done here: `import-x/no-cycle` has been observed to
// load cleanly and report nothing against a real cycle. `dpdm` (see the
// `deadcode` script) is the verified cycle gate.

import js from '@eslint/js';
import vitest from '@vitest/eslint-plugin';
import prettier from 'eslint-config-prettier';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import unicorn from 'eslint-plugin-unicorn';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const TS_FILES = ['**/*.ts', '**/*.tsx', '**/*.mts'];
// The public website's pages are React too (rendered at build time), and its
// client script runs in the browser: both get the React and accessibility
// rules and the browser globals.
const CLIENT_FILES = ['src/**/*.ts', 'src/**/*.tsx', 'site/src/**/*.tsx', 'site/client/**/*.ts'];
const NODE_FILES = [
  'scripts/**/*.ts',
  'e2e/**/*.ts',
  'site/scripts/**/*.ts',
  'site/e2e/**/*.ts',
  'site/playwright.config.ts',
  'vite.config.ts',
  'vitest.config.ts',
  'vitest.workerd.config.ts',
  'playwright.config.ts',
  'knip.config.ts',
];
const VITEST_FILES = [
  '**/*.test.ts',
  '**/*.test.tsx',
  'test/**/*.ts',
  'site/test/**/*.ts',
  'src/test-setup.ts',
];
const E2E_FILES = ['e2e/**/*.ts', 'site/e2e/**/*.ts'];
// The constants modules are the one place literals belong; the magic-number
// rule would be unsatisfiable there.
const CONSTANTS_FILES = ['**/constants.ts'];

export default tseslint.config(
  js.configs.recommended,

  // strictTypeChecked > strict > recommended. Includes the no-unsafe-* rules
  // that stop `any` from silently propagating through the codebase.
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  importX.flatConfigs.recommended,
  importX.flatConfigs.typescript,

  {
    files: TS_FILES,
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    settings: {
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          project: [
            'tsconfig.app.json',
            'tsconfig.worker.json',
            'tsconfig.node.json',
            'tsconfig.e2e.json',
            'tsconfig.site.json',
            'tsconfig.site-worker.json',
          ],
        }),
      ],
    },
    plugins: { unicorn },
    rules: {
      ...unicorn.configs.recommended.rules,

      // --- import graph: a resolver that cannot resolve reports success on
      // everything, so no-unresolved is what proves the resolver works. The
      // `cloudflare:` scheme is provided by workerd/vitest, not node_modules.
      'import-x/no-unresolved': ['error', { ignore: ['^cloudflare:'] }],
      'import-x/no-self-import': 'error',
      'import-x/no-extraneous-dependencies': [
        'error',
        {
          devDependencies: [
            '**/*.test.{ts,tsx}',
            'test/**',
            'e2e/**',
            'scripts/**',
            'site/scripts/**',
            'site/e2e/**',
            'site/test/**',
            'site/playwright.config.ts',
            'src/test-setup.ts',
            'src/test-utils/**',
            '*.config.ts',
            'knip.config.ts',
          ],
        },
      ],
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index', 'type'],
          'newlines-between': 'never',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],
      'import-x/no-default-export': 'error',

      // --- dead code ---
      'no-unused-private-class-members': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        // Underscore prefix is the documented opt-out, e.g. (_req, res).
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'all' },
      ],

      // --- async correctness: the most common real bug class in TS ---
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/require-await': 'error',
      '@typescript-eslint/return-await': ['error', 'always'],

      // --- escape hatches must be justified in writing ---
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-expect-error': 'allow-with-description', 'ts-ignore': true },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' },
      ],

      // --- consistency ---
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      // The Worker logger is the only console user; it uses warn/error/info.
      'no-console': ['error', { allow: ['warn', 'error', 'info'] }],

      // --- magic numbers ---
      // Every tunable is a named constant. The ignore list is the set of
      // literals whose meaning is not improved by naming: identity and zero
      // elements, -1 for "not found", 2 for a midpoint or halving, 100 for
      // percentage conversion. Object property values are exempt
      // (detectObjects: false) because config objects are self-describing.
      '@typescript-eslint/no-magic-numbers': [
        'error',
        {
          ignore: [-1, 0, 1, 2, 100],
          ignoreArrayIndexes: true,
          ignoreEnums: true,
          ignoreReadonlyClassProperties: true,
          ignoreTypeIndexes: true,
          enforceConst: true,
          detectObjects: false,
        },
      ],

      // unicorn defaults that fight normal code more than they help
      'unicorn/prevent-abbreviations': 'off',
      'unicorn/no-null': 'off',
      // Filenames: kebab-case for modules, PascalCase for React components.
      'unicorn/filename-case': ['error', { cases: { kebabCase: true, pascalCase: true } }],
      // Prettier owns formatting: unicorn wants uppercase hex digits and
      // Prettier rewrites them to lowercase, so both cannot pass together.
      'unicorn/number-literal-case': 'off',
      // prefer-global-this produces a hard type error in browser code because
      // TypeScript types `window` as `Window & typeof globalThis` while bare
      // `globalThis` lacks the Window members.
      'unicorn/prefer-global-this': 'off',
    },
  },

  // --- React client -------------------------------------------------------
  {
    files: CLIENT_FILES,
    extends: [
      react.configs.flat.recommended,
      react.configs.flat['jsx-runtime'],
      reactHooks.configs.flat.recommended,
      jsxA11y.flatConfigs.strict,
    ],
    languageOptions: {
      globals: { ...globals.browser },
    },
    settings: {
      react: { version: 'detect' },
    },
    rules: {
      // TypeScript types props; PropTypes would duplicate them.
      'react/prop-types': 'off',
      'react/jsx-no-useless-fragment': 'error',
      'react/self-closing-comp': 'error',
      'react/no-array-index-key': 'error',
      'react/jsx-no-leaked-render': 'error',
    },
  },

  // --- i18n guardrail --------------------------------------------------------
  // Every JSX text literal with words across the SPA must come from the
  // message catalog (shared/i18n/locales/en/app.ts, and first-load.ts for what
  // loads before the sign-in). Punctuation/separators remain allowed inline.
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/**/*.test.tsx', 'src/test-utils/**'],
    rules: {
      'react/jsx-no-literals': [
        'error',
        {
          noStrings: false,
          ignoreProps: true,
          noAttributeStrings: false,
          allowedStrings: [
            ' ',
            '·',
            '—',
            '–',
            ':',
            '/',
            '(',
            ')',
            '.',
            ',',
            ';',
            '!',
            '?',
            '×',
            '+',
            '−',
            '-',
            '%',
            '→',
            '←',
            '↑',
            '↓',
            '›',
            '‹',
            '…',
            '#',
            '|',
            '•',
            '“',
            '”',
            '"',
            "'",
            '‘',
            '’',
            '°',
            '[',
            ']',
            '&',
            '=',
            '~',
            '±',
            '©',
            '0',
            '1',
            '2',
            '3',
            '4',
            '5',
            '6',
            '7',
            '8',
            '9',
            '10',
            '100%',
            '://',
            ').',
            '):',
            '”.',
            '” —',
            ', ',
            ': ',
            ' / ',
            ' · ',
            ' — ',
            ' → ',
            ' × ',
            ' − ',
            ' + ',
            ' - ',
          ],
        },
      ],
    },
  },

  // --- Node tooling, scripts, e2e ----------------------------------------
  {
    files: NODE_FILES,
    languageOptions: {
      globals: { ...globals.node },
    },
  },

  // --- Vitest files -------------------------------------------------------
  {
    files: VITEST_FILES,
    extends: [vitest.configs.recommended],
    rules: {
      // Assertions and non-null access are idiomatic in tests, and the
      // expected values in an assertion *are* the meaning — naming them would
      // move the assertion into a constant and make the test a tautology.
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-magic-numbers': 'off',
      'vitest/expect-expect': 'error',
      'vitest/no-disabled-tests': 'error',
      'vitest/no-focused-tests': 'error',
    },
  },

  // --- Playwright files ---------------------------------------------------
  {
    files: E2E_FILES,
    rules: {
      '@typescript-eslint/no-magic-numbers': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },

  {
    files: CONSTANTS_FILES,
    rules: { '@typescript-eslint/no-magic-numbers': 'off' },
  },

  // Config files (and Playwright's globalSetup module) export a default
  // because their loaders require it.
  {
    files: [
      'vite.config.ts',
      'vitest.config.ts',
      'vitest.workerd.config.ts',
      'playwright.config.ts',
      'eslint.config.mjs',
      'e2e/global-setup.ts',
      'site/playwright.config.ts',
    ],
    rules: { 'import-x/no-default-export': 'off' },
  },

  {
    // This file is .mjs and so is not in the TypeScript program, which makes
    // the type-aware rules fail with "was not found by the project service".
    files: ['**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    rules: {
      '@typescript-eslint/no-magic-numbers': 'off',
      // ESLint plugins are published as a default-exported object whose
      // members (`configs`, `flatConfigs`) are the documented access path;
      // the "named export also exists" heuristic is noise here.
      'import-x/no-named-as-default': 'off',
      'import-x/no-named-as-default-member': 'off',
    },
  },

  // Must be last: turns off every rule that would fight Prettier.
  prettier,

  {
    ignores: [
      '.claude/**',
      'dist/**',
      'coverage/**',
      'node_modules/**',
      '**/.wrangler/**',
      'playwright-report/**',
      'test-results/**',
      '.lighthouseci/**',
      // Scratch space git and prettier already ignore: drill evidence, screenshots, probes.
      'temp/**',
      '**/worker-configuration.d.ts',
      // The public website's build output (npm run site:build).
      'site/dist/**',
    ],
  },
);
