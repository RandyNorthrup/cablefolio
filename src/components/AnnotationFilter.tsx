// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useState } from 'react';
import { useAnnotationIndex } from '../api/annotations.ts';
import { t } from '../i18n/index.ts';
import styles from './AnnotationFilter.module.css';
import { Icon } from './Icon.tsx';
import { StatusMessage } from './StatusMessage.tsx';
import { TagChips } from './TagChips.tsx';
import { Toolbar, ToolbarSearch } from './Toolbar.tsx';
import type { NodeAnnotation } from '../../shared/schemas/annotations.ts';

/**
 * One canonical filter used by node lists, client tables, and location cards:
 * one box, whose every word has to be somewhere in a row's name, its tags, or
 * the name of the person responsible for it. Three boxes for the three asked
 * the reader to know which one their word belonged in.
 */
export function useAnnotationFilter() {
  const query = useAnnotationIndex();
  const [text, setText] = useState('');
  const nodes = new Map((query.data?.nodes ?? []).map((entry) => [entry.id, entry]));
  const words = text.toLowerCase().split(/\s+/u).filter(Boolean);
  const accepts = (id: string, name: string): boolean => {
    const node = nodes.get(id);
    const about = [
      name,
      ...(node?.tags ?? []).map((tag) => tag.name),
      node?.responsible?.name ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return words.every((word) => about.includes(word));
  };
  return { query, nodes, text, setText, accepts };
}

interface AnnotationFilterProps {
  readonly filter: ReturnType<typeof useAnnotationFilter>;
  /** Further ways to narrow the list, beside the box. */
  readonly children?: ReactNode;
  /** How the list is seen (its view picker, Show archived), at the row's end. */
  readonly tools?: ReactNode;
  /** The toolbar's spoken name; "Filters" unless the list says otherwise. */
  readonly label?: string | undefined;
  /** What the box finds, as its name and its placeholder. */
  readonly find?: string | undefined;
}

/**
 * The toolbar above every list: what narrows it at the start of the row, how
 * it is seen at the end.
 */
export function AnnotationFilter({
  filter,
  children,
  tools,
  label = 'Filters',
  find = t('annotation_filter.find'),
}: AnnotationFilterProps) {
  return (
    <>
      <Toolbar label={label} end={tools}>
        <ToolbarSearch label={find} value={filter.text} onChange={filter.setText} />
        {children}
      </Toolbar>
      {filter.query.isError ? (
        <StatusMessage tone="error">
          {t('annotation_filter.tags_and_responsible_people_could')} {filter.query.error.message}
        </StatusMessage>
      ) : null}
      {filter.query.isPending && filter.text !== '' ? (
        <p role="status">{t('annotation_filter.loading_tags_and_responsible_people')}</p>
      ) : null}
    </>
  );
}

/** A node's tags alone, for a column of their own on a wide table. */
export function AnnotationTags({ node }: { readonly node: NodeAnnotation | undefined }) {
  return node === undefined || node.tags.length === 0 ? null : <TagChips tags={node.tags} />;
}

/** The person answerable for a node, alone, for a column of their own. */
export function AnnotationResponsible({ node }: { readonly node: NodeAnnotation | undefined }) {
  const responsible = node?.responsible ?? null;
  return responsible === null ? null : <span>{responsible.name}</span>;
}

/**
 * Both facts together, for a row that has no columns to put them in: a line
 * of their own under the name, small and muted, the chips and the person
 * spaced apart. They used to run on straight after the name as bare inline
 * text, so the chip sat hard against the name and "Responsible:" against the
 * chip at every width. Nothing at all when the node has neither.
 */
export function AnnotationFacts({ node }: { readonly node: NodeAnnotation | undefined }) {
  if (node === undefined || (node.tags.length === 0 && node.responsible === null)) {
    return null;
  }
  return (
    <span className={styles['facts']}>
      <AnnotationTags node={node} />
      {node.responsible === null ? null : (
        <span className={styles['responsible']}>
          <Icon name="user" size="0.9rem" />
          {t('annotation_filter.responsible')} {node.responsible.name}
        </span>
      )}
    </span>
  );
}
