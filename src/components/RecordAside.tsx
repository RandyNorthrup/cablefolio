// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import { NodeTags } from './NodeTags.tsx';
import { NotesLog } from './NotesLog.tsx';
import { Relationships } from './Relationships.tsx';
import { Responsible } from './Responsible.tsx';
import { Section } from './Section.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

/**
 * What stands beside the overview of every node: who looks after it, how it is
 * labeled, and what it depends on, as one section of three parts; then its
 * notes. Photos, files, and the history have parts of the page of their own.
 */
export function RecordAside({ type, id }: { readonly type: NodeType; readonly id: string }) {
  return (
    <>
      <Section title={t('record_aside.about')}>
        <Responsible type={type} id={id} />
        <NodeTags type={type} id={id} />
        <Relationships type={type} id={id} />
      </Section>
      <Section title={t('notes_log.notes_2')}>
        <NotesLog nodeType={type} nodeId={id} />
      </Section>
    </>
  );
}
