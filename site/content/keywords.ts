// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The search terms the site is written for, clustered, each cluster mapped
// to the pages that answer it.
// site/scripts/check.ts holds every target page to its cluster: the page
// must exist and its title, description, or h1 must carry one of the
// cluster's terms. Search volumes were not measured; check each cluster in
// Search Console once the site has impressions.
//
// Monitoring and discovery terms are deliberately not targeted: Cablefolio
// is documentation, not monitoring, and no title or description may carry
// one of EXCLUDED_TERMS. The templates-and-free-tools cluster (a rack
// elevation template, a cable label template) has no page yet; it needs
// tools the site does not have.

export interface KeywordCluster {
  readonly name: string;
  /** Terms a target page's title, description, or h1 carries (any one, case-insensitive). */
  readonly terms: readonly string[];
  readonly pages: readonly string[];
}

export const KEYWORD_CLUSTERS: readonly KeywordCluster[] = [
  {
    name: 'Competitor alternatives and migration',
    terms: ['alternative', 'switching', 'switch from', 'vs '],
    pages: [
      '/compare/it-glue/',
      '/compare/hudu/',
      '/compare/netbox/',
      '/compare/spreadsheets-and-visio/',
      '/help/switching/',
    ],
  },
  {
    name: 'Network documentation (the category)',
    terms: [
      'network documentation',
      'network and low-voltage documentation',
      'document a client network',
      'msp documentation',
    ],
    pages: ['/', '/features/', '/help/how-to-document-a-network/', '/solutions/msps/'],
  },
  {
    name: 'Racks and patch panels',
    terms: ['rack elevation', 'rack diagram', 'patch panel', 'switch port mapping'],
    pages: ['/features/racks-and-elevations/', '/features/ports-and-cable-runs/'],
  },
  {
    name: 'Structured cabling and low voltage',
    terms: [
      'low-voltage documentation',
      'structured cabling',
      'cable labeling',
      'test results',
      'cable run',
    ],
    pages: [
      '/solutions/cabling-contractors/',
      '/features/labels-qr-and-nfc/',
      '/features/ports-and-cable-runs/',
    ],
  },
  {
    name: 'Handover and the client portal',
    terms: ['handover', 'as-built', 'customer sign-off', 'client portal'],
    pages: [
      '/features/reports/',
      '/features/client-portal-and-sharing/',
      '/solutions/av-integrators/',
    ],
  },
  {
    name: 'Field, mobile, and offline',
    terms: ['offline', 'nfc', 'qr label', 'mobile'],
    pages: ['/features/offline-field-app/', '/features/labels-qr-and-nfc/'],
  },
  {
    name: 'Floor plans and sites',
    terms: ['floor plan', 'drop map', 'site survey'],
    pages: ['/features/floor-plans-and-topology/'],
  },
  {
    name: 'Credentials and knowledge',
    terms: ['credential vault', 'password', 'access codes', 'alarm codes'],
    pages: ['/features/security/', '/solutions/residential-low-voltage/'],
  },
  {
    name: 'Internal IT',
    terms: ['server room', 'wiring closet', 'internal it', 'multi-site'],
    pages: ['/solutions/internal-it/'],
  },
  {
    name: 'Keeping documentation true',
    terms: ['audit', 'last verified', 'review dates'],
    pages: ['/features/audit-walks-and-verification/'],
  },
];

/** Terms no page title or description may carry: Cablefolio is documentation, not monitoring. */
export const EXCLUDED_TERMS: readonly string[] = [
  'network monitoring',
  'auto-discovery',
  'autodiscovery',
  'rmm software',
  'snmp',
];
