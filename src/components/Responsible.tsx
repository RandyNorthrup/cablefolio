// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  responsibilityInputSchema,
  type ResponsiblePerson,
} from '../../shared/schemas/responsibility.ts';
import {
  useClearResponsible,
  useResponsible,
  useResponsibleChoices,
  useSetResponsible,
} from '../api/annotations.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import { SelectField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useEntityForm } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

function PersonForm({
  type,
  id,
  people,
  close,
}: {
  readonly type: NodeType;
  readonly id: string;
  readonly people: readonly ResponsiblePerson[];
  readonly close: () => void;
}) {
  const mutation = useSetResponsible(type, id);
  const [choice, setChoice] = useState('');
  const person = people.find((entry) => `${entry.kind}:${entry.id}` === choice);
  const frame = useEntityForm(
    responsibilityInputSchema,
    mutation,
    { kind: person?.kind ?? 'contact', id: person?.id ?? '' },
    close,
  );
  return (
    <FormFrame {...frame} submitLabel={t('responsible.save_responsible_person')} onCancel={close}>
      <SelectField
        label={t('responsible.responsible_person')}
        value={choice}
        error={frame.errors['id']}
        onChange={setChoice}
        options={[
          { value: '', label: 'Choose a contact or account' },
          ...people.map((entry) => ({
            value: `${entry.kind}:${entry.id}`,
            label: `${entry.name} (${entry.kind})`,
          })),
        ]}
        hint={t('responsible.contacts_belong_to_this_client')}
      />
      {people.length === 0 ? <p>{t('responsible.add_a_contact_on_this')}</p> : null}
    </FormFrame>
  );
}

function ResponsibleForm({
  type,
  id,
  close,
}: {
  readonly type: NodeType;
  readonly id: string;
  readonly close: () => void;
}) {
  const choices = useResponsibleChoices(type, id);
  return (
    <QueryState
      query={choices}
      what="responsible people"
      render={({ people }) => <PersonForm type={type} id={id} close={close} people={people} />}
    />
  );
}

export function Responsible({ type, id }: { readonly type: NodeType; readonly id: string }) {
  const query = useResponsible(type, id);
  const clear = useClearResponsible(type, id);
  // A field seat assigns and clears nothing.
  const mayWrite = useMayWrite();
  const clears = mayWrite({
    method: 'DELETE',
    path: `/api/annotations/${type}/${id}/responsible`,
  });
  const [clearing, setClearing] = useState(false);
  return (
    <Section
      title={t('responsible.responsible_person')}
      addLabel={t('responsible.assign_responsibility')}
      addForm={(close) => <ResponsibleForm type={type} id={id} close={close} />}
    >
      <QueryState
        query={query}
        what="responsibility"
        render={({ responsible }) =>
          responsible === null ? (
            // The one empty state, as Contacts, Tags, and the rest of the aside
            // draw it.
            <div className={surfaces['empty']}>
              <Icon name="user" size="1.5rem" />
              <p>{t('responsible.no_responsible_person_assigned')}</p>
            </div>
          ) : (
            // A list of one, so it is drawn as the tags and the relationships
            // beside it are.
            <ul className={surfaces['rows']} aria-label={t('responsible.responsible_person')}>
              <li className={surfaces['row']}>
                <span className={surfaces['row-text']}>
                  {responsible.name} ({responsible.kind})
                </span>
                {clears ? (
                  <span className={surfaces['row-actions']}>
                    <RowAction
                      kind="remove"
                      label={t('responsible.clear_responsibility')}
                      onClick={() => {
                        setClearing(true);
                      }}
                    />
                  </span>
                ) : null}
              </li>
            </ul>
          )
        }
      />
      {clearing ? (
        <RemoveSheet
          title={t('responsible.clear_responsibility_2')}
          verb="Clear"
          pendingLabel="Clearing…"
          id={id}
          mutation={clear}
          onClose={() => {
            setClearing(false);
          }}
        >
          <p>{t('responsible.this_resource_will_have_no')}</p>
        </RemoveSheet>
      ) : null}
    </Section>
  );
}
