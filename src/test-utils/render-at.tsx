// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { createQueryClient } from '../App.tsx';
import type { ReactNode } from 'react';

// A page or table tested on its own, outside App's shell: a fresh query
// client and an in-memory location (search string and all), the two things
// App gives every page.

/** Mount `page` at `path`, as the router would show it there. */
export function renderAt(path: string, page: ReactNode): void {
  const memory = memoryLocation({ path });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Router hook={memory.hook} searchHook={memory.searchHook}>
        {page}
      </Router>
    </QueryClientProvider>,
  );
}
