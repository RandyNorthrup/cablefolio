// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createContext } from 'react';

/**
 * Whether what is drawn here is inside a section already. A section inside a
 * section is a part of it — a quieter heading, no panel of its own, its add as a
 * plus (Section.tsx). A sheet is a page of its own, whatever opened it, so it
 * says false again (Sheet.tsx).
 */
export const InsideSection = createContext(false);
