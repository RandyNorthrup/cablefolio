// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeError, logEvent } from './log.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

function silence(): void {
  // Keeps the lines under test out of the test output.
}

describe('logEvent', () => {
  it('writes one JSON line on the console method for the level', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(silence);
    const warn = vi.spyOn(console, 'warn').mockImplementation(silence);
    const error = vi.spyOn(console, 'error').mockImplementation(silence);
    logEvent({ level: 'info', event: 'security', message: 'signed in' });
    logEvent({ level: 'warn', event: 'mail', message: 'not sent', detail: 'timeout' });
    logEvent({ level: 'error', event: 'unhandled', name: 'TypeError', message: 'x is null' });
    expect(JSON.parse(info.mock.calls[0]?.[0] as string)).toEqual({
      level: 'info',
      event: 'security',
      message: 'signed in',
    });
    expect(JSON.parse(warn.mock.calls[0]?.[0] as string)).toMatchObject({ detail: 'timeout' });
    expect(JSON.parse(error.mock.calls[0]?.[0] as string)).toMatchObject({ name: 'TypeError' });
  });
});

describe('describeError', () => {
  it('keeps the name, message, and stack of an Error', () => {
    const described = describeError(new RangeError('too far'));
    expect(described).toMatchObject({ name: 'RangeError', message: 'too far' });
    expect(described.stack).toContain('too far');
  });

  it('turns a thrown non-Error into a plain message without a stack', () => {
    expect(describeError('just a string')).toEqual({ name: 'Error', message: 'just a string' });
    const bare = new Error('no trace');
    delete bare.stack;
    expect(describeError(bare)).toEqual({ name: 'Error', message: 'no trace' });
  });
});
