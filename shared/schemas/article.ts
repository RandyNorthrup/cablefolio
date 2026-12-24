// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  ARTICLE_BODY_MAX_LENGTH,
  ARTICLE_FOLDER_MAX_LENGTH,
  ARTICLE_REVIEW_NOTE_MAX_LENGTH,
  ARTICLE_TEMPLATE_MAX_LENGTH,
  ARTICLE_TITLE_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { dateSchema, idSchema, timestampSchema } from './common.ts';

// An article is one page of a client's (or a property's) knowledge base: a
// title and a Markdown body, started from a template or blank, with the author
// copied onto the row like a note so it still reads once the account is gone.
// It belongs to a client, and optionally to one of that client's properties;
// the client-level "Docs" section lists the ones with no property, and a
// property's section lists its own. The body is portable Markdown text, never
// HTML (shared/article-body.ts explains why), so nothing typed here can become
// markup on render.
//
// It also carries what a documentation team keeps an article honest with: a
// review-by date and a log of who read it through and when, a folder to file it
// in (one level), and a draft state that only its author and the managers can
// see (shared/roles.ts `canReadDraft`).

/** Where an article hangs: a client, or one of its properties. */
export const ARTICLE_NODE_TYPES = ['client', 'property'] as const;
export type ArticleNodeType = (typeof ARTICLE_NODE_TYPES)[number];
export const articleNodeTypeSchema = z.enum(ARTICLE_NODE_TYPES);

const articleTitleSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'A title is needed'), z.maxLength(ARTICLE_TITLE_MAX_LENGTH));
const articleBodySchema = z.string().check(z.maxLength(ARTICLE_BODY_MAX_LENGTH));
const articleTemplateSchema = z.string().check(z.trim(), z.maxLength(ARTICLE_TEMPLATE_MAX_LENGTH));
/** The folder it is filed in ('' for none); trimmed, so "Runbooks " and "Runbooks" are one folder. */
const articleFolderSchema = z.string().check(z.trim(), z.maxLength(ARTICLE_FOLDER_MAX_LENGTH));
/** The day it should next be read through, 'YYYY-MM-DD'; null for none set. */
const reviewBySchema = z.nullable(dateSchema);

/** Everything a "Docs" list shows about an article: all of it but the body. */
const articleSummaryShape = {
  id: idSchema,
  clientId: idSchema,
  /** Null for a client-level article; the property's id for a property one. */
  propertyId: z.nullable(idSchema),
  title: z.string(),
  /** The key of the template it began as ('' for a blank one). */
  template: z.string(),
  /** Null once the author's account is removed. */
  userId: z.nullable(idSchema),
  username: z.string(),
  /** The author's display name when the article was written; '' when they had none. */
  displayName: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  // These fields default so a copy read before they existed (one kept for
  // offline use) still reads: filed nowhere, never reviewed, published.
  /** The folder it is filed in; '' when it is in none. */
  folder: z._default(z.string(), ''),
  reviewBy: z._default(reviewBySchema, null),
  /** True while only its author and the managers can read it. */
  draft: z._default(z.boolean(), false),
  /** When it was last marked reviewed, or null when it never has been. */
  reviewedAt: z._default(z.nullable(timestampSchema), null),
  /** Who last marked it reviewed, by the name they went by; '' when nobody has. */
  reviewedBy: z._default(z.string(), ''),
};

/** The article's own page in the app. */
export function articleHref(id: string): string {
  return `/articles/${id}`;
}

export const articleSummarySchema = z.object(articleSummaryShape);
export type ArticleSummary = z.infer<typeof articleSummarySchema>;

export const articleSchema = z.object({ ...articleSummaryShape, body: z.string() });
export type Article = z.infer<typeof articleSchema>;

const articleFields = {
  title: articleTitleSchema,
  body: articleBodySchema,
  template: articleTemplateSchema,
  folder: articleFolderSchema,
  reviewBy: reviewBySchema,
  draft: z.boolean(),
};

export const articleInputSchema = z.object({
  ...articleFields,
  body: z._default(articleFields.body, ''),
  template: z._default(articleFields.template, ''),
  folder: z._default(articleFields.folder, ''),
  reviewBy: z._default(articleFields.reviewBy, null),
  draft: z._default(articleFields.draft, false),
});
export type ArticleInput = z.infer<typeof articleInputSchema>;

export const articlePatchSchema = z.partial(z.object(articleFields));
export type ArticlePatch = z.infer<typeof articlePatchSchema>;

export const articleEnvelopeSchema = z.object({ article: articleSchema });
export const articleListSchema = z.object({ articles: z.array(articleSummarySchema) });

/** Field key → the label its form shows; the history names edits by these. */
export const ARTICLE_FIELD_LABELS: Readonly<Record<keyof ArticleInput, string>> = commonRecord({
  title: 'label.article_field.title',
  body: 'label.article_field.body',
  template: 'label.article_field.template',
  folder: 'label.article_field.folder',
  reviewBy: 'label.article_field.reviewby',
  draft: 'label.article_field.draft',
});

// --- Reviews ---------------------------------------------------

/** One "Mark reviewed": who read the article through, when, and what they set for next time. */
export const articleReviewSchema = z.object({
  id: idSchema,
  articleId: idSchema,
  /** Null once the reviewer's account is removed. */
  userId: z.nullable(idSchema),
  username: z.string(),
  displayName: z.string(),
  reviewedAt: timestampSchema,
  /** The review-by date the reviewer set for next time; null for none. */
  nextReviewBy: reviewBySchema,
  note: z.string(),
});
export type ArticleReview = z.infer<typeof articleReviewSchema>;

/** Body of POST /api/articles/:id/reviews. */
export const articleReviewInputSchema = z.object({
  nextReviewBy: z._default(reviewBySchema, null),
  note: z._default(z.string().check(z.trim(), z.maxLength(ARTICLE_REVIEW_NOTE_MAX_LENGTH)), ''),
});
export type ArticleReviewInput = z.infer<typeof articleReviewInputSchema>;

export const articleReviewListSchema = z.object({ reviews: z.array(articleReviewSchema) });
/** What marking an article reviewed answers: the article as it now is, and the review. */
export const articleReviewedSchema = z.object({
  article: articleSchema,
  review: articleReviewSchema,
});

/**
 * Where an article stands against its review-by date: past it ('overdue'),
 * due within the horizon ('soon'), comfortably ahead ('ok'), or with no date
 * set ('none'). Both days are 'YYYY-MM-DD', which compare as text.
 */
export type ArticleReviewState = 'overdue' | 'soon' | 'ok' | 'none';

export function articleReviewState(
  reviewBy: string | null,
  today: string,
  horizon: string,
): ArticleReviewState {
  if (reviewBy === null) {
    return 'none';
  }
  if (reviewBy < today) {
    return 'overdue';
  }
  return reviewBy <= horizon ? 'soon' : 'ok';
}

/** The articles filed in one folder ('' for those in none), in the list's own order. */
export interface ArticleFolder<T> {
  readonly folder: string;
  readonly articles: readonly T[];
}

/**
 * A Docs list grouped by folder: the articles in no folder first, then each
 * folder by name without regard to case. Within a group the list's order
 * (newest edit first) is kept. A folder exists while an article is in it.
 */
export function articlesByFolder<T extends { readonly folder: string }>(
  articles: readonly T[],
): ArticleFolder<T>[] {
  const groups = new Map<string, T[]>();
  for (const article of articles) {
    groups.set(article.folder, [...(groups.get(article.folder) ?? []), article]);
  }
  return [...groups.entries()]
    .toSorted(([a], [b]) => {
      if (a === '' || b === '') {
        return a === '' ? (b === '' ? 0 : -1) : 1;
      }
      return a.localeCompare(b, undefined, { sensitivity: 'base' });
    })
    .map(([folder, list]) => ({ folder, articles: list }));
}
