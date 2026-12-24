// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { midSentence } from './mid-sentence.ts';

describe('midSentence', () => {
  it('drops the capital a label starts with', () => {
    expect(midSentence('Patch panel')).toBe('patch panel');
    expect(midSentence('Access point')).toBe('access point');
    expect(midSentence('')).toBe('');
  });

  it('keeps the capitals that are part of a word, wherever they stand', () => {
    for (const label of ['NVR', 'PoE budget', 'SSL certificate', 'VLANs', 'Wi-Fi', 'IPv6 range']) {
      expect(midSentence(label)).toBe(label);
    }
    // Only the first word can carry the start of a line.
    expect(midSentence('Server / NAS')).toBe('server / NAS');
  });
});
