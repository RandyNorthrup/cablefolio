// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { searchable, useSearchResults } from '../api/search.ts';
import { type Place, usePlaces } from '../favourites.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import { SETTINGS_HREF } from '../settings/sections.ts';
import { useSettingsGroups } from '../settings/use-settings-groups.ts';
import { THEMES, type Theme, useTheme } from '../theme/theme.ts';
import { VIEWS } from '../views.ts';
import styles from './CommandPalette.module.css';
import fields from './form/fields.module.css';
import { Icon, type IconName } from './Icon.tsx';
import { NODE_KINDS, nodeIcon } from './node-kinds.ts';
import { Sheet } from './Sheet.tsx';

// The global command palette: Ctrl/Cmd+K opens it anywhere. Before typing it
// offers quick links to the main pages and a few actions (theme, the user
// guide); as you type it searches the map through the same API the search page
// uses, ranked as that returns them, below the pages and actions whose names
// hold what was typed, so "guide" still opens the guide. The list is
// keyboard-first: arrows move the selection, Enter opens it, Escape closes (the
// Sheet's own handler). The header search box still works for a full results
// page; this is the fast path that never leaves the keyboard.
//
// The account's starred places, then the ones it viewed lately, lead the list
// before anything is typed, and stay at the top while what is typed matches
// them; clearing the recents is one of the actions.

interface PaletteItem {
  readonly id: string;
  readonly label: string;
  /** Secondary text: where a result sits, or what an action does. */
  readonly hint: string;
  readonly icon: IconName;
  readonly run: () => void;
}

/** A page the palette goes to. */
interface PageLink {
  readonly label: string;
  readonly href: string;
  readonly icon: IconName;
  /** What the page holds, matched as well as its name: "password" finds Profile. */
  readonly about?: string;
}

/**
 * The pages offered before anything is typed: the views, as the bar lists them,
 * then the ways into everything else. Each has a glyph of its own, so the eye
 * finds a row by its picture.
 */
const PAGES: readonly PageLink[] = [
  ...VIEWS,
  { label: 'Needs attention', href: '/attention', icon: 'flag' },
  { label: 'Search page', href: '/search', icon: 'search' },
  { label: 'Settings', href: SETTINGS_HREF, icon: 'settings' },
  { label: 'What’s new', href: '/about', icon: 'activity' },
];

/** The theme after this one, so a single action cycles system → light → dark → system. */
function nextTheme(theme: Theme): Theme {
  const index = THEMES.indexOf(theme);
  return THEMES[(index + 1) % THEMES.length] ?? 'system';
}

function PaletteBody({ onClose }: { readonly onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [, navigate] = useLocation();
  const [theme, setTheme] = useTheme();
  const settings = useSettingsGroups();
  const results = useSearchResults(query);
  const places = usePlaces();
  const listId = 'command-palette-list';

  const go = useCallback(
    (href: string) => {
      onClose();
      navigate(href);
    },
    [onClose, navigate],
  );

  const items = useMemo<PaletteItem[]>(() => {
    const needle = query.trim().toLowerCase();
    const matches = (place: Place) =>
      needle === '' || `${place.name} ${place.where}`.toLowerCase().includes(needle);
    const starred = places.starred.filter((place) => matches(place));
    const starredIds = new Set(starred.map((place) => `${place.type}:${place.id}`));
    const placeItem =
      (what: string) =>
      (place: Place): PaletteItem => ({
        id: `${what}:${place.type}:${place.id}`,
        label: place.name,
        hint: [what === 'star' ? 'Starred' : 'Recently viewed', place.where]
          .filter((part) => part !== '')
          .join(' · '),
        icon: NODE_KINDS[place.type].icon,
        run: () => {
          go(nodeHref(place.type, place.id));
        },
      });
    const pinned = [
      ...starred.map(placeItem('star')),
      // A starred place is listed once, as starred.
      ...places.recent
        .filter((place) => matches(place) && !starredIds.has(`${place.type}:${place.id}`))
        .map(placeItem('recent')),
    ];
    const named = (link: PageLink) =>
      `${link.label} ${link.about ?? ''}`.toLowerCase().includes(needle);
    // The sections of Settings, the ones this account is shown, answer once
    // something is typed; listed before that they would bury the views.
    const sections = settings.flatMap((group) =>
      group.sections.map(({ label, href, icon, description }) => ({
        label,
        href,
        icon,
        about: description,
      })),
    );
    const pages = needle === '' ? PAGES : [...PAGES, ...sections].filter((link) => named(link));
    const links = pages.map((link): PaletteItem => ({
      id: `link:${link.href}`,
      label: link.label,
      hint: link.about ?? 'Go to page',
      icon: link.icon,
      run: () => {
        go(link.href);
      },
    }));
    const actions: PaletteItem[] = [
      {
        id: 'action:theme',
        label: `Switch theme to ${nextTheme(theme)}`,
        hint: `Currently ${theme}`,
        icon: theme === 'dark' ? 'sun' : 'moon',
        run: () => {
          setTheme(nextTheme(theme));
        },
      },
      {
        // The guide is served by the app itself, so a technician or a second
        // account reads it without the repository.
        id: 'action:guide',
        label: 'Open the user guide',
        hint: 'How to do things, task by task',
        icon: 'file-text',
        run: () => {
          go('/help');
        },
      },
    ];
    if (places.recent.length > 0) {
      actions.push({
        id: 'action:clear-recent',
        label: 'Clear recently viewed',
        hint: 'Forget the places viewed on this device',
        icon: 'trash',
        run: places.clearRecent,
      });
    }
    const filteredActions =
      needle === ''
        ? actions
        : actions.filter((action) => action.label.toLowerCase().includes(needle));
    if (searchable(query)) {
      const hits = (results.data?.results ?? []).map((hit): PaletteItem => ({
        id: `${hit.type}:${hit.id}`,
        label: hit.name,
        hint: [
          hit.matched,
          hit.path.map((entry) => entry.name).join(' › '),
          hit.archived === true ? 'Archived' : '',
        ]
          .filter((part) => part !== '')
          .join(' · '),
        icon: nodeIcon(hit.type, hit.itemType),
        run: () => {
          go(hit.href ?? nodeHref(hit.type, hit.id));
        },
      }));
      // A starred or recent place that matches leads, and is not listed twice.
      const ahead = new Set(pinned.map((item) => item.id.slice(item.id.indexOf(':') + 1)));
      // A page or action named by what was typed stays ahead of the map's
      // hits: "guide" or "webhooks" is a jump, and the palette promises one.
      return [
        ...pinned,
        ...links,
        ...filteredActions,
        ...hits.filter((hit) => !ahead.has(hit.id)),
        {
          id: 'search-page',
          label: `See all results for “${query.trim()}”`,
          hint: 'Open the search page',
          icon: 'list',
          run: () => {
            go(`/search?q=${encodeURIComponent(query.trim())}`);
          },
        },
      ];
    }
    return [...pinned, ...links, ...filteredActions];
  }, [query, results.data, settings, theme, setTheme, go, places]);

  // Clamp the selection at render rather than in an effect: when the list
  // shrinks (results replace the quick links), a stale index falls back to 0.
  const safeIndex = selected < items.length ? selected : 0;
  const active = items[safeIndex];

  return (
    // The palette ends in a fade held to the sheet's foot (data-sticky-foot):
    // where the list runs on past it, the last rows in view fade out instead
    // of being cut off mid-row.
    <div className={styles['palette']} data-sticky-foot="">
      <input
        className={`${fields['input'] ?? ''} ${styles['input'] ?? ''}`}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={
          active === undefined ? undefined : `palette-opt-${String(safeIndex)}`
        }
        aria-label={t('command_palette.search_or_jump_to_a')}
        placeholder={t('command_palette.search_the_map_or_jump')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(0);
        }}
        onKeyDown={(event) => {
          switch (event.key) {
            case 'ArrowDown': {
              event.preventDefault();
              setSelected((previous) => Math.min(previous + 1, items.length - 1));

              break;
            }
            case 'ArrowUp': {
              event.preventDefault();
              setSelected((previous) => Math.max(previous - 1, 0));

              break;
            }
            case 'Enter': {
              event.preventDefault();
              active?.run();

              break;
            }
            // No default
          }
        }}
      />
      <div
        id={listId}
        className={styles['list']}
        role="listbox"
        aria-label={t('command_palette.results_and_pages')}
      >
        {items.length === 0 ? (
          <p className={styles['empty']}>
            {searchable(query) && results.isFetching
              ? 'Searching…'
              : searchable(query)
                ? `Nothing contains “${query.trim()}”.`
                : 'No matches.'}
          </p>
        ) : null}
        {items.map((item, index) => (
          <div
            key={item.id}
            id={`palette-opt-${String(index)}`}
            role="option"
            aria-selected={index === safeIndex}
            className={index === safeIndex ? styles['option-active'] : styles['option']}
          >
            <button
              type="button"
              className={styles['option-button']}
              onClick={() => {
                item.run();
              }}
              onMouseMove={() => {
                setSelected(index);
              }}
            >
              <Icon name={item.icon} size="1rem" className={styles['option-icon']} />
              <span className={styles['option-label']}>{item.label}</span>
              {item.hint === '' ? null : <span className={styles['option-hint']}>{item.hint}</span>}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CommandPalette({
  open,
  onClose,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  if (!open) {
    return null;
  }
  return (
    <Sheet title={t('command_palette.go_to')} onClose={onClose} initialFocus="first-field" centred>
      <PaletteBody onClose={onClose} />
    </Sheet>
  );
}
