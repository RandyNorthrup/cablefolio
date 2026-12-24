// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { ARTICLE_FOLDER_MAX_LENGTH, ARTICLE_REVIEW_NOTE_MAX_LENGTH } from '../constants.ts';
import {
  articleHref,
  articleInputSchema,
  articleReviewInputSchema,
  articleReviewState,
  articlesByFolder,
  articleSummarySchema,
} from './article.ts';

// Review dates, folders, and drafts on a knowledge-base article: what a new
// article defaults to, how a review-by date stands against today, and how a
// Docs list groups by folder.

describe('article input', () => {
  it('starts filed nowhere, published, with no review date, and trims the folder', () => {
    expect(z.parse(articleInputSchema, { title: 'Runbook' })).toEqual({
      title: 'Runbook',
      body: '',
      template: '',
      folder: '',
      reviewBy: null,
      draft: false,
    });
    expect(
      z.parse(articleInputSchema, { title: 'Runbook', folder: ' Network ', draft: true }),
    ).toMatchObject({ folder: 'Network', draft: true });
  });

  it('refuses a folder past the limit and a review date that is not a day', () => {
    for (const bad of [
      { title: 'x', folder: 'f'.repeat(ARTICLE_FOLDER_MAX_LENGTH + 1) },
      { title: 'x', reviewBy: '2026-02-30' },
      { title: 'x', draft: 'yes' },
    ]) {
      expect(z.safeParse(articleInputSchema, bad).success).toBe(false);
    }
    expect(z.safeParse(articleInputSchema, { title: 'x', reviewBy: '2026-02-28' }).success).toBe(
      true,
    );
  });

  it('reads an article kept from before those fields as filed nowhere, published, and never reviewed', () => {
    const kept = articleSummarySchema.parse({
      id: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
      clientId: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2',
      propertyId: null,
      title: 'Old',
      template: '',
      userId: null,
      username: '',
      displayName: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(kept).toMatchObject({
      folder: '',
      reviewBy: null,
      draft: false,
      reviewedAt: null,
      reviewedBy: '',
    });
  });
});

describe('article review', () => {
  it('takes a next date or none, and a trimmed note within the limit', () => {
    expect(z.parse(articleReviewInputSchema, {})).toEqual({ nextReviewBy: null, note: '' });
    expect(
      z.parse(articleReviewInputSchema, { nextReviewBy: '2027-05-01', note: ' On site ' }),
    ).toEqual({ nextReviewBy: '2027-05-01', note: 'On site' });
    expect(
      z.safeParse(articleReviewInputSchema, {
        note: 'n'.repeat(ARTICLE_REVIEW_NOTE_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it('stands a review-by date against today and the due-soon horizon', () => {
    const today = '2026-11-10';
    const horizon = '2026-12-10';
    expect(articleReviewState('2026-11-09', today, horizon)).toBe('overdue');
    // Due today is not yet past.
    expect(articleReviewState(today, today, horizon)).toBe('soon');
    expect(articleReviewState(horizon, today, horizon)).toBe('soon');
    expect(articleReviewState('2026-12-11', today, horizon)).toBe('ok');
    expect(articleReviewState(null, today, horizon)).toBe('none');
  });
});

describe('articles by folder', () => {
  it('puts the unfiled first, then each folder by name whatever the case, keeping list order', () => {
    const groups = articlesByFolder([
      { id: '1', folder: 'runbooks' },
      { id: '2', folder: '' },
      { id: '3', folder: 'Network' },
      { id: '4', folder: 'runbooks' },
      { id: '5', folder: '' },
    ]);
    expect(groups.map((group) => [group.folder, group.articles.map((entry) => entry.id)])).toEqual([
      ['', ['2', '5']],
      ['Network', ['3']],
      ['runbooks', ['1', '4']],
    ]);
  });

  it('has no unfiled group when every article is in a folder, and nothing for none', () => {
    expect(
      articlesByFolder([{ folder: 'B' }, { folder: 'a' }]).map((group) => group.folder),
    ).toEqual(['a', 'B']);
    expect(articlesByFolder([])).toEqual([]);
  });

  it('opens an article at its own page', () => {
    expect(articleHref('abc')).toBe('/articles/abc');
  });
});
