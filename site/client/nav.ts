// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The narrow-screen menu: with the script, the main navigation folds behind
// a Menu button (site/styles/site.css); without it, the links simply wrap
// under the brand. Escape closes an open menu and returns focus to the button.

export function startNavToggle(root: Document = document): void {
  const button = root.querySelector<HTMLButtonElement>('.nav-toggle');
  const nav = root.querySelector<HTMLElement>('#site-nav');
  if (button === null || nav === null) {
    return;
  }
  button.hidden = false;
  const set = (open: boolean) => {
    button.setAttribute('aria-expanded', String(open));
    nav.toggleAttribute('data-open', open);
  };
  button.addEventListener('click', () => {
    set(button.getAttribute('aria-expanded') !== 'true');
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && button.getAttribute('aria-expanded') === 'true') {
      set(false);
      button.focus();
    }
  });
}
