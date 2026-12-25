// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { flattenDiagnosticMessageText, parseConfigFileTextToJson } from 'typescript';
import * as z from 'zod/mini';
import { planDocumentValues } from '../shared/plan-matrix.ts';
import {
  type PlanPolicy,
  planPolicySchema,
  type TierConfig,
  tierConfigSchema,
} from '../shared/schemas/organization.ts';
import { type TermsConfig, termsConfigSchema } from '../shared/schemas/terms.ts';
import { escapeHtml } from '../worker/report/escape.ts';
import { configPath, deployConfig, HOSTED_CONFIG } from './deploy-config.ts';
import type { PluginOption } from 'vite';

// The deployment's name: `vars.APP_NAME` in its Wrangler configuration
// (scripts/deploy-config.ts), the one place a deployment sets what it is
// called. The Worker reads it at run time as an ordinary var (c.env.APP_NAME). Everything
// made before the Worker runs takes it from here, at build:
//
//   - the SPA, as `import.meta.env.APP_NAME` (src/app-name.ts), so the
//     header, the sign-in card, every tab title, About, and the guide's frame
//     name the deployment with no request, before sign-in and offline alike;
//   - index.html's `<title>`, whose `{{APP_NAME}}` is filled here, escaped;
//   - the web app manifest (name and short_name), written by this plugin
//     rather than kept in public/, so no second file holds the name;
//   - the in-app documents' `{{APP_NAME}}` (scripts/vite-markdown.ts).
//
// The plan matrix and the published policies are read from the same file
// the same way (`vars.PLAN_TIERS`, `vars.PLAN_POLICY`), so the guide's plans
// and support page states what the Worker enforces and Billing shows
// (shared/plan-matrix.ts `planDocumentValues`). A self-hosted installation
// sets neither, and its guide leaves the plans out (scripts/plan-passages.ts).
//
// The Vite plugin names keep the `project-map:` prefix the repository used
// before the product was renamed (2026-11-13): build-log labels nobody sees
// in the app, renamed for nothing.

/** Where the browser asks for the manifest (index.html's `<link rel="manifest">`). */
const MANIFEST_PATH = '/manifest.webmanifest';
const MANIFEST_FILE = 'manifest.webmanifest';
const MANIFEST_CONTENT_TYPE = 'application/manifest+json';
/** What index.html carries where the name goes. */
const NAME_PLACEHOLDER = '{{APP_NAME}}';

/** A name with something in it besides spaces. */
const NOT_BLANK = /\S/u;

const configSchema = z.object({
  vars: z.object({ APP_NAME: z.string().check(z.regex(NOT_BLANK)) }),
});

const planConfigSchema = z.object({
  vars: z.object({ PLAN_TIERS: tierConfigSchema, PLAN_POLICY: planPolicySchema }),
});

const termsVarsSchema = z.object({ vars: z.object({ TERMS: termsConfigSchema }) });

const anyVarsSchema = z.object({ vars: z.record(z.string(), z.unknown()) });

/** A Wrangler JSONC file's contents; one that does not parse throws, naming the file. */
function wranglerConfig(text: string, fileName: string): unknown {
  // TypeScript's own reader of tsconfig.json, which is JSONC as wrangler.jsonc is.
  const result = parseConfigFileTextToJson(fileName, text);
  if (result.error !== undefined) {
    throw new Error(
      `${fileName} does not parse: ${flattenDiagnosticMessageText(result.error.messageText, '\n')}`,
    );
  }
  return result.config;
}

/** `vars.APP_NAME` from the text of a Wrangler JSONC file; a file that sets none throws. */
export function appNameFromConfig(text: string, fileName: string): string {
  const parsed = z.safeParse(configSchema, wranglerConfig(text, fileName));
  if (!parsed.success) {
    throw new Error(`${fileName} sets no vars.APP_NAME; every deployment names itself there`);
  }
  return parsed.data.vars.APP_NAME;
}

/** The name a configuration file gives its deployment; by default, the one this checkout is for. */
export function readAppName(file: string = deployConfig()): string {
  return appNameFromConfig(readFileSync(configPath(file), 'utf8'), file);
}

/** A deployment's plan matrix and published policies. */
export interface PlanConfig {
  readonly tiers: TierConfig;
  readonly policy: PlanPolicy;
}

/** `vars.PLAN_TIERS` and `vars.PLAN_POLICY` from the text of a Wrangler JSONC file; a file without both throws. */
export function planConfigFromConfig(text: string, fileName: string): PlanConfig {
  const parsed = z.safeParse(planConfigSchema, wranglerConfig(text, fileName));
  if (!parsed.success) {
    throw new Error(`${fileName} sets no valid vars.PLAN_TIERS and vars.PLAN_POLICY`);
  }
  return { tiers: parsed.data.vars.PLAN_TIERS, policy: parsed.data.vars.PLAN_POLICY };
}

/** The paid service's plan matrix and policies (wrangler.hosted.jsonc). */
export function readPlanConfig(): PlanConfig {
  return planConfigFromConfig(readFileSync(configPath(HOSTED_CONFIG), 'utf8'), HOSTED_CONFIG);
}

/**
 * The terms the paid service asks each organization to accept (`vars.TERMS` in
 * wrangler.hosted.jsonc). The website dates its terms by the same `version`, so
 * what is accepted and what is published cannot name two different days.
 */
export function readTermsConfig(): TermsConfig {
  const config = wranglerConfig(readFileSync(configPath(HOSTED_CONFIG), 'utf8'), HOSTED_CONFIG);
  return z.parse(termsVarsSchema, config).vars.TERMS;
}

/** What the documents say where they name a plan's figure or a policy. */
export type PlanValues = Readonly<Record<string, string | number>>;

/**
 * The documents' plan placeholders from a configuration file: each tier's
 * support target, storage, and caps, and each policy's figures and sentence.
 * Null for one that sets no plans, as a self-hosted installation's does not;
 * one that sets half of them, or a matrix that does not parse, throws.
 */
export function readPlanValues(appName: string, file: string = deployConfig()): PlanValues | null {
  const text = readFileSync(configPath(file), 'utf8');
  const { vars } = z.parse(anyVarsSchema, wranglerConfig(text, file));
  if (vars['PLAN_TIERS'] === undefined && vars['PLAN_POLICY'] === undefined) {
    return null;
  }
  const { tiers, policy } = planConfigFromConfig(text, file);
  return planDocumentValues(tiers, policy, appName);
}

/** The web app manifest under the deployment's name. */
export function webManifest(name: string): string {
  const manifest = {
    name,
    short_name: name,
    description: 'Private, phone-first map of client network installs.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f3f5f8',
    theme_color: '#2457d6',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** index.html with the deployment's name where it says `{{APP_NAME}}`. */
export function namedHtml(html: string, name: string): string {
  return html.replaceAll(NAME_PLACEHOLDER, escapeHtml(name));
}

/** The `define` that gives the SPA its name as `import.meta.env.APP_NAME`. */
export function appNameDefine(name: string): Record<string, string> {
  return { 'import.meta.env.APP_NAME': JSON.stringify(name) };
}

export function appName(name: string): PluginOption {
  return [
    {
      name: 'project-map:app-name',
      config: () => ({ define: appNameDefine(name) }),
      transformIndexHtml: (html) => namedHtml(html, name),
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const [pathname = ''] = (request.url ?? '').split('?', 1);
          if (pathname !== MANIFEST_PATH) {
            next();
            return;
          }
          response.setHeader('Content-Type', MANIFEST_CONTENT_TYPE);
          response.end(webManifest(name));
        });
      },
    },
    {
      name: 'project-map:app-name-manifest',
      apply: 'build',
      // Only the SPA's output gets the manifest; the Worker bundle must not.
      applyToEnvironment: (environment) => environment.name === 'client',
      writeBundle(options) {
        writeFileSync(path.join(options.dir ?? '', MANIFEST_FILE), webManifest(name));
      },
    },
  ];
}
