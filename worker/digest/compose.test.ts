// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  ATTENTION_GAPS,
  type Attention,
  type AttentionRow,
  attentionSchema,
} from '../../shared/schemas/attention.ts';
import { signPayload } from '../auth/signed-token.ts';
import {
  composeDigest,
  digestTotal,
  duePeriod,
  nextSendDay,
  unsubscribeSubscriber,
  unsubscribeToken,
  unsubscribeUrl,
} from './compose.ts';

// The digest's pure half: when one is due, the signed unsubscribe link, and
// the text of the mail, from attention lists made by hand.

const SECRET = new Uint8Array(32).fill(7);
const ORIGIN = 'https://docs.example.com';

function emptyAttention(): Attention {
  return z.parse(
    attentionSchema,
    Object.fromEntries(ATTENTION_GAPS.map((gap) => [gap, { rows: [], total: 0 }])),
  );
}

const SWITCH: AttentionRow = {
  type: 'item',
  id: 'i1',
  name: 'Core switch',
  detail: 'Switch · warranty ends 2026-12-01',
  path: [
    { type: 'client', id: 'c1', name: 'Acme' },
    { type: 'property', id: 'p1', name: 'Clinic' },
  ],
  itemType: 'switch',
};
const ARTICLE: AttentionRow = {
  type: 'client',
  id: 'c1',
  name: 'Firewall runbook',
  detail: 'Article · review was due 2026-10-01',
  path: [{ type: 'client', id: 'c1', name: 'Acme' }],
  href: '/articles/a1',
};

const RECIPIENT = {
  email: 'sam@example.com',
  name: 'Sam',
  organization: 'Harbor <IT>',
  frequency: 'weekly' as const,
  origin: ORIGIN,
  unsubscribeUrl: `${ORIGIN}/share/unsubscribe/t`,
};

describe('duePeriod', () => {
  it('names the Monday of a weekly digest from 07:00 UTC, and nothing before or on other days', () => {
    expect(duePeriod('weekly', new Date('2026-11-16T07:00:00Z'))).toBe('2026-11-16');
    expect(duePeriod('weekly', new Date('2026-11-16T23:59:00Z'))).toBe('2026-11-16');
    expect(duePeriod('weekly', new Date('2026-11-16T06:59:00Z'))).toBeNull();
    expect(duePeriod('weekly', new Date('2026-11-17T09:00:00Z'))).toBeNull();
  });

  it('names the month of a monthly digest on the 1st, and nothing on another day', () => {
    expect(duePeriod('monthly', new Date('2026-12-01T08:00:00Z'))).toBe('2026-12');
    expect(duePeriod('monthly', new Date('2026-12-02T08:00:00Z'))).toBeNull();
  });
});

describe('nextSendDay', () => {
  it('says the next Monday, or today when it is Monday before the hour', () => {
    expect(nextSendDay('weekly', new Date('2026-11-13T12:00:00Z'))).toBe('2026-11-16');
    expect(nextSendDay('weekly', new Date('2026-11-16T06:00:00Z'))).toBe('2026-11-16');
    expect(nextSendDay('weekly', new Date('2026-11-16T08:00:00Z'))).toBe('2026-11-23');
  });

  it('says the next 1st, or today when it is the 1st before the hour', () => {
    expect(nextSendDay('monthly', new Date('2026-11-13T12:00:00Z'))).toBe('2026-12-01');
    expect(nextSendDay('monthly', new Date('2026-12-01T06:00:00Z'))).toBe('2026-12-01');
    expect(nextSendDay('monthly', new Date('2026-12-31T08:00:00Z'))).toBe('2027-01-01');
  });
});

describe('the unsubscribe token', () => {
  const ref = { userId: 'user-1', organizationId: 'org-a' };

  it('names its account and its organization, and nothing else passes', async () => {
    const token = await unsubscribeToken(SECRET, ref);
    expect(await unsubscribeSubscriber(SECRET, token)).toEqual(ref);
    expect(await unsubscribeSubscriber(new Uint8Array(32).fill(8), token)).toBeNull();
    expect(await unsubscribeSubscriber(SECRET, `${token}x`)).toBeNull();
    expect(
      await unsubscribeSubscriber(
        SECRET,
        await signPayload(SECRET, { purpose: 'session', user: 'user-1', organization: 'org-a' }),
      ),
    ).toBeNull();
    expect(unsubscribeUrl(ORIGIN, 'abc')).toBe(`${ORIGIN}/share/unsubscribe/abc`);
  });

  it('refuses a token that names no organization, as main’s single-owner tokens did', async () => {
    const unscoped = await signPayload(SECRET, { purpose: 'digest-unsubscribe', user: 'user-1' });
    expect(await unsubscribeSubscriber(SECRET, unscoped)).toBeNull();
  });

  it('gives each of a person’s organizations a token of its own', async () => {
    const other = await unsubscribeToken(SECRET, { ...ref, organizationId: 'org-b' });
    expect(other).not.toBe(await unsubscribeToken(SECRET, ref));
    expect(await unsubscribeSubscriber(SECRET, other)).toEqual({
      userId: 'user-1',
      organizationId: 'org-b',
    });
  });
});

describe('composeDigest', () => {
  it('sends nothing when nothing is due', () => {
    expect(composeDigest('Docs', RECIPIENT, emptyAttention())).toBeNull();
  });

  it('lists each section in order with links back, says it polls nothing, and offers one-click unsubscribe', () => {
    const attention = emptyAttention();
    attention.warrantyEndingSoon = { rows: [SWITCH], total: 1 };
    attention.articlesReviewOverdue = { rows: [ARTICLE], total: 1 };
    attention.portsFree = { rows: [SWITCH], total: 5 };
    const mail = composeDigest('Docs', RECIPIENT, attention);
    expect(digestTotal(attention)).toBe(2);
    expect(mail?.subject).toBe('Your weekly Docs digest for Harbor <IT>: 2 things due');
    expect(mail?.to).toBe('sam@example.com');
    const text = mail?.text ?? '';
    expect(text).toContain('Nothing was checked, scanned, or polled');
    expect(text).toContain('Here is what is due in Harbor <IT> on Docs');
    expect(text.indexOf('WARRANTIES ENDING SOON OR ENDED (1)')).toBeLessThan(
      text.indexOf('ARTICLES PAST THEIR REVIEW DATE (1)'),
    );
    expect(text).toContain(
      '• Core switch — Switch · warranty ends 2026-12-01\n  Acme › Clinic\n  https://docs.example.com/items/i1',
    );
    expect(text).toContain('https://docs.example.com/articles/a1');
    expect(text).not.toContain('PORTS');
    expect(text).toContain(`Unsubscribe in one click: ${ORIGIN}/share/unsubscribe/t`);
    expect(mail?.headers).toEqual({
      'List-Unsubscribe': `<${ORIGIN}/share/unsubscribe/t>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('writes the same digest as accessible HTML: a heading per section, a linked list, the names escaped', () => {
    const attention = emptyAttention();
    attention.warrantyEndingSoon = { rows: [SWITCH], total: 1 };
    const html = composeDigest('Docs', RECIPIENT, attention)?.html ?? '';
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<h1');
    expect(html).toContain('What is due in Harbor &lt;IT&gt;</h1>');
    expect(html).toContain('Warranties ending soon or ended (1)</h2>');
    expect(html).toContain('href="https://docs.example.com/items/i1"');
    expect(html).toContain('>Core switch</a> — Switch · warranty ends 2026-12-01');
    expect(html).toContain('href="https://docs.example.com/share/unsubscribe/t"');
    expect(html).not.toContain('Harbor <IT>');
  });

  it('lists the first rows of a long section and links to the rest', () => {
    const attention = emptyAttention();
    attention.dropsNeverTested = {
      rows: Array.from({ length: 12 }, (_, index) => ({
        type: 'drop' as const,
        id: `d${String(index)}`,
        name: `Run ${String(index)}`,
        detail: 'Cat 6',
        path: [],
      })),
      total: 30,
    };
    const text =
      composeDigest('Docs', { ...RECIPIENT, frequency: 'monthly' }, attention)?.text ?? '';
    expect(text).toContain('RUNS NEVER TESTED (30)');
    expect(text).toContain('Run 9');
    expect(text).not.toContain('Run 10');
    expect(text).toContain(`…and 20 more: ${ORIGIN}/attention`);
    expect(text).toContain('You get this monthly');
    expect(text).toContain('• Run 0 — Cat 6\n  https://docs.example.com/drops/d0');
  });

  it('says one thing in the singular', () => {
    const attention = emptyAttention();
    attention.checklistsOverdue = {
      rows: [
        {
          ...ARTICLE,
          name: 'Handover',
          detail: 'Checklist · was due 2026-11-01',
          href: '/checklists/x',
        },
      ],
      total: 1,
    };
    expect(composeDigest('Docs', RECIPIENT, attention)?.subject).toBe(
      'Your weekly Docs digest for Harbor <IT>: 1 thing due',
    );
  });
});
