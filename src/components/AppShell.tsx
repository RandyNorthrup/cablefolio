// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Link, useLocation } from 'wouter';
import { APP_NAME } from '../app-name.ts';
import { sessionUser, useLogout, useSession } from '../auth/session.ts';
import {
  SEARCH_SHORTCUT_KEY,
  SEARCH_SLASH_KEY,
  SHORTCUTS_KEY,
  SIDEBAR_SHORTCUT_KEY,
  SIDEBAR_STORAGE_KEY,
} from '../constants.ts';
import { usePopover } from '../hooks/use-dismiss.ts';
import { useOpening } from '../hooks/use-opening.ts';
import { t } from '../i18n/index.ts';
import { isEditableTarget, modalOpen } from '../keyboard.ts';
import { pageAt } from '../navigation.ts';
import { SearchScanButton } from '../scan/SearchScanButton.tsx';
import { isSettingsPath, SETTINGS_HREF } from '../settings/sections.ts';
import bar from '../styles/bar.module.css';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { safeStorage } from '../theme/theme.ts';
import { VIEWS } from '../views.ts';
import { AccountMenu } from './AccountMenu.tsx';
import styles from './AppShell.module.css';
import { CommandPalette } from './CommandPalette.tsx';
import { Icon } from './Icon.tsx';
import { ShortcutsContext } from './shortcuts-context.ts';
import { ShortcutsOverlay } from './ShortcutsOverlay.tsx';
import { MAIN_ID, SkipLink } from './SkipLink.tsx';

interface AppShellProps {
  /** Rendered beside the page on wide screens; hidden on phones. */
  readonly sidebar?: ReactNode;
  readonly children: ReactNode;
}

const SIDEBAR_HIDDEN = 'hidden';

/** Whether the tree side panel was left open: a per-device convenience, open unless hidden before. */
function readSidebarOpen(): boolean {
  return safeStorage()?.getItem(SIDEBAR_STORAGE_KEY) !== SIDEBAR_HIDDEN;
}

function storeSidebarOpen(open: boolean): void {
  const storage = safeStorage();
  if (open) {
    storage?.removeItem(SIDEBAR_STORAGE_KEY);
  } else {
    storage?.setItem(SIDEBAR_STORAGE_KEY, SIDEBAR_HIDDEN);
  }
}

/** "/" outside a field puts the cursor in the header search box. */
function useSearchShortcut(searchRef: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const jumps =
        event.key === SEARCH_SLASH_KEY &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isEditableTarget(document.activeElement);
      if (jumps && searchRef.current !== null && !modalOpen()) {
        event.preventDefault();
        searchRef.current.focus();
        searchRef.current.select();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [searchRef]);
}

interface AppShortcutHandlers {
  /** Open (or, when it is the frontmost dialog, close) the command palette. */
  readonly onCommand: () => void;
  /** Open the keyboard-shortcut overlay. */
  readonly onShortcuts: () => void;
  /** Toggle the tree sidebar, or null when this page has none. */
  readonly onToggleSidebar: (() => void) | null;
}

/**
 * The app-wide keyboard shortcuts, listed by the shortcut overlay: Ctrl/Cmd+K
 * opens the command palette (F3, replacing the old "focus the search box" on
 * this key; "/" still does that), Ctrl/Cmd+B toggles the sidebar, and "?"
 * outside a field opens the shortcut overlay.
 */
function useAppShortcuts(handlers: AppShortcutHandlers): void {
  const { onCommand, onShortcuts, onToggleSidebar } = handlers;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const withCommand = (event.ctrlKey || event.metaKey) && !event.altKey;
      if (withCommand && event.key.toLowerCase() === SEARCH_SHORTCUT_KEY) {
        event.preventDefault();
        onCommand();
      } else if (withCommand && event.key.toLowerCase() === SIDEBAR_SHORTCUT_KEY) {
        if (onToggleSidebar !== null) {
          event.preventDefault();
          onToggleSidebar();
        }
      } else if (
        event.key === SHORTCUTS_KEY &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isEditableTarget(document.activeElement)
      ) {
        event.preventDefault();
        onShortcuts();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onCommand, onShortcuts, onToggleSidebar]);
}

/** The links between the parts of one record's page (RecordNav). */
const RECORD_NAV = '[data-tab-strip]';

/**
 * After each navigation, start the new page from the top with focus on the
 * main landmark, so a keyboard or screen-reader user lands on the page
 * rather than wherever the link they used to get there was. A sheet that is
 * open keeps its focus, and the first render is the browser's own load. Going
 * from one part of a record to the next by its row of links is not a new page:
 * the name and the row stay where they are, and so does the focus on the row.
 */
function useFocusMainOnNavigation(location: string, mainRef: RefObject<HTMLElement | null>): void {
  const previous = useRef(location);
  useEffect(() => {
    if (previous.current === location) {
      return;
    }
    const samePage = pageAt(previous.current) === pageAt(location);
    previous.current = location;
    const onRecordNav = document.activeElement?.closest(RECORD_NAV) != null;
    if (modalOpen() || (samePage && onRecordNav)) {
      return;
    }
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [location, mainRef]);
}

/**
 * The views as links on the bar; on a phone, where five more icons do not fit
 * beside the search, scan, Settings, and the avatar, the same links in a panel
 * behind one button. One list either way, so a screen reader finds the same
 * "Views" navigation at every width. Each link is named by its own words; the
 * word is clipped, not removed, where only the icon shows, and the tooltip
 * shows it.
 */
function ViewsNav() {
  const [location] = useLocation();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const { open, setOpen, id, rootRef } = usePopover(toggleRef);
  return (
    <div ref={rootRef} className={styles['views']}>
      <button
        ref={toggleRef}
        className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${styles['views-toggle'] ?? ''}`}
        type="button"
        aria-label={t('app_shell.views')}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((previous) => !previous);
        }}
      >
        <Icon name="grid" />
      </button>
      <nav
        id={id}
        // Open on a phone, the list is a popover; on a wider screen the
        // links sit in the bar and the popover's box is reset away.
        className={`${styles['views-list'] ?? ''} ${open ? (surfaces['popover'] ?? '') : ''}`}
        data-open={open ? '' : undefined}
        aria-label={t('app_shell.views')}
      >
        {VIEWS.map((view) => (
          <Link
            key={view.href}
            className={styles['view-link']}
            href={view.href}
            aria-current={view.current(location) ? 'page' : undefined}
            data-tooltip={view.label}
            onClick={() => {
              setOpen(false);
            }}
          >
            <Icon name={view.icon} />
            <span className={styles['view-label']} data-tooltip-label="">
              {view.label}
            </span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function AppShell({ sidebar, children }: AppShellProps) {
  const logout = useLogout();
  const session = useSession();
  const [location, navigate] = useLocation();
  const searchRef = useRef<HTMLInputElement>(null);
  const searchToggleRef = useRef<HTMLButtonElement>(null);
  const searchId = useId();
  // On a phone the search is a button that opens the box across the whole
  // bar; a wider screen shows the box all along and never reads this.
  const [searchOpen, setSearchOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const hasSidebar = sidebar !== undefined && sidebar !== null;
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((previous) => {
      storeSidebarOpen(!previous);
      return !previous;
    });
  }, []);
  const openCommand = useCallback(() => {
    // Already the frontmost dialog: Ctrl+K closes it. Otherwise open it,
    // unless another sheet already holds the modal focus.
    setPaletteOpen((previous) => (previous ? false : !modalOpen()));
  }, []);
  const openShortcuts = useCallback(() => {
    setShortcutsOpen(true);
  }, []);
  useSearchShortcut(searchRef);
  useFocusMainOnNavigation(location, mainRef);
  useOpening(mainRef);
  useEffect(() => {
    if (searchOpen) {
      searchRef.current?.focus();
    }
  }, [searchOpen]);
  const closeSearch = () => {
    setSearchOpen(false);
    searchToggleRef.current?.focus();
  };
  useAppShortcuts({
    onCommand: openCommand,
    onShortcuts: openShortcuts,
    onToggleSidebar: hasSidebar ? toggleSidebar : null,
  });

  const onSignOut = () => {
    logout.mutate(undefined, {
      onSuccess: () => {
        navigate('/login', { replace: true });
      },
    });
  };

  const me = sessionUser(session.data);

  return (
    <ShortcutsContext.Provider value={openShortcuts}>
      <div className={styles['shell']}>
        <SkipLink />
        <header className={bar['topbar']}>
          <Link className={bar['brand']} href="/">
            <span className={styles['mark']} aria-hidden="true">
              <Icon name="layers" size="1.1rem" />
            </span>
            <span className={styles['brand-name']}>{APP_NAME}</span>
          </Link>
          <ViewsNav />
          {/* A phone has no room for a box worth typing in beside six other
            controls (it shrank to its icon and one letter), so there the
            search is this button, and the box opens across the whole bar. */}
          <button
            ref={searchToggleRef}
            className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${styles['search-toggle'] ?? ''}`}
            type="button"
            aria-label={t('app_shell.search')}
            aria-expanded={searchOpen}
            aria-controls={searchId}
            onClick={() => {
              setSearchOpen(true);
            }}
          >
            <Icon name="search" />
          </button>
          <form
            id={searchId}
            className={styles['search']}
            role="search"
            aria-label={t('app_shell.search')}
            data-open={searchOpen ? '' : undefined}
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const raw = data.get('q');
              const query = typeof raw === 'string' ? raw.trim() : '';
              if (query !== '') {
                setSearchOpen(false);
                navigate(`/search?q=${encodeURIComponent(query)}`);
              }
            }}
          >
            <Icon name="search" className={styles['search-icon']} size="1rem" />
            <input
              ref={searchRef}
              className={styles['search-input']}
              name="q"
              type="search"
              aria-label={t('app_shell.search')}
              aria-keyshortcuts="Control+K Meta+K /"
              placeholder={t('app_shell.search_2')}
              autoComplete="off"
              onKeyDown={(event) => {
                if (event.key === 'Escape' && searchOpen) {
                  closeSearch();
                }
              }}
            />
            <button
              className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${styles['search-close'] ?? ''}`}
              type="button"
              aria-label={t('app_shell.close_search')}
              onClick={closeSearch}
            >
              <Icon name="x" />
            </button>
          </form>
          <SearchScanButton />
          <nav className={styles['tools']} aria-label={t('account_menu.account_2')}>
            <Link
              className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${styles['settings-link'] ?? ''}`}
              href={SETTINGS_HREF}
              aria-label={t('app_shell.settings')}
              aria-current={isSettingsPath(location) ? 'page' : undefined}
            >
              <Icon name="settings" />
            </Link>
            {me === null ? null : (
              <AccountMenu user={me} onSignOut={onSignOut} signingOut={logout.isPending} />
            )}
          </nav>
        </header>
        <div className={styles['body']}>
          {hasSidebar && sidebarOpen ? (
            <aside className={styles['sidebar']} aria-label={t('app_shell.navigation')}>
              {sidebar}
            </aside>
          ) : null}
          {hasSidebar ? (
            <button
              className={styles['sidebar-toggle']}
              type="button"
              aria-label={sidebarOpen ? 'Hide the sidebar' : 'Show the sidebar'}
              aria-expanded={sidebarOpen}
              aria-keyshortcuts="Control+B Meta+B"
              data-open={sidebarOpen ? '' : undefined}
              onClick={toggleSidebar}
            >
              <Icon name={sidebarOpen ? 'chevron-left' : 'chevron-right'} size="1rem" />
            </button>
          ) : null}
          <main ref={mainRef} id={MAIN_ID} className={bar['main']} tabIndex={-1}>
            <div className={styles['content']}>{children}</div>
          </main>
        </div>
        <CommandPalette
          open={paletteOpen}
          onClose={() => {
            setPaletteOpen(false);
          }}
        />
        <ShortcutsOverlay
          open={shortcutsOpen}
          onClose={() => {
            setShortcutsOpen(false);
          }}
        />
      </div>
    </ShortcutsContext.Provider>
  );
}
