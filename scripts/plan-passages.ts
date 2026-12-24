// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The guide says two kinds of thing: what the app does, which is true of
// every installation, and what the paid service's plans include, which is
// not. The second kind sits between `<!--plans-->` and `<!--/plans-->`, in a
// line or around whole sections, and is left out where no plans are
// configured, so a self-hosted installation's guide never offers a trial or
// quotes a support target it does not have. A page that is nothing but plans
// comes out empty, and is left out whole (scripts/vite-markdown.ts).

const PASSAGE = /<!--plans-->(?<words>[\s\S]*?)<!--\/plans-->/gu;
const STRAY_MARKER = /<!--\/?plans-->/u;

/** A document with its passages about plans kept (their markers gone) or left out. */
export function planPassages(source: string, keep: boolean): string {
  const text = source.replaceAll(PASSAGE, keep ? '$<words>' : '');
  if (STRAY_MARKER.test(text)) {
    throw new Error('A <!--plans--> passage is opened or closed without its other half');
  }
  return text.trimStart();
}
