// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { scriptJson } from './head.ts';

describe('scriptJson', () => {
  it('keeps text from closing the script block it is written into, and reads back the same', () => {
    const value = { name: 'A </script><script>alert(1)</script> title', note: 'a < b & c > d' };

    const json = scriptJson(value);

    expect(json).not.toContain('<');
    expect(JSON.parse(json)).toEqual(value);
  });
});
