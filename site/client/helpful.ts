// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// "Was this helpful?" on a help article: one press sends the article's path
// and yes or no to the site's Worker (POST /api/feedback), which stores just
// that — no cookie, no identifier, nothing about who answered. Shown only
// with the script, since it cannot work without one.

const THANKS = 'Thank you — that helps us improve this article.';
const FAILED = 'That did not send. You can tell us on the support page instead.';

export function startHelpful(root: Document = document, send: typeof fetch = fetch): void {
  for (const box of root.querySelectorAll<HTMLElement>('[data-helpful]')) {
    const path = box.dataset['helpful'] ?? '';
    const status = box.querySelector<HTMLElement>('.helpful-thanks');
    const buttons = [...box.querySelectorAll<HTMLButtonElement>('[data-helpful-answer]')];
    box.hidden = false;
    for (const button of buttons) {
      button.addEventListener('click', () => {
        for (const each of buttons) {
          each.disabled = true;
        }
        const helpful = button.dataset['helpfulAnswer'] === 'yes';
        void send('/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path, helpful }),
        })
          .then((response) => {
            if (status !== null) {
              status.textContent = response.ok ? THANKS : FAILED;
            }
          })
          .catch(() => {
            if (status !== null) {
              status.textContent = FAILED;
            }
          });
      });
    }
  }
}
