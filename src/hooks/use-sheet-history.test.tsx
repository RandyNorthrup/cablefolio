// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Link, Route, Router, Switch, useLocation } from 'wouter';
import { Sheet } from '../components/Sheet.tsx';
import { SHEET_HISTORY_STATE } from '../constants.ts';
import { useSheetAwareLocation } from './use-sheet-history.ts';

// The real history API under jsdom: pushState is immediate, a traversal
// lands on a later task and fires popstate, as in a browser.

function Home() {
  const [open, setOpen] = useState(false);
  const [, navigate] = useLocation();
  return (
    <>
      <h1>Home</h1>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Open
      </button>
      <Link href="/next">Next</Link>
      <button
        type="button"
        onClick={() => {
          navigate('/next', { replace: true });
        }}
      >
        Replace
      </button>
      {open ? (
        <Sheet
          title="Panel"
          onClose={() => {
            setOpen(false);
          }}
        >
          <button
            type="button"
            onClick={() => {
              setOpen(false);
            }}
          >
            Done
          </button>
        </Sheet>
      ) : null}
    </>
  );
}

function renderApp() {
  render(
    <Router hook={useSheetAwareLocation}>
      <Switch>
        <Route path="/next">
          <h1>Next</h1>
        </Route>
        <Route component={Home} />
      </Switch>
    </Router>,
  );
}

/** Unmount, let a closed sheet's pop land, and start the next test at "/". */
afterEach(async () => {
  cleanup();
  await waitFor(() => {
    if (history.state !== null) {
      throw new Error('a sheet entry is still on the history stack');
    }
  });
  history.replaceState(null, '', '/');
});

describe('useSheetAwareLocation', () => {
  it('navigates at once when no sheet is involved', () => {
    renderApp();
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    expect(window.location.pathname).toBe('/next');
    expect(screen.getByRole('heading', { name: 'Next' })).toBeInTheDocument();
  });

  it("pops an open sheet's entry before leaving the page, so Back does not reopen it", async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(history.state).toEqual(SHEET_HISTORY_STATE);
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    // Not yet: the sheet's entry is still being popped.
    expect(window.location.pathname).toBe('/');
    expect(await screen.findByRole('heading', { name: 'Next' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/next');
    expect(history.state).toBeNull();
  });

  it('holds a navigation started right after a sheet closed until its pop has landed', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The pop is in flight; a tap now must not be undone by it.
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Next' })).toBeInTheDocument();
    await waitFor(() => {
      expect(history.state).toBeNull();
    });
    expect(window.location.pathname).toBe('/next');
  });

  it('lets a replace navigation from under an open sheet replace the page, not the sheet', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(await screen.findByRole('heading', { name: 'Next' })).toBeInTheDocument();
    expect(history.state).toBeNull();
    // Back from here leaves the page rather than landing on a leftover entry.
    history.back();
    await waitFor(() => {
      expect(window.location.pathname).not.toBe('/next');
    });
  });
});
