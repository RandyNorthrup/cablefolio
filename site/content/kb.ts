// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The help center's shape: its articles' sources and its categories.
//
// Articles come from two folders and nowhere else:
//   docs/guide/*.md          the in-app user guide, the same files the app
//                            bundles (src/docs/guide.ts); the site never keeps
//                            a copy of their text
//   site/content/help/*.md   help-only articles the app does not carry:
//                            getting started, how to document a network,
//                            the FAQ, troubleshooting, switching from
//                            another tool, and how offline sync works
// Both are read by site/src/documents.ts. An article's address is its file
// name without the number (`03-ports-and-links.md` → /help/ports-and-links/),
// the same address the in-app guide uses, so the guide's own cross-links
// work on the site as written. site/scripts/check.ts fails the build if a
// file is in no category, a category names a missing article, or an article
// has no file.

export const GUIDE_DIR = 'docs/guide';
export const HELP_DIR = 'site/content/help';

export interface KbCategory {
  /** The category's segment under /help/topics/. */
  readonly slug: string;
  readonly name: string;
  /** One sentence: what the category's articles cover. */
  readonly description: string;
  /** Article slugs, in reading order. */
  readonly articles: readonly string[];
}

export const KB_CATEGORIES: readonly KbCategory[] = [
  {
    slug: 'getting-started',
    name: 'Getting started',
    description:
      'Set up your account, try the sample client and the templates, document a first site, and find your way around Cablefolio.',
    articles: [
      'getting-started',
      'templates-and-the-sample-client',
      'how-to-document-a-network',
      'getting-around',
      'search-and-shortcuts',
    ],
  },
  {
    slug: 'documenting-sites',
    name: 'Documenting sites',
    description:
      'Clients, properties, rooms, racks, devices, ports, cable runs, floor plans, topology, photos, and notes.',
    articles: [
      'places-and-devices',
      'ports-and-links',
      'cable-runs-and-testing',
      'floor-plans',
      'topology',
      'photos-files-and-notes',
    ],
  },
  {
    slug: 'field-work',
    name: 'Field work',
    description: 'Labels and scanning, checklists and work orders, and working with no signal.',
    articles: ['labels-and-qr-codes', 'checklists-and-work-orders', 'offline', 'offline-sync'],
  },
  {
    slug: 'sharing-and-clients',
    name: 'Reports, sharing, and clients',
    description: 'Reports and downloads, share links, and the client portal.',
    articles: ['reports-and-sharing', 'client-portal'],
  },
  {
    slug: 'accounts-and-data',
    name: 'Accounts, security, and data',
    description:
      'Accounts and roles, second factors, API tokens, plans and support, importing and exporting data, backups to your own storage, the expiry digest, and switching from another tool.',
    articles: [
      'accounts-and-security',
      'plans-and-support',
      'importing',
      'backups-and-the-expiry-digest',
      'switching',
    ],
  },
  {
    slug: 'questions-and-troubleshooting',
    name: 'Questions and troubleshooting',
    description: 'Answers to common questions, and what to do when something does not work.',
    articles: ['faq', 'troubleshooting'],
  },
];
