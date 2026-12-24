// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { SEARCH_QUERY_MIN_LENGTH } from '../../shared/constants.ts';
import { labelMatchQuerySchema, searchQuerySchema } from '../../shared/schemas/search.ts';
import { labelMatches, search } from '../db/search.ts';
import { estateScope } from '../http/client-scope.ts';
import { invalid } from '../http/errors.ts';
import type { AppEnv } from '../app-env.ts';

// GET /api/search?q=…  everything that contains the text, with paths.
// GET /api/label-match?q=…&at=type:id&confidence=…  the records a label read
//     with the camera names. Not under /search/: the client scope
//     reads a second segment as a record id, and this names none.

export const searchRoutes = new Hono<AppEnv>();

searchRoutes.get('/search', async (c) => {
  const parsed = z.safeParse(searchQuerySchema, c.req.query('q') ?? '');
  if (!parsed.success) {
    throw invalid(`Type at least ${String(SEARCH_QUERY_MIN_LENGTH)} characters to search`);
  }
  // A limited account searches its own client alone, and nobody reads another
  // account's draft article through search.
  const user = c.get('user');
  return c.json(await search(c.env.DB, parsed.data, estateScope(c), user));
});

searchRoutes.get('/label-match', async (c) => {
  const [type, id] = (c.req.query('at') ?? '').split(':', 2);
  const parsed = z.safeParse(labelMatchQuerySchema, {
    q: c.req.query('q') ?? '',
    at: type === undefined || type === '' ? null : { type, id },
    confidence: Number(c.req.query('confidence') ?? '0'),
  });
  if (!parsed.success) {
    throw invalid('Send the text read off the label, and the confidence it was read with');
  }
  const { q, at, confidence } = parsed.data;
  // A limited account matches against its own client alone.
  const matches = await labelMatches(c.env.DB, q, at, confidence, estateScope(c));
  return c.json({ matches });
});
