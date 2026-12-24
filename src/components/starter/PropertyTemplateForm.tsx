// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useLocation } from 'wouter';
import * as z from 'zod/mini';
import { midSentence } from '../../../shared/mid-sentence.ts';
import {
  checklistEntryOf,
  deviceSetOf,
  PROPERTY_TEMPLATES,
  type PropertyTemplateKey,
} from '../../../shared/starter-templates.ts';
import { usePropertyFromTemplate } from '../../api/starter.ts';
import { t } from '../../i18n/index.ts';
import { nodeHref } from '../../navigation.ts';
import { TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useSubmit } from '../form/use-submit.ts';
import { SegmentedControl } from '../SegmentedControl.tsx';
import styles from './starter.module.css';

// A new property from a property template: pick the kind of site and name it;
// the Worker makes the property with its rooms, a rack with the standard
// devices, the VLAN table, and a checklist, and the property opens, ready for
// its address and the facts recorded on site. It is the fastest way from
// nothing to a documented site, so the guided path on the Clients page points
// here.

const nameSchema = z.object({ name: z.string().check(z.trim(), z.minLength(1, 'Required')) });

interface Props {
  readonly clientId: string;
  readonly onDone: () => void;
  /** The template the form opens on. */
  readonly initial?: PropertyTemplateKey | undefined;
}

export function PropertyTemplateForm({ clientId, onDone, initial = 'small-office' }: Props) {
  const [key, setKey] = useState<PropertyTemplateKey>(initial);
  const [name, setName] = useState('');
  const [, navigate] = useLocation();
  const create = usePropertyFromTemplate(clientId);
  const template = PROPERTY_TEMPLATES.find((entry) => entry.key === key);
  const sender = useSubmit(nameSchema, {
    isPending: create.isPending,
    mutate: (input: { name: string }, options) => {
      create.mutate(
        {
          template: key,
          property: {
            name: input.name,
            kind: template?.kind ?? 'business',
            addressLine1: '',
            addressLine2: '',
            city: '',
            region: '',
            postalCode: '',
          },
        },
        {
          onSuccess: (made) => {
            options?.onSuccess?.();
            navigate(nodeHref('property', made.property.id));
          },
          onError: (error) => options?.onError?.(error),
        },
      );
    },
  });
  return (
    <FormFrame
      errors={sender.errors}
      pending={sender.pending}
      dirty={name !== ''}
      submitLabel={t('property_template_form.create_property')}
      onCancel={onDone}
      onSubmit={() => {
        sender.submit({ name }, onDone);
      }}
    >
      <SegmentedControl
        label={t('checklist_form.template')}
        value={key}
        onChange={setKey}
        options={PROPERTY_TEMPLATES.map((entry) => ({ value: entry.key, label: entry.name }))}
      />
      {template === undefined ? null : (
        <p className={styles['muted']}>
          {template.rooms.map((room) => room.name).join(', ')}; {template.rack.name} (
          {template.rack.units}
          {t('property_template_form.u_with_the')}{' '}
          {midSentence(deviceSetOf(template.rack.deviceSet).name)}
          {t('property_template_form.vlans')} {template.vlans.map((vlan) => vlan.tag).join(', ')}
          {t('property_template_form.the')} {checklistEntryOf(template.checklist).name}{' '}
          {t('property_template_form.checklist')}
        </p>
      )}
      <TextField
        label={t('property_form.property_name')}
        value={name}
        onChange={setName}
        error={sender.errors['name']}
        hint={t('property_template_form.the_address_and_access_notes')}
        required
      />
    </FormFrame>
  );
}
