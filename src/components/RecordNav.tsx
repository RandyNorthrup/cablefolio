// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode } from 'react';
import { t } from '../i18n/index.ts';
import { nodeHref, RECORD_SECTIONS, type RecordSection, sectionHref } from '../navigation.ts';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { type Tab, TabStrip } from './TabStrip.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

// A node's page is split into parts, each at an address of its own: this is the
// row of links between them, under the node's name, and the part that is open.

/** What each part is called; a node's files by what its kind keeps there (`sectionLabel`). */
const LABELS: Readonly<Record<Exclude<RecordSection, 'files'>, string>> = {
  devices: t('record_nav.devices'),
  plan: t('record_nav.floor_plan'),
  network: t('record_nav.network'),
  connections: t('record_nav.connections'),
  credentials: t('record_nav.credentials'),
  requests: t('record_nav.requests'),
  work: t('record_nav.work'),
  reports: t('record_nav.reports'),
  history: t('record_nav.history'),
};

/** The kinds that keep written documents and dated records beside their photos and files. */
const KEEPS_DOCUMENTS: ReadonlySet<NodeType> = new Set(['client', 'property']);

/** What a part of a node of `type` is called, on its tab and in the window's title. */
function sectionLabel(type: NodeType, section: RecordSection): string {
  if (section !== 'files') {
    return LABELS[section];
  }
  return KEEPS_DOCUMENTS.has(type) ? t('record_nav.documents') : t('record_nav.photos_and_files');
}

/** The window's title on a node's page: its name, after the part that is open. */
export function recordTitle(
  type: NodeType,
  name: string | undefined,
  section: RecordSection | undefined,
): string | undefined {
  return name === undefined || section === undefined
    ? name
    : `${sectionLabel(type, section)} · ${name}`;
}

interface RecordPartProps<S extends RecordSection> {
  readonly section: S | undefined;
  /** Each part, drawn only when it is the one open, so only it fetches. */
  readonly parts: Readonly<Record<S, () => ReactNode>>;
  readonly overview: ReactNode;
}

/**
 * The part of a node's page that is open. It is fenced off by itself, so one
 * that fails leaves the name above it and the way to the others standing.
 */
export function RecordPart<S extends RecordSection>({
  section,
  parts,
  overview,
}: RecordPartProps<S>) {
  return (
    <ErrorBoundary key={section ?? ''}>
      {section === undefined ? overview : parts[section]()}
    </ErrorBoundary>
  );
}

/** The parts of a node of `type`, its overview first. */
function tabsOf<T extends NodeType>(
  type: T,
  id: string,
  current: RecordSection<T> | undefined,
): readonly Tab[] {
  const sections: readonly RecordSection<T>[] = RECORD_SECTIONS[type];
  return [
    { href: nodeHref(type, id), label: t('record_nav.overview'), current: current === undefined },
    ...sections.map((section) => ({
      href: sectionHref(type, id, section),
      label: sectionLabel(type, section),
      current: section === current,
    })),
  ];
}

interface RecordNavProps<T extends NodeType> {
  readonly type: T;
  readonly id: string;
  /** The part being read; undefined on the overview. */
  readonly section: RecordSection<T> | undefined;
}

export function RecordNav<T extends NodeType>({ type, id, section }: RecordNavProps<T>) {
  return <TabStrip label={t('record_nav.parts_of_this_page')} tabs={tabsOf(type, id, section)} />;
}
