// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  APPEARANCE_HREF,
  currentSection,
  isSettingsPath,
  SETTINGS_GROUPS,
  settingsGroupsFor,
} from './sections.ts';

describe('settings sections', () => {
  it('counts Settings and every section, and the pages beneath them, as Settings', () => {
    for (const path of [
      '/settings',
      APPEARANCE_HREF,
      '/profile',
      '/security',
      '/presets',
      '/presets/7f3a/layout',
      '/users',
      '/users/9c1d/exposure',
      '/recycle-bin',
    ]) {
      expect({ path, settings: isSettingsPath(path) }).toEqual({ path, settings: true });
    }
    // A view or a node page keeps the client tree, and a lookalike prefix is not a section.
    for (const path of ['/', '/racks', '/stock', '/resources/racks', '/usersx']) {
      expect({ path, settings: isSettingsPath(path) }).toEqual({ path, settings: false });
    }
  });

  it('marks the section a page belongs to, and none on the Settings page itself', () => {
    expect(currentSection('/presets/7f3a/layout')?.label).toBe('Presets');
    expect(currentSection(APPEARANCE_HREF)?.label).toBe('Appearance');
    expect(currentSection('/settings')).toBeNull();
  });

  it('leaves the workspace’s settings and the API out for a field seat', () => {
    const labels = settingsGroupsFor({ manages: false, fieldSeat: true }).flatMap((group) =>
      group.sections.map((section) => section.label),
    );
    for (const left of [
      'Naming scheme',
      'Presets',
      'Checklist templates',
      'API tokens',
      'API reference',
      'Recycle bin',
    ]) {
      expect(labels).not.toContain(left);
    }
    expect(labels).toEqual(expect.arrayContaining(['Security', 'Appearance', 'Offline']));
    // The same sections a staff account sees, without the flag.
    expect(
      settingsGroupsFor({ manages: false }).flatMap((group) =>
        group.sections.map((section) => section.label),
      ),
    ).toContain('Presets');
  });

  it('leaves the manager-only sections out for anyone else, and keeps every group that still has one', () => {
    const everything = settingsGroupsFor({
      manages: true,
      billing: true,
      platform: true,
    }).flatMap((group) => group.sections);
    expect(everything).toHaveLength(SETTINGS_GROUPS.flatMap((group) => group.sections).length);
    const tenantManager = settingsGroupsFor({ manages: true, billing: true }).flatMap((group) =>
      group.sections.map((section) => section.label),
    );
    expect(tenantManager).toContain('Accounts');
    expect(tenantManager).not.toContain('Platform');
    const theirs = settingsGroupsFor({ manages: false });
    const labels = theirs.flatMap((group) => group.sections.map((section) => section.label));
    expect(labels).not.toContain('Accounts');
    expect(labels).not.toContain('Webhooks');
    expect(labels).not.toContain('Report branding');
    expect(labels).toContain('API tokens');
    expect(theirs.map((group) => group.label)).toEqual([
      'Your account',
      'Workspace',
      'Developers',
      'Data',
    ]);
  });

  it('lists an admin limited to one client the Organization page, and no other manager’s section', () => {
    const [limited, user] = [true, false].map((limitedToOne) =>
      settingsGroupsFor({ manages: false, limited: limitedToOne }).flatMap((group) =>
        group.sections.map((section) => section.label),
      ),
    );
    expect(limited?.filter((label) => user?.includes(label) === false)).toEqual(['Organization']);
  });

  it('says nothing of plans or other organizations where there are none', () => {
    const labels = settingsGroupsFor({ manages: true }).flatMap((group) =>
      group.sections.map((section) => section.label),
    );
    expect(labels).toEqual(expect.arrayContaining(['Accounts', 'Organization', 'Audit log']));
    expect(labels).not.toContain('Billing');
    expect(labels).not.toContain('Platform');
  });

  it('gives every section its own address, the profile first among them', () => {
    const hrefs = SETTINGS_GROUPS.flatMap((group) => group.sections.map((section) => section.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs[0]).toBe('/profile');
  });
});
