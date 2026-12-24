// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { emailDomain, isCommonEmailDomain, isDisposableEmailDomain } from './disposable-domains.ts';

describe('disposable-domains', () => {
  it('extracts normalized email domains and strips trailing dots', () => {
    expect(emailDomain('  Alice@Example.COM. ')).toBe('example.com');
    expect(emailDomain('sub.domain.org')).toBe('sub.domain.org');
    expect(emailDomain('')).toBe('');
  });

  it('flags known disposable mailbox domains and their subdomains regardless of case', () => {
    expect(isDisposableEmailDomain('user@mailinator.com')).toBe(true);
    expect(isDisposableEmailDomain('USER@TEMP-MAIL.ORG')).toBe(true);
    expect(isDisposableEmailDomain('alias@inbox.sub.yopmail.com')).toBe(true);
    expect(isDisposableEmailDomain('guerrillamail.com.')).toBe(true);
  });

  it('allows normal business and personal mail domains', () => {
    expect(isDisposableEmailDomain('owner@harborit.example')).toBe(false);
    expect(isDisposableEmailDomain('owner@gmail.com')).toBe(false);
    expect(isDisposableEmailDomain('owner@notmailinator.com')).toBe(false);
    expect(isDisposableEmailDomain('')).toBe(false);
  });

  it('distinguishes major shared mailbox providers from custom domains', () => {
    expect(isCommonEmailDomain('gmail.com')).toBe(true);
    expect(isCommonEmailDomain('Alice@Outlook.COM')).toBe(true);
    expect(isCommonEmailDomain('proton.me')).toBe(true);
    expect(isCommonEmailDomain('harborit.example')).toBe(false);
  });
});
