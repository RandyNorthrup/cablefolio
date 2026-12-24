// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { type Contact, type ContactNodeType } from '../../shared/schemas/contact.ts';
import { useAddContact, useContacts, useDeleteContact, useUpdateContact } from '../api/contacts.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { nodeSegment } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import styles from './Contacts.module.css';
import { ContactForm } from './forms/ContactForm.tsx';
import { Icon } from './Icon.tsx';
import { EditRemove } from './RowAction.tsx';
import { SectionAction } from './Section.tsx';
import { Sheet } from './Sheet.tsx';

// Who to call about a client or a property: one row per contact with the phone
// as a call link and the email as a mail link, the preferred one first with a
// star. Add and edit open the contact form in a sheet; remove asks first.
// Anyone signed in may keep the list but a field seat, which reads it.

interface ContactsProps {
  readonly nodeType: ContactNodeType;
  readonly nodeId: string;
}

/** One contact's name, role, and the ways to reach them: the row here and on the portal. */
export function ContactFacts({ contact }: { readonly contact: Contact }) {
  return (
    <div className={styles['who']}>
      <span className={styles['person']}>
        <span className={styles['name']}>
          {contact.name}
          {contact.preferred ? (
            <>
              <Icon name="star" className={styles['star']} size="1rem" />
              <span className={surfaces['visually-hidden']}> {t('contacts.preferred')}</span>
            </>
          ) : null}
        </span>
        {contact.role === '' ? null : <span className={styles['role']}>{contact.role}</span>}
      </span>
      <span className={styles['reach']}>
        {contact.phone === '' ? null : (
          <a className={styles['link']} href={`tel:${contact.phone.replaceAll(/\s+/gu, '')}`}>
            <Icon name="phone" size="1rem" />
            {contact.phone}
          </a>
        )}
        {contact.email === '' ? null : (
          <a className={styles['link']} href={`mailto:${contact.email}`}>
            <Icon name="mail" size="1rem" />
            {contact.email}
          </a>
        )}
      </span>
    </div>
  );
}

function Row({
  contact,
  onEdit,
  onRemove,
}: {
  readonly contact: Contact;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const mayWrite = useMayWrite();
  const path = `/api/contacts/${contact.id}`;
  return (
    <li className={surfaces['row']}>
      <ContactFacts contact={contact} />
      {mayWrite({ method: 'PATCH', path }) && mayWrite({ method: 'DELETE', path }) ? (
        <span className={surfaces['row-actions']}>
          <EditRemove subject={contact.name} onEdit={onEdit} onRemove={onRemove} />
        </span>
      ) : null}
    </li>
  );
}

/** The edit sheet for one contact; its own component so the update hook is keyed to that contact. */
function EditContact({
  contact,
  onClose,
}: {
  readonly contact: Contact;
  readonly onClose: () => void;
}) {
  const update = useUpdateContact(contact.id);
  return (
    <Sheet title={t('contacts.edit_contact')} onClose={onClose} initialFocus="first-field">
      <ContactForm
        initial={{
          name: contact.name,
          role: contact.role,
          phone: contact.phone,
          email: contact.email,
          preferred: contact.preferred,
        }}
        mutation={update}
        submitLabel={t('contacts.save_contact')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

export function Contacts({ nodeType, nodeId }: ContactsProps) {
  const contacts = useContacts(nodeType, nodeId);
  const add = useAddContact(nodeType, nodeId);
  const remove = useDeleteContact();
  const mayWrite = useMayWrite();
  const adds = mayWrite({
    method: 'POST',
    path: `/api/${nodeSegment(nodeType)}/${nodeId}/contacts`,
  });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);
  const [removing, setRemoving] = useState<Contact | null>(null);
  const keep = () => {
    setRemoving(null);
  };
  return (
    <div className={styles['contacts']}>
      <QueryState
        query={contacts}
        what="contacts"
        render={({ contacts: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="user" size="1.5rem" />
              <p>
                {t('contacts.no_contacts_yet_add_who')} {nodeType}.
              </p>
            </div>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('contacts.contacts')}>
              {list.map((contact) => (
                <Row
                  key={contact.id}
                  contact={contact}
                  onEdit={() => {
                    setEditing(contact);
                  }}
                  onRemove={() => {
                    setRemoving(contact);
                  }}
                />
              ))}
            </ul>
          )
        }
      />
      {adds ? (
        <SectionAction>
          <button
            className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              setAdding(true);
            }}
          >
            <Icon name="plus" />
            {t('contacts.add_contact')}
          </button>
        </SectionAction>
      ) : null}
      {adding ? (
        <Sheet
          title={t('contacts.add_contact')}
          onClose={() => {
            setAdding(false);
          }}
          initialFocus="first-field"
        >
          <ContactForm
            mutation={add}
            submitLabel={t('contacts.add_contact')}
            onSaved={() => {
              setAdding(false);
            }}
            onCancel={() => {
              setAdding(false);
            }}
          />
        </Sheet>
      ) : null}
      {editing === null ? null : (
        <EditContact
          contact={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <ConfirmSheet
          title={t('contacts.remove_contact')}
          confirmLabel={remove.isPending ? 'Removing…' : 'Remove'}
          disabled={remove.isPending}
          error={remove.error?.message}
          onConfirm={() => {
            remove.mutate(removing.id, { onSuccess: keep });
          }}
          onClose={keep}
        >
          <p>
            <strong>{removing.name}</strong> {t('contacts.will_no_longer_be_listed')} {nodeType}.
          </p>
        </ConfirmSheet>
      )}
    </div>
  );
}
