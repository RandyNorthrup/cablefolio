// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { client, signedInEmptyRoutes, signedInSession } from '../test-utils/fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Opens the avatar's account menu and answers its panel. */
async function openAccountMenu(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: /^Account: / }));
  return screen.getByRole('group', { name: 'Account' });
}

describe('AppShell', () => {
  it('signs out from the account menu and returns to the login page', async () => {
    let authenticated = true;
    const api = fakeApi({
      'GET /api/auth/session': () => ({
        status: HTTP_STATUS.OK,
        body: authenticated ? signedInSession : { authenticated: false, mail: false },
      }),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
      'POST /api/auth/logout': () => {
        authenticated = false;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    render(<App initialPath="/" />);
    // Sign out is no longer a button of its own on the bar.
    expect(
      within(await screen.findByRole('banner')).queryByRole('button', { name: 'Sign out' }),
    ).not.toBeInTheDocument();
    const menu = await openAccountMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByLabelText('Email or username')).toBeInTheDocument();
    expect(api.calls.some((call) => call.path === '/api/auth/logout')).toBe(true);
  });

  it('says so when a sign-out cannot reach the server, and stays signed in', async () => {
    fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
      // The browser could not send it at all: no signal.
      'POST /api/auth/logout': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    render(<App initialPath="/" />);
    const menu = await openAccountMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Sign out' }));
    expect(
      await screen.findByText('Could not reach the server. Check your connection and try again.'),
    ).toBeInTheDocument();
    // Not signed out on this device: the server never ended the session.
    expect(within(menu).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Email or username')).not.toBeInTheDocument();
  });

  it('names every icon-only header control with its own desktop words', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    const header = await screen.findByRole('banner');
    // A phone draws these as glyphs alone; each is named, and the name is the
    // word the desktop label shows rather than something else.
    for (const name of ['Scan a code', 'Views']) {
      expect(within(header).getByRole('button', { name })).toBeInTheDocument();
    }
    expect(within(header).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings',
    );
    // The views are links named by their own words: nothing stands in front of
    // them saying one word to a screen reader and another to the eye.
    const views = within(header).getByRole('navigation', { name: 'Views' });
    for (const [name, href] of [
      ['Resources', '/resources'],
      ['Racks', '/racks'],
      ['Stock', '/stock'],
      ['Property map', '/map'],
    ] as const) {
      const link = within(views).getByRole('link', { name });
      expect(link).toHaveAttribute('href', href);
      expect(link).not.toHaveAttribute('aria-label');
    }
    // The keyboard-shortcuts glyph left the bar; "?" and Settings › Help open the overlay.
    expect(
      within(header).queryByRole('button', { name: 'Keyboard shortcuts' }),
    ).not.toBeInTheDocument();
    // Every control in the header has a name at all.
    for (const control of [
      ...within(header).getAllByRole('button'),
      ...within(header).getAllByRole('link'),
    ]) {
      expect({
        control: control.outerHTML.slice(0, 60),
        named: control.textContent !== '' || control.getAttribute('aria-label') !== null,
      }).toEqual({ control: control.outerHTML.slice(0, 60), named: true });
    }
  });

  it('opens the views from one button on a phone and closes them on Escape', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    const header = await screen.findByRole('banner');
    const toggle = within(header).getByRole('button', { name: 'Views' });
    const list = within(header).getByRole('navigation', { name: 'Views' });
    expect(toggle).toHaveAttribute('aria-controls', list.id);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(list).toHaveAttribute('data-open');
    within(list).getByRole('link', { name: 'Stock' }).focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(list).not.toHaveAttribute('data-open');
    expect(toggle).toHaveFocus();
  });

  it('exposes the brand link and landmarks, and opens the account menu from the avatar', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    expect(await screen.findByRole('link', { name: APP_NAME })).toHaveAttribute('href', '/');
    expect(screen.getByRole('navigation', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Clients' })).toBeInTheDocument();
    // Settings is a page now, not a popover holding the theme.
    expect(screen.queryByRole('combobox', { name: 'Theme' })).not.toBeInTheDocument();
    const avatar = screen.getByRole('button', { name: /^Account: / });
    expect(avatar).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(avatar);
    expect(avatar).toHaveAttribute('aria-expanded', 'true');
    const menu = screen.getByRole('group', { name: 'Account' });
    expect(within(menu).getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile');
    expect(within(menu).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    // Escape from inside the menu closes it and gives the avatar the focus back.
    within(menu).getByRole('link', { name: 'Profile' }).focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Account' })).not.toBeInTheDocument();
    expect(avatar).toHaveFocus();
    // A press outside closes it; a press inside does not.
    fireEvent.click(avatar);
    fireEvent.pointerDown(screen.getByRole('link', { name: APP_NAME }));
    expect(screen.queryByRole('group', { name: 'Account' })).not.toBeInTheDocument();
    fireEvent.click(avatar);
    fireEvent.pointerDown(screen.getByRole('link', { name: 'Profile' }));
    expect(screen.getByRole('group', { name: 'Account' })).toBeInTheDocument();
  });

  it('lists every section in the Settings rail, the manager-only ones for the owner', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/settings" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    // The rail lists the sections instead of the client tree.
    const rail = within(screen.getByRole('complementary', { name: 'Navigation' })).getByRole(
      'navigation',
      { name: 'Settings' },
    );
    expect(screen.queryByRole('navigation', { name: 'Clients' })).not.toBeInTheDocument();
    for (const [name, href] of [
      ['Profile', '/profile'],
      ['Security', '/security'],
      ['Appearance', '/settings/appearance'],
      ['Naming scheme', '/naming'],
      ['Presets', '/presets'],
      ['Checklist templates', '/checklist-templates'],
      ['Accounts', '/users'],
      ['Report branding', '/report-settings'],
      ['API tokens', '/api-tokens'],
      ['API reference', '/api-reference'],
      ['Webhooks', '/webhooks'],
      ['Offline', '/offline'],
      ['Recycle bin', '/recycle-bin'],
    ] as const) {
      expect(within(rail).getByRole('link', { name })).toHaveAttribute('href', href);
    }
    expect(within(rail).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // The gear is marked current on every Settings page.
    expect(
      within(screen.getByRole('banner')).getByRole('link', { name: 'Settings' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the manager-only sections from a user', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user' },
      },
    });
    render(<App initialPath="/settings" />);
    const main = within(await screen.findByRole('main'));
    await main.findByRole('heading', { level: 1, name: 'Settings' });
    for (const name of ['Accounts', 'Webhooks', 'Report branding']) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
    // Everyone's own security and tokens are theirs to see.
    expect(main.getByRole('link', { name: /^Security/u })).toHaveAttribute('href', '/security');
    expect(main.getByRole('link', { name: /^API tokens/u })).toHaveAttribute('href', '/api-tokens');
  });

  it('hides and shows the sidebar, and remembers the choice', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [client] } },
    });
    render(<App initialPath="/" />);
    expect(await screen.findByRole('complementary', { name: 'Navigation' })).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Hide the sidebar' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.queryByRole('complementary', { name: 'Navigation' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show the sidebar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(localStorage.getItem('project-map.sidebar')).toBe('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Show the sidebar' }));
    expect(screen.getByRole('complementary', { name: 'Navigation' })).toBeInTheDocument();
    expect(localStorage.getItem('project-map.sidebar')).toBeNull();
  });

  it('starts with a skip link to the main landmark and names who is signed in', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    await screen.findByRole('heading', { level: 1, name: 'Clients' });
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveAttribute('href', '#main');
    const focusable = document.querySelectorAll<HTMLElement>('a[href], button, input');
    expect(focusable[0]).toBe(skip);
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1');
    // The avatar's button carries the name the eye reads beside the picture (WCAG 2.5.3).
    const avatar = screen.getByRole('button', { name: /^Account: / });
    expect(avatar).toHaveTextContent('Account: randy');
    expect(avatar.closest('[aria-hidden]')).toBeNull();
  });

  it('opens the shortcut overlay from Settings › Help', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/settings" />);
    const main = within(await screen.findByRole('main'));
    fireEvent.click(await main.findByRole('button', { name: /^Keyboard shortcuts/u }));
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });

  it('moves focus to the main landmark after a navigation', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [client] } },
      [`GET /api/clients/${client.id}`]: {
        status: HTTP_STATUS.OK,
        body: {
          client,
          properties: [],
          path: [{ type: 'client', id: client.id, name: client.name }],
        },
      },
    });
    const scrollTo = vi.spyOn(window, 'scrollTo');
    render(<App initialPath="/" />);
    const link = await within(await screen.findByRole('main')).findByRole('link', {
      name: /Acme Dental/u,
    });
    link.focus();
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(link);
    await waitFor(() => {
      expect(screen.getByRole('main')).toHaveFocus();
    });
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('puts the cursor in the search box on "/" outside a field', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [client] } },
    });
    render(<App initialPath="/" />);
    await within(await screen.findByRole('main')).findByRole('link', { name: /Acme Dental/u });
    const search = screen.getByRole('searchbox', { name: 'Search' });
    expect(search).not.toHaveFocus();
    fireEvent.keyDown(document.body, { key: '/', ctrlKey: true });
    expect(search).not.toHaveFocus();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(search).toHaveFocus();
    // Typing "/" into a field is just typing.
    const other = screen.getByRole('searchbox', {
      name: 'Find a client by name, tag, or person',
    });
    other.focus();
    fireEvent.keyDown(other, { key: '/' });
    expect(other).toHaveFocus();
  });

  it('on a phone, opens the search across the bar from its button and closes it back there', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/search?q=ap': { status: HTTP_STATUS.OK, body: { results: [], truncated: false } },
    });
    render(<App initialPath="/" />);
    const header = await screen.findByRole('banner');
    const toggle = within(header).getByRole('button', { name: 'Search' });
    const form = within(header).getByRole('search', { name: 'Search' });
    const box = within(header).getByRole('searchbox', { name: 'Search' });
    expect(toggle).toHaveAttribute('aria-controls', form.id);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(form).not.toHaveAttribute('data-open');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(form).toHaveAttribute('data-open');
    expect(box).toHaveFocus();

    // Escape, or the close button, folds it back and returns to the button.
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(form).not.toHaveAttribute('data-open');
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.click(within(form).getByRole('button', { name: 'Close search' }));
    expect(form).not.toHaveAttribute('data-open');
    expect(toggle).toHaveFocus();

    // A search sent from it goes to the results and folds the box away.
    fireEvent.click(toggle);
    fireEvent.change(box, { target: { value: 'ap' } });
    fireEvent.submit(form);
    expect(await screen.findByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument();
    expect(form).not.toHaveAttribute('data-open');
  });

  it('opens the command palette on Ctrl/Cmd+K, not the header box', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    await screen.findByRole('main');
    // Alt is held: not the command chord, so nothing opens.
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true, altKey: true });
    expect(screen.queryByRole('dialog', { name: 'Go to' })).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
  });

  it('opens the shortcut overlay on "?"', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/" />);
    await screen.findByRole('main');
    fireEvent.keyDown(document.body, { key: '?' });
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });
});
