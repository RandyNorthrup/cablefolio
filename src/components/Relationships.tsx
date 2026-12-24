// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { SEARCH_QUERY_MIN_LENGTH } from '../../shared/constants.ts';
import {
  RELATIONSHIP_KINDS,
  RELATIONSHIP_KIND_LABELS,
  relationshipInputSchema,
  relationshipPhrase,
  type RelationshipEndpoint,
  type RelationshipKind,
  type RelationshipNodeType,
  type RelationshipView,
} from '../../shared/schemas/relationship.ts';
import {
  useAddRelationship,
  useRelationshipCandidates,
  useRelationships,
  useRemoveRelationship,
} from '../api/annotations.ts';
import { useClients } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import { SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useEntityForm } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';

interface EndpointProps {
  readonly type: RelationshipNodeType;
  readonly id: string;
}
const KINDS = RELATIONSHIP_KINDS.map((kind) => ({
  value: kind,
  label: RELATIONSHIP_KIND_LABELS[kind].forward,
}));

function RelationshipForm({ type, id, close }: EndpointProps & { readonly close: () => void }) {
  const clients = useClients();
  const [clientId, setClientId] = useState('');
  const [query, setQuery] = useState('');
  const [other, setOther] = useState<RelationshipEndpoint | null>(null);
  const [kind, setKind] = useState<RelationshipKind>('depends_on');
  const [note, setNote] = useState('');
  const searching = query.trim().length >= SEARCH_QUERY_MIN_LENGTH;
  const candidates = useRelationshipCandidates(type, id, query.trim(), searching, clientId);
  const mutation = useAddRelationship(type, id);
  const frame = useEntityForm(
    relationshipInputSchema,
    mutation,
    { kind, toType: other?.type ?? 'item', toId: other?.id ?? '', note },
    close,
  );
  return (
    <FormFrame {...frame} submitLabel={t('relationships.add_relationship')} onCancel={close}>
      <SelectField
        label={t('relationships.relationship')}
        value={kind}
        options={KINDS}
        onChange={(value) => {
          const chosen = RELATIONSHIP_KINDS.find((entry) => entry === value);
          if (chosen !== undefined) setKind(chosen);
        }}
      />
      <SelectField
        label={t('relationships.related_client')}
        value={clientId}
        onChange={(value) => {
          setClientId(value);
          setOther(null);
        }}
        options={[
          { value: '', label: 'This record’s client' },
          ...(clients.data?.clients ?? []).map((client) => ({
            value: client.id,
            label: client.name,
          })),
        ]}
      />
      <TextField
        label={t('relationships.find_related_record')}
        value={query}
        onChange={(value) => {
          setQuery(value);
          setOther(null);
        }}
        hint={t('relationships.search_nodes_records_articles_files')}
        error={frame.errors['toId']}
      />
      {searching ? (
        <QueryState
          query={candidates}
          what="related records"
          render={({ endpoints, truncated }) => (
            <>
              <SelectField
                label={t('relationships.related_record')}
                value={other === null ? '' : `${other.type}:${other.id}`}
                onChange={(value) => {
                  setOther(
                    endpoints.find((entry) => `${entry.type}:${entry.id}` === value) ?? null,
                  );
                }}
                options={[
                  { value: '', label: 'Choose a record' },
                  ...endpoints
                    .filter((entry) => entry.type !== type || entry.id !== id)
                    .map((entry) => ({
                      value: `${entry.type}:${entry.id}`,
                      label: `${entry.name} (${entry.type}) · ${entry.path.map((part) => part.name).join(' / ')}`,
                    })),
                ]}
              />
              {truncated ? <p>{t('relationships.more_records_match_narrow_the')}</p> : null}
            </>
          )}
        />
      ) : null}
      <TextField
        label={t('relationships.relationship_note')}
        value={note}
        onChange={setNote}
        error={frame.errors['note']}
        multiline
      />
    </FormFrame>
  );
}

export function Relationships({ type, id }: EndpointProps) {
  const query = useRelationships(type, id);
  const remove = useRemoveRelationship(type, id);
  const mayWrite = useMayWrite();
  const [removing, setRemoving] = useState<RelationshipView | null>(null);
  return (
    <Section
      title={t('relationships.relationships')}
      addLabel={t('relationships.add_relationship')}
      addForm={(close) => <RelationshipForm type={type} id={id} close={close} />}
    >
      <QueryState
        query={query}
        what="relationships"
        render={({ relationships }) =>
          relationships.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="link" size="1.5rem" />
              <p>{t('relationships.no_relationships_yet_link_a')}</p>
            </div>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('relationships.relationships')}>
              {relationships.map((entry) => (
                <li key={entry.id} className={surfaces['row']}>
                  <div className={surfaces['row-text']}>
                    {relationshipPhrase(entry.kind, entry.direction)}{' '}
                    <Link href={entry.other.href}>{entry.other.name}</Link> ({entry.other.type})
                    {entry.note === '' ? null : <p>{entry.note}</p>}
                  </div>
                  {/* A field seat links and unlinks nothing. */}
                  {mayWrite({
                    method: 'DELETE',
                    path: `/api/annotations/${type}/${id}/relationships/${entry.id}`,
                  }) ? (
                    <span className={surfaces['row-actions']}>
                      <RowAction
                        kind="remove"
                        label={`Remove relationship with ${entry.other.name}`}
                        onClick={() => {
                          setRemoving(entry);
                        }}
                      />
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        }
      />
      {removing === null ? null : (
        <RemoveSheet
          title={t('relationships.remove_relationship')}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>{t('relationships.remove_this_relationship_from_both')}</p>
        </RemoveSheet>
      )}
    </Section>
  );
}

/** Files, vault entries and records have row editors, so their two-way links open in the same sheet primitive. */
export function RelationshipButton({ type, id, name }: EndpointProps & { readonly name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <RowAction
        kind="relate"
        label={`Relationships for ${name}`}
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? (
        <Sheet
          title={`Relationships for ${name}`}
          onClose={() => {
            setOpen(false);
          }}
        >
          <Relationships type={type} id={id} />
        </Sheet>
      ) : null}
    </>
  );
}
