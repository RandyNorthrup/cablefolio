// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import { Attachments } from './Attachments.tsx';
import { History } from './History.tsx';
import { Columns } from './PageLayout.tsx';
import { PhotoGallery } from './PhotoGallery.tsx';
import { Section } from './Section.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

// The two parts a room, a rack, a device, and a cable run all have, drawn the
// same on each.

interface RecordPartsProps {
  readonly type: NodeType;
  readonly id: string;
}

/** A node's photos beside its files. */
export function RecordFiles({ type, id }: RecordPartsProps) {
  return (
    <Columns
      first={
        <Section title={t('photo_gallery.photos_2')}>
          <PhotoGallery nodeType={type} nodeId={id} />
        </Section>
      }
      second={
        <Section title={t('attachments.files_2')}>
          <Attachments nodeType={type} nodeId={id} />
        </Section>
      }
    />
  );
}

/** Every change made to a node, newest first. */
export function RecordHistory({ type, id }: RecordPartsProps) {
  return (
    <Section title={t('topology_peek.history')}>
      <History scope={{ type, id }} />
    </Section>
  );
}
