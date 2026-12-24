// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The runbook templates a new article can start from: a starting title and a
// Markdown body with the headings and prompts a technician fills in. They are
// plain constants (no build step, no dependency) shared by the editor's
// template picker and by the tests that assert each one is offered.

export interface ArticleTemplate {
  /** Stored on the article as its `template`, so a report can say what it began as. */
  readonly key: string;
  /** What the picker calls it. */
  readonly label: string;
  readonly title: string;
  readonly body: string;
}

export const ARTICLE_TEMPLATES: readonly ArticleTemplate[] = [
  {
    key: 'site_summary',
    label: 'Site summary',
    title: 'Site summary',
    body: `# Site summary

**What this site is:**

## Internet and WAN
- ISP and account:
- Circuit / speed:
- Static addresses:

## Core equipment
- Gateway / firewall:
- Core switch:
- Wi-Fi:

## Key people
- On-site contact:
- Escalation:

## Notes
`,
  },
  {
    key: 'reboot_order',
    label: 'Reboot order',
    title: 'Reboot order',
    body: `# Reboot order

Power the equipment back on in this order, waiting for each to settle before
the next.

1. Modem / ONT — wait for a steady online light
2. Firewall / gateway — wait for WAN to come up
3. Core switch
4. Access switches and PoE injectors
5. Access points
6. Servers and NAS
7. Everything else

## Notes
-
`,
  },
  {
    key: 'isp_outage',
    label: 'ISP outage steps',
    title: 'ISP outage steps',
    body: `# ISP outage steps

## Confirm the outage
- Is the modem / ONT showing an online light?
- Is the outage on one circuit or all of them?

## First checks
1. Reboot the modem / ONT (see the reboot order).
2. Check the gateway's WAN status page.
3. Try the ISP's status page or app.

## If it is the ISP
- Provider:
- Account number:
- Support line:
- Ticket / reference:

## Notes
`,
  },
];

/** The template with this key, or null for the blank one and any unknown key. */
export function articleTemplate(key: string): ArticleTemplate | null {
  return ARTICLE_TEMPLATES.find((template) => template.key === key) ?? null;
}
