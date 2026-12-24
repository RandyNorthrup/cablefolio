// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The one inline script every page of the site carries, first thing in its
// <head>: it applies a theme the visitor chose on an earlier page before the
// first paint (so a dark choice never flashes light), and marks the page as
// scripted so the narrow-screen menu can fold away. It is a constant so the
// build can inline it and the Worker can put its SHA-256 in the CSP
// (`script-src 'sha256-…'`), with no 'unsafe-inline' anywhere.
//
// It reads the key the theme module stores the choice under
// (src/theme/theme.ts THEME_STORAGE_KEY, which the site's toggle reuses);
// site/src/documents.test.ts fails if the two ever name different keys.

export const THEME_BOOT_SCRIPT =
  "(function(){var d=document.documentElement;d.classList.add('js');try{var t=localStorage.getItem('project-map.theme');if(t==='light'||t==='dark'){d.dataset.theme=t}}catch(e){}})();";

/** The CSP source that allows exactly that script: `'sha256-<base64>'`. */
export async function themeBootHash(): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(THEME_BOOT_SCRIPT));
  let binary = '';
  for (const byte of new Uint8Array(digest)) {
    binary += String.fromCodePoint(byte);
  }
  return `'sha256-${btoa(binary)}'`;
}
