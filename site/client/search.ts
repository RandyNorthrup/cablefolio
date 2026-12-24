// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SITE_FILES } from '../src/paths.ts';
import { searchEntries } from './search-core.ts';
import type { SearchEntry } from '../src/files.ts';

// The help center's search page (/help/search/?q=…): reads the query, loads
// the prebuilt index (/help/search-index.json, written by the build), and
// lists what matches, announcing the count. Without the script the page
// still lists every article, so nothing is out of reach.

function isEntryList(value: unknown): value is SearchEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof Reflect.get(entry, 'title') === 'string' &&
        typeof Reflect.get(entry, 'url') === 'string',
    )
  );
}

function result(root: Document, entry: SearchEntry): HTMLLIElement {
  const item = root.createElement('li');
  const heading = root.createElement('h3');
  const link = root.createElement('a');
  link.href = entry.url;
  link.textContent = entry.title;
  heading.append(link);
  const group = root.createElement('p');
  group.className = 'muted';
  group.textContent = entry.group;
  const description = root.createElement('p');
  description.textContent = entry.description;
  item.append(heading, group, description);
  return item;
}

export async function startSearch(
  root: Document = document,
  load: typeof fetch = fetch,
): Promise<void> {
  const section = root.querySelector<HTMLElement>('[data-search-results]');
  if (section === null) {
    return;
  }
  const query = new URLSearchParams(root.location.search).get('q') ?? '';
  const input = root.querySelector<HTMLInputElement>('#search-page');
  if (input !== null) {
    input.value = query;
  }
  if (query.trim() === '') {
    return;
  }
  const count = section.querySelector<HTMLElement>('.search-count');
  const list = section.querySelector<HTMLOListElement>('ol');
  section.hidden = false;
  try {
    const response = await load(SITE_FILES.searchIndex);
    const index: unknown = await response.json();
    if (!response.ok || !isEntryList(index)) {
      throw new Error('The search index could not be read');
    }
    const found = searchEntries(index, query);
    list?.replaceChildren(...found.map((entry) => result(root, entry)));
    if (count !== null) {
      count.textContent =
        found.length === 0
          ? `Nothing matches “${query}”. Try fewer or other words, or browse every article below.`
          : `${String(found.length)} ${found.length === 1 ? 'result' : 'results'} for “${query}”.`;
    }
  } catch {
    if (count !== null) {
      count.textContent = 'Search is not available right now. Browse every article below.';
    }
  }
}
