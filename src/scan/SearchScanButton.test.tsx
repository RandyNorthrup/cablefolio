// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { IDS } from '../test-utils/fixtures.ts';
import { FakeNdefReader, record, stubNfc, tap } from '../test-utils/nfc-stub.ts';
import { stubScanner } from '../test-utils/scan-stub.ts';
import { listenForAuditScans } from './audit-hook.ts';
import { SearchScanButton } from './SearchScanButton.tsx';

// Scan-to-find: one of this app's own QR labels opens the page it names;
// anything else is searched for as text rather than followed.

/** The button on a fresh page at /, open; returns the pages it went to. */
function openScanner(): string[] {
  const { hook, history } = memoryLocation({ path: '/', record: true });
  render(
    <Router hook={hook}>
      <SearchScanButton />
    </Router>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Scan a code' }));
  return history;
}

async function scan(value: string): Promise<string> {
  // Each scan is a fresh panel; two in one test would otherwise stack.
  cleanup();
  stubScanner(value, 'qr_code');
  const history = openScanner();
  await vi.advanceTimersByTimeAsync(1000);
  fireEvent.click(await screen.findByRole('button', { name: 'Use' }));
  return history.at(-1) ?? '/';
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SearchScanButton', () => {
  it('opens the node a label from this app names', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const url = `${window.location.origin}/items/${IDS.switchItem}`;
    expect(await scan(url)).toBe(`/items/${IDS.switchItem}`);
  });

  it('searches for a code that is not one of this app’s, rather than following it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    expect(await scan('SN-4471')).toBe('/search?q=SN-4471');
    expect(await scan('https://elsewhere.example/items/x')).toBe(
      '/search?q=https%3A%2F%2Felsewhere.example%2Fitems%2Fx',
    );
  });
});

/** Read an NFC tag through the header button's Tag mode, and say where Use went. */
async function tapTag(url: string): Promise<string> {
  cleanup();
  stubScanner('unused', 'qr_code');
  stubNfc();
  const history = openScanner();
  fireEvent.click(await screen.findByRole('button', { name: 'Tag' }));
  fireEvent.click(screen.getByRole('button', { name: 'Read a tag' }));
  await screen.findByText(/Hold the tag flat/u);
  const reader = FakeNdefReader.last;
  if (reader === null) {
    throw new Error('no reader was made');
  }
  act(() => {
    tap(reader, '04:aa', [record('url', url)]);
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Use' }));
  return history.at(-1) ?? '/';
}

describe('SearchScanButton with an NFC tag', () => {
  it('opens the node a tag from this app names, and searches for a foreign one as text', async () => {
    expect(await tapTag(`${window.location.origin}/rooms/${IDS.room}`)).toBe(`/rooms/${IDS.room}`);
    expect(await tapTag('https://elsewhere.example/rooms/x')).toBe(
      '/search?q=https%3A%2F%2Felsewhere.example%2Frooms%2Fx',
    );
  });
});

describe('SearchScanButton during an audit walk', () => {
  it('hands a tag for a node of the walk to the audit page instead of opening it', async () => {
    const taken: string[] = [];
    const stop = listenForAuditScans((path) => {
      taken.push(path);
      return path === `/rooms/${IDS.room}`;
    });
    try {
      // The walk takes its own room: nothing opens, the audit page has it.
      expect(await tapTag(`${window.location.origin}/rooms/${IDS.room}`)).toBe('/');
      // A node the walk declines opens as it would with no walk at all.
      expect(await tapTag(`${window.location.origin}/items/${IDS.switchItem}`)).toBe(
        `/items/${IDS.switchItem}`,
      );
      expect(taken).toEqual([`/rooms/${IDS.room}`, `/items/${IDS.switchItem}`]);
    } finally {
      stop();
    }
  });
});
