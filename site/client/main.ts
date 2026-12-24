// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { startForms } from './forms.ts';
import { startHelpful } from './helpful.ts';
import { startNavToggle } from './nav.ts';
import { startSearch } from './search.ts';
import { startThemeToggle } from './theme.ts';

// The public website's one script (site/scripts/build.ts bundles it). Every
// page reads in full without it; it adds the theme button, the folding menu,
// the two forms, "Was this helpful?", and the help search.

startThemeToggle();
startNavToggle();
startForms();
startHelpful();
void startSearch();
