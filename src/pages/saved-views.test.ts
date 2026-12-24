// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as theme from '../theme/theme.ts';
import {
  applyView,
  captureView,
  readSavedViews,
  type SavedView,
  type SavedViewState,
  savedViewsKey,
  writeSavedViews,
} from './saved-views.ts';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const state: SavedViewState = {
  scope: { type: 'property', id: 'p1' },
  filters: { name: 'switch' },
  sort: { key: 'name', dir: 'desc' },
  hidden: ['serial'],
};

describe('savedViewsKey', () => {
  it('is scoped by account and tab, with a fallback for no account', () => {
    expect(savedViewsKey('u1', 'devices')).toBe('project-map.saved-views.u1.devices');
    expect(savedViewsKey(null, 'racks')).toBe('project-map.saved-views.anon.racks');
  });
});

describe('captureView and applyView', () => {
  it('captures a copy of the state under a fresh id and restores it', () => {
    const view = captureView('Out of warranty', state);
    expect(view.id).not.toBe('');
    expect(view.name).toBe('Out of warranty');
    expect(view.scope).toEqual(state.scope);
    // A copy, not the same reference, so later edits do not mutate the view.
    expect(view.filters).not.toBe(state.filters);
    expect(applyView(view)).toEqual({
      scope: state.scope,
      filters: state.filters,
      sort: state.sort,
      hidden: state.hidden,
    });
  });
});

describe('readSavedViews / writeSavedViews', () => {
  it('round-trips per account and per tab', () => {
    const view = captureView('Q', state);
    writeSavedViews('u1', 'devices', [view]);
    expect(readSavedViews('u1', 'devices')).toEqual([view]);
    // Another account and another tab do not see it.
    expect(readSavedViews('u2', 'devices')).toEqual([]);
    expect(readSavedViews('u1', 'racks')).toEqual([]);
  });

  it('returns an empty list when nothing is stored or the value is unusable', () => {
    expect(readSavedViews('u1', 'devices')).toEqual([]);
    localStorage.setItem(savedViewsKey('u1', 'devices'), 'not json');
    expect(readSavedViews('u1', 'devices')).toEqual([]);
    localStorage.setItem(savedViewsKey('u1', 'devices'), JSON.stringify([{ id: 1 }]));
    expect(readSavedViews('u1', 'devices')).toEqual([]);
  });

  it('returns an empty list when the store is unavailable', () => {
    vi.spyOn(theme, 'safeStorage').mockReturnValue(null);
    localStorage.setItem(savedViewsKey('u1', 'devices'), JSON.stringify([{ id: 'x' }]));
    // With no store to read, there are simply no saved questions.
    expect(readSavedViews('u1', 'devices')).toEqual([]);
  });

  it('keeps a view without a scope or sort', () => {
    const bare: SavedView = {
      id: 'v1',
      name: 'All devices',
      scope: null,
      filters: {},
      sort: null,
      hidden: [],
    };
    writeSavedViews('u1', 'devices', [bare]);
    expect(readSavedViews('u1', 'devices')).toEqual([bare]);
  });
});
