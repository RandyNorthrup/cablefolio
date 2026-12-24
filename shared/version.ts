// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { version } from '../package.json' with { type: 'json' };

// The one version number, read from package.json at build time so the
// health reply, the Worker's logs, and the app's About line all name the
// release that is actually running.
export const APP_VERSION: string = version;
