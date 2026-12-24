// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  competitorOfColumns,
  competitorOfRef,
  competitorOfSource,
  foldHeader,
} from './import-origin.ts';
import { PASSWORD_SOURCES } from './schemas/import-batch.ts';

// Where an import came from, read from what it carries: the columns of an IT
// Glue, Hudu, or Passportal export, whatever importer read the file, and the
// refs those importers write; and the password managers every plan imports,
// which name no product.

describe('foldHeader', () => {
  it('lower-cases, splits camelCase, and folds punctuation to single spaces', () => {
    expect(foldHeader('IP Address')).toBe('ip address');
    expect(foldHeader('ipAddress')).toBe('ip address');
    expect(foldHeader('mac_address')).toBe('mac address');
    expect(foldHeader('  Serial-Number ')).toBe('serial number');
    expect(foldHeader('firmwareVersion')).toBe('firmware version');
    expect(foldHeader('')).toBe('');
  });
});

describe('competitorOfColumns', () => {
  it('knows an IT Glue configurations export in either spelling, and its passwords export', () => {
    expect(
      competitorOfColumns(['Name', 'Configuration Type', 'Organization', 'Primary IP', 'Serial']),
    ).toBe('itglue');
    expect(
      competitorOfColumns(['name', 'configuration-type-name', 'organization-name', 'primary-ip']),
    ).toBe('itglue');
    expect(
      competitorOfColumns(['name', 'username', 'password', 'resource_type', 'resource_id']),
    ).toBe('itglue');
  });

  it('knows a Hudu assets export and its passwords export', () => {
    expect(
      competitorOfColumns([
        'Name',
        'Primary Serial',
        'Primary MAC',
        'Asset Layout',
        'Company Name',
      ]),
    ).toBe('hudu');
    expect(competitorOfColumns(['name', 'password', 'passwordable_type', 'passwordable_id'])).toBe(
      'hudu',
    );
  });

  it('knows a Passportal credential export by its own id column', () => {
    expect(
      competitorOfColumns(['Passportal ID', 'Client Name', 'Credential', 'Username', 'Password']),
    ).toBe('passportal');
    // A password manager's own export, or a spreadsheet of logins, is not Passportal's.
    expect(competitorOfColumns(['name', 'url', 'username', 'password', 'otpauth'])).toBeNull();
    expect(competitorOfColumns(['Credential', 'Username', 'Password'])).toBeNull();
  });

  it('names no product for a spreadsheet or a network tool, even one sharing a column or two', () => {
    expect(competitorOfColumns(['Name', 'IP Address', 'MAC Address', 'Serial Number'])).toBeNull();
    // Fing's own columns, and an organization column on its own, are not IT
    // Glue's.
    expect(competitorOfColumns(['Name', 'IP', 'MAC', 'Vendor', 'Organization'])).toBeNull();
    // One half of a mark is not the mark.
    expect(competitorOfColumns(['Name', 'Configuration Type'])).toBeNull();
    expect(competitorOfColumns(['Name', 'Primary Serial'])).toBeNull();
    expect(competitorOfColumns(['resource_type'])).toBeNull();
    expect(competitorOfColumns([])).toBeNull();
  });
});

describe('competitorOfRef and competitorOfSource', () => {
  it('reads the product a ref names, and nothing from any other ref', () => {
    expect(competitorOfRef('itglue:configuration:512')).toBe('itglue');
    expect(competitorOfRef('hudu:asset:9')).toBe('hudu');
    expect(competitorOfRef('client:acme')).toBeNull();
    expect(competitorOfRef('')).toBeNull();
    expect(competitorOfRef('itgluey:1')).toBeNull();
  });

  it('reads the product an importer reads, for device imports and migrations alike', () => {
    expect(competitorOfSource('itglue')).toBe('itglue');
    expect(competitorOfSource('itglue-export')).toBe('itglue');
    expect(competitorOfSource('itglue-passwords')).toBe('itglue');
    expect(competitorOfSource('hudu')).toBe('hudu');
    expect(competitorOfSource('hudu-passwords')).toBe('hudu');
    expect(competitorOfSource('generic')).toBeNull();
    expect(competitorOfSource('passportal-csv')).toBe('passportal');
    expect(competitorOfSource('passportal')).toBe('passportal');
  });

  it('names no product for a password manager or a spreadsheet, which every plan imports', () => {
    const everyPlan = [
      '1password-1pux',
      '1password-csv',
      'bitwarden-json',
      'bitwarden-csv',
      'keeper-json',
      'keeper-csv',
      'lastpass-csv',
      'generic-passwords',
    ];
    expect(everyPlan.map((source) => competitorOfSource(source))).toEqual(
      everyPlan.map(() => null),
    );
    // Every other password importer is a documentation product's, so a new one is placed on purpose.
    expect(PASSWORD_SOURCES.filter((source) => !everyPlan.includes(source))).toEqual([
      'passportal-csv',
      'itglue-passwords',
      'hudu-passwords',
    ]);
  });
});
