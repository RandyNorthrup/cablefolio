// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { MESSAGE_MAX_LENGTH } from '../constants.ts';
import { contactSchema, feedbackSchema, fieldIssues, waitlistSchema } from './schemas.ts';

describe('the form schemas', () => {
  it('trims and lower-cases an address, and defaults the optional fields', () => {
    expect(z.parse(waitlistSchema, { email: '  Ana@Example.COM ', turnstileToken: 't' })).toEqual({
      email: 'ana@example.com',
      company: '',
      role: '',
      turnstileToken: 't',
    });
  });

  it('names each field that is wrong', () => {
    const result = z.safeParse(contactSchema, {
      name: '  ',
      email: 'nope',
      topic: 'billing',
      message: 'x'.repeat(MESSAGE_MAX_LENGTH + 1),
      turnstileToken: '',
    });
    expect(result.success).toBe(false);
    const fields = result.success ? [] : fieldIssues(result.error).map((issue) => issue.field);
    expect(fields.toSorted()).toEqual(['email', 'message', 'name', 'topic', 'turnstileToken']);
  });

  it('takes a help article path for feedback, and nothing else', () => {
    expect(z.safeParse(feedbackSchema, { path: '/help/offline/', helpful: true }).success).toBe(
      true,
    );
    for (const path of ['/pricing/', '/help/offline', '/help/../x/', 'https://x.test/help/a/']) {
      expect(z.safeParse(feedbackSchema, { path, helpful: true }).success).toBe(false);
    }
  });
});
