// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  type Article,
  articleEnvelopeSchema,
  type ArticleInput,
  articleListSchema,
  type ArticleNodeType,
  type ArticlePatch,
  articleReviewedSchema,
  type ArticleReviewInput,
  articleReviewListSchema,
} from '../../shared/schemas/article.ts';
import { nodeSegment } from '../navigation.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// The knowledge base follows the node hooks: a "Docs" list is keyed by the
// client or property it belongs to, one article is keyed by its own id, and
// every write invalidates everything (an article change is also a change on the
// node). Articles are documentation entered at a desk, so their writes have no
// offline meaning: without a connection they fail plainly rather than queue.

const articleKeys = {
  list: (nodeType: ArticleNodeType, nodeId: string) => ['articles', nodeType, nodeId] as const,
  item: (id: string) => ['article', id] as const,
  reviews: (id: string) => ['article-reviews', id] as const,
};

export function useArticles(nodeType: ArticleNodeType, nodeId: string) {
  return useQuery({
    queryKey: articleKeys.list(nodeType, nodeId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/${nodeSegment(nodeType)}/${nodeId}/articles`, articleListSchema, {
        signal,
      }),
  });
}

export function useArticle(id: string) {
  return useQuery({
    queryKey: articleKeys.item(id),
    queryFn: async ({ signal }) => {
      const { article } = await apiRequest(`/api/articles/${id}`, articleEnvelopeSchema, {
        signal,
      });
      return article;
    },
  });
}

export function useCreateArticle(nodeType: ArticleNodeType, nodeId: string) {
  return useInvalidatingMutation<ArticleInput, Article>(
    async (input) => {
      const id = newClientId();
      const { article } = await apiRequest(
        `/api/${nodeSegment(nodeType)}/${nodeId}/articles`,
        articleEnvelopeSchema,
        { method: 'POST', body: { ...input, id } },
      );
      return article;
    },
    { done: 'Article added' },
  );
}

export function useUpdateArticle(id: string) {
  return useInvalidatingMutation<ArticlePatch, Article>(
    async (patch) => {
      const { article } = await apiRequest(`/api/articles/${id}`, articleEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      });
      return article;
    },
    { done: 'Saved' },
  );
}

/** Who marked an article reviewed, and when, newest first. */
export function useArticleReviews(id: string) {
  return useQuery({
    queryKey: articleKeys.reviews(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/articles/${id}/reviews`, articleReviewListSchema, { signal }),
  });
}

/**
 * "Mark reviewed": logs the review and sets the next review-by date. Like every
 * article write it needs a connection; it is done at a desk.
 */
export function useMarkArticleReviewed(id: string) {
  return useInvalidatingMutation(
    async (input: ArticleReviewInput) =>
      await apiRequest(`/api/articles/${id}/reviews`, articleReviewedSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Marked reviewed' },
  );
}

export function useDeleteArticle() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/articles/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Article removed' },
  );
}
