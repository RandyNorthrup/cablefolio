// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The deployment's name, wherever a person reads it in the app: the header,
// the sign-in card, every tab's title, About, the guide's frame. It is
// `vars.APP_NAME` in wrangler.jsonc, the one place a deployment sets it,
// written into the bundle when the app is built (scripts/vite-app-name.ts);
// the Worker reads the same var at run time, so the app and the API always
// name the same thing. A bundle built without that plugin has no name, and
// says so rather than showing a blank one.

const configured = import.meta.env.APP_NAME;
if (configured === undefined || configured === '') {
  throw new Error(
    'APP_NAME was not written in at build: scripts/vite-app-name.ts must be among the Vite plugins',
  );
}

export const APP_NAME: string = configured;
