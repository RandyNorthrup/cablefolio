// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Registers the jest-dom matchers (toBeInTheDocument, toHaveAccessibleName…)
// on Vitest's expect for the `client` project, and unmounts rendered trees
// after each test. Testing Library only auto-cleans when Vitest globals are
// enabled, which this project deliberately does not do.
import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// findBy*/waitFor default to 1 s, which a page render exceeds when every
// test file runs in parallel under coverage instrumentation (and on slower
// CI runners); a starved worker has been seen to need more than 5 s. The
// wait is a ceiling, not a delay: passing tests stay fast, and the per-test
// timeout (30 s, vitest.config.ts) still bounds a real hang.
const ASYNC_TIMEOUT_MS = 20_000;
configure({ asyncUtilTimeout: ASYNC_TIMEOUT_MS });

// jsdom has no layout, so it logs "not implemented" for scrollTo instead of
// scrolling; the shell scrolls to the top after every navigation. A no-op
// keeps that out of the test output, and a test can spy on it.
window.scrollTo = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

afterEach(() => {
  cleanup();
});

// jsdom answers media queries for a window 1024 pixels wide, which would draw
// the tablet layout in every test. Without matchMedia each query reads false,
// the phone layout; stubWideViewport (test-utils/viewport.ts) asks for the other.
Reflect.deleteProperty(globalThis, 'matchMedia');
