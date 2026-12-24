// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  TAG_COLORS,
  tagInputSchema,
  tagPatchSchema,
  type Tag,
  type TagInput,
} from '../../shared/schemas/tag.ts';
import { useAddTag, useNodeTags, useRemoveTag, useTagColor } from '../api/annotations.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import * as Fields from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useEntityForm } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { TagChips } from './TagChips.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

const COLORS = TAG_COLORS.map((color) => ({
  value: color,
  label: color === '' ? 'No color' : color,
}));

function AddTag({
  type,
  id,
  close,
}: {
  readonly type: NodeType;
  readonly id: string;
  readonly close: () => void;
}) {
  const mutation = useAddTag(type, id);
  const [input, setInput] = useState<TagInput>({ name: '', color: '' });
  const frame = useEntityForm(tagInputSchema, mutation, input, close);
  return (
    <FormFrame {...frame} submitLabel={t('node_tags.add_tag')} onCancel={close}>
      <Fields.TextField
        label={t('node_tags.tag_name')}
        value={input.name}
        required
        error={frame.errors['name']}
        onChange={(name) => {
          setInput({ ...input, name });
        }}
      />
      <Fields.SelectField
        label={t('node_tags.color')}
        error={frame.errors['color']}
        value={input.color}
        options={COLORS}
        onChange={(color) => {
          const match = TAG_COLORS.find((entry) => entry === color);
          if (match !== undefined) setInput({ ...input, color: match });
        }}
        hint={t('node_tags.an_existing_tag_keeps_its')}
      />
    </FormFrame>
  );
}

function EditColor({
  type,
  id,
  tag,
  close,
}: {
  readonly type: NodeType;
  readonly id: string;
  readonly tag: Tag;
  readonly close: () => void;
}) {
  const mutation = useTagColor(type, id, tag.id);
  const [color, setColor] = useState(tag.color);
  const frame = useEntityForm(tagPatchSchema, mutation, { color }, close);
  return (
    <Sheet title={`Color for ${tag.name}`} onClose={close} initialFocus="first-field">
      <FormFrame {...frame} submitLabel={t('node_tags.save_color')} onCancel={close}>
        <Fields.SelectField
          label={t('node_tags.color')}
          error={frame.errors['color']}
          value={color}
          options={COLORS}
          onChange={(value) => {
            const match = TAG_COLORS.find((entry) => entry === value);
            if (match !== undefined) setColor(match);
          }}
          hint={t('node_tags.updates_this_tag_everywhere_within')}
        />
      </FormFrame>
    </Sheet>
  );
}

export function NodeTags({ type, id }: { readonly type: NodeType; readonly id: string }) {
  const query = useNodeTags(type, id);
  const remove = useRemoveTag(type, id);
  const mayWrite = useMayWrite();
  const [removing, setRemoving] = useState<Tag | null>(null);
  const [editing, setEditing] = useState<Tag | null>(null);
  // A tag's own route: its color is changed there and it is taken off there.
  const tagWrite = (tag: Tag, method: 'PATCH' | 'DELETE') =>
    mayWrite({ method, path: `/api/annotations/${type}/${id}/tags/${tag.id}` });
  return (
    <Section
      title={t('node_tags.tags')}
      addLabel={t('node_tags.add_tag')}
      addForm={(close) => <AddTag type={type} id={id} close={close} />}
    >
      <QueryState
        query={query}
        what="tags"
        render={({ tags }) =>
          tags.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="flag" size="1.5rem" />
              <p>{t('node_tags.no_tags_yet_add_a')}</p>
            </div>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('node_tags.tags')}>
              {tags.map((tag) => (
                <li className={surfaces['row']} key={tag.id}>
                  <TagChips tags={[tag]} />
                  {/* The tag's two actions are one strip at the row's
                      end, not spread across it a word apart. A field seat
                      changes no tag, so it has no strip. */}
                  {tagWrite(tag, 'PATCH') && tagWrite(tag, 'DELETE') ? (
                    <div className={surfaces['row-actions']}>
                      <RowAction
                        kind="edit"
                        label={`Change color of ${tag.name}`}
                        onClick={() => {
                          setEditing(tag);
                        }}
                      />
                      <RowAction
                        kind="remove"
                        label={`Remove tag ${tag.name}`}
                        onClick={() => {
                          setRemoving(tag);
                        }}
                      />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        }
      />
      {editing === null ? null : (
        <EditColor
          type={type}
          id={id}
          tag={editing}
          close={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={t('node_tags.remove_tag')}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>
            {t('checklist_steps.remove')} {removing.name} {t('node_tags.from_this_resource')}
          </p>
        </RemoveSheet>
      )}
    </Section>
  );
}
