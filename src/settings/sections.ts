// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { IconName } from '../components/Icon.tsx';

// Settings: one page whose sidebar lists every section. Each section has its
// own address, so a bookmark or a link in the guide lands on it. The profile is
// the first of them, and the avatar's menu is the short way to it.

/** One section of Settings: a page with its own address. */
export interface SettingsSection {
  readonly href: string;
  /** The section's name, the same words as its page's heading. */
  readonly label: string;
  /** What the section holds, in a line, for the Settings page. */
  readonly description: string;
  readonly icon: IconName;
  /** Listed only for the owner or an admin not limited to one client; the route itself refuses anyone else. */
  readonly managersOnly?: boolean;
  /** A manager-only section an admin limited to one client is listed too, for their client's part of it. */
  readonly limitedToo?: boolean;
  /** Listed only where the organization has a plan or could buy one: a self-hosted one has none. */
  readonly billingOnly?: boolean;
  /** Listed only for those who run an installation that other organizations share. */
  readonly platformOnly?: boolean;
  /**
   * Left out for a field seat, which configures nothing and holds no API token;
   * the Worker refuses its writes there anyway.
   */
  readonly staffOnly?: boolean;
}

export interface SettingsGroup {
  readonly label: string;
  readonly sections: readonly SettingsSection[];
}

export const SETTINGS_HREF = '/settings';
/** The signed-in person's own details; the avatar's menu links here too. */
export const PROFILE_HREF = '/profile';
export const APPEARANCE_HREF = '/settings/appearance';
/** The organization's plan and paying for it; Stripe brings the browser back beneath it. */
export const BILLING_HREF = '/billing';
/** What is the organization's own, rather than one account's. */
export const ORGANIZATION_HREF = '/organization';
export const AUDIT_LOG_HREF = '/audit-log';
/** The service's terms, agreed to for the organization: no section, only where the banner about them leads. */
export const TERMS_HREF = '/terms';

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  {
    label: 'Your account',
    sections: [
      {
        href: PROFILE_HREF,
        label: 'Profile',
        description: 'Your name, picture, language, password, and what is emailed to you.',
        icon: 'user',
      },
      {
        href: '/security',
        label: 'Security',
        description: 'Where you are signed in, and your second sign-in step.',
        icon: 'shield',
      },
      {
        href: APPEARANCE_HREF,
        label: 'Appearance',
        description: 'Light, dark, or whatever this device is set to.',
        icon: 'sun',
      },
    ],
  },
  {
    label: 'Workspace',
    sections: [
      {
        href: '/naming',
        label: 'Naming scheme',
        description: 'How short IDs and names are built for every client.',
        icon: 'pencil',
        staffOnly: true,
      },
      {
        href: '/presets',
        label: 'Presets',
        description: 'Device models saved once, with their faces, for every site.',
        icon: 'box',
        staffOnly: true,
      },
      {
        href: '/checklist-templates',
        label: 'Checklist templates',
        description: 'The procedures a checklist starts from.',
        icon: 'check',
        staffOnly: true,
      },
      {
        href: '/templates',
        label: 'Template gallery',
        description: 'Ready-made sites, device sets, checklists, and jobs to start from.',
        icon: 'layers',
      },
      {
        href: '/users',
        label: 'Accounts',
        description: 'Who can sign in, their roles, and which clients they see.',
        icon: 'user',
        managersOnly: true,
      },
      {
        href: ORGANIZATION_HREF,
        label: 'Organization',
        description: 'Language and currency, export, the encryption key, and share links.',
        icon: 'globe',
        managersOnly: true,
        limitedToo: true,
      },
      {
        href: AUDIT_LOG_HREF,
        label: 'Audit log',
        description: 'Sign-ins, revealed passwords, and changes to accounts and settings.',
        icon: 'activity',
        managersOnly: true,
      },
      {
        href: BILLING_HREF,
        label: 'Billing',
        description: 'The plan, its seats, and paying for it.',
        icon: 'card',
        managersOnly: true,
        billingOnly: true,
      },
      {
        href: '/report-settings',
        label: 'Report branding',
        description: 'The name, logo, and sections every report carries.',
        icon: 'printer',
        managersOnly: true,
      },
      {
        href: '/platform',
        label: 'Platform',
        description:
          'Every organization’s plan, usage, and support grants, and notices to them all.',
        icon: 'shield',
        managersOnly: true,
        platformOnly: true,
      },
    ],
  },
  {
    label: 'Developers',
    sections: [
      {
        href: '/api-tokens',
        label: 'API tokens',
        description: 'Personal tokens that let a script use the API as you.',
        icon: 'key',
        staffOnly: true,
      },
      {
        href: '/api-reference',
        label: 'API reference',
        description: 'Every route a token can call, and what it answers.',
        icon: 'terminal',
        staffOnly: true,
      },
      {
        href: '/webhooks',
        label: 'Webhooks',
        description: 'Tell another system when something changes.',
        icon: 'link',
        managersOnly: true,
      },
    ],
  },
  {
    label: 'Data',
    sections: [
      {
        href: '/offline',
        label: 'Offline',
        description:
          'What this device keeps for use without a signal, and what it has yet to send.',
        icon: 'cloud',
      },
      {
        href: '/imports',
        label: 'Imports',
        description:
          'Bring in passwords, or an export from IT Glue, Hudu, NetBox, Microsoft 365, Google Workspace, HaloPSA, or Syncro, and review what every import made.',
        icon: 'upload',
      },
      {
        href: '/recycle-bin',
        label: 'Recycle bin',
        description: 'What was deleted lately, ready to put back.',
        icon: 'trash',
        staffOnly: true,
      },
      {
        href: '/backups',
        label: 'Backups',
        description:
          'A nightly encrypted copy of the records, photos, and files in your own S3 or R2 bucket.',
        icon: 'drive',
        managersOnly: true,
      },
    ],
  },
];

/** Who is looking at Settings, for the sections they are shown. */
export interface SettingsViewer {
  /** The owner, or an admin not limited to one client. */
  readonly manages: boolean;
  /** An admin limited to one client. */
  readonly limited?: boolean;
  readonly fieldSeat?: boolean;
  /** The organization has a plan, or could buy one. */
  readonly billing?: boolean;
  /** They run an installation that other organizations share. */
  readonly platform?: boolean;
}

/**
 * The groups a person sees: manager-only sections left out for anyone else,
 * staff-only ones for a field seat, the paid service's where there is none,
 * and the groups left empty.
 */
export function settingsGroupsFor({
  manages,
  limited = false,
  fieldSeat = false,
  billing = false,
  platform = false,
}: SettingsViewer): SettingsGroup[] {
  return SETTINGS_GROUPS.map((group) => ({
    label: group.label,
    sections: group.sections.filter(
      (section) =>
        (manages || section.managersOnly !== true || (limited && section.limitedToo === true)) &&
        (billing || section.billingOnly !== true) &&
        (platform || section.platformOnly !== true) &&
        !(fieldSeat && section.staffOnly === true),
    ),
  })).filter((group) => group.sections.length > 0);
}

/** Whether `href` is `path` or a page beneath it (`/presets/7/layout` is under `/presets`). */
function within(path: string, href: string): boolean {
  return path === href || path.startsWith(`${href}/`);
}

/** Whether `path` is Settings or one of its sections, whose rail then lists the sections. */
export function isSettingsPath(path: string): boolean {
  return (
    within(path, SETTINGS_HREF) ||
    SETTINGS_GROUPS.some((group) => group.sections.some((section) => within(path, section.href)))
  );
}

/** The section `path` belongs to, for marking it current in the rail, or null. */
export function currentSection(path: string): SettingsSection | null {
  for (const group of SETTINGS_GROUPS) {
    for (const section of group.sections) {
      if (within(path, section.href)) {
        return section;
      }
    }
  }
  return null;
}
