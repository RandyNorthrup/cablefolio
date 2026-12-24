// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useLocation } from 'wouter';
import * as z from 'zod/mini';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { isPortalAccount } from '../../shared/roles.ts';
import { checklistTemplateInputSchema } from '../../shared/schemas/checklist.ts';
import { isArchived } from '../../shared/schemas/client.ts';
import {
  CHECKLIST_GALLERY,
  type ChecklistGalleryEntry,
  checklistEntryOf,
  DEVICE_SETS,
  type DeviceSet,
  deviceSetOf,
  deviceSetUnits,
  PROPERTY_TEMPLATES,
  type PropertyTemplate,
  WORK_ORDER_TEMPLATES,
} from '../../shared/starter-templates.ts';
import { useChecklistTemplates, useCreateChecklistTemplate } from '../api/checklist-templates.ts';
import { useClients } from '../api/hooks.ts';
import { useFirstRun, usePropertyFromTemplate } from '../api/starter.ts';
import { useManages, useMayWrite, useSession } from '../auth/session.ts';
import { SelectField, TextField } from '../components/form/fields.tsx';
import { FormFrame } from '../components/form/FormFrame.tsx';
import { useSubmit } from '../components/form/use-submit.ts';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { LockedAction, PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { SampleClient } from '../components/starter/GetStarted.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { QueryState } from './query-state.tsx';
import styles from './TemplatesPage.module.css';
import type { PropertyFromTemplateInput } from '../../shared/schemas/starter.ts';

// The template gallery (shared/starter-templates.ts): ready-made starting
// points instead of a blank page, and the sample client a manager adds to look
// around and removes in one action. A property template becomes a new property
// on a client here; a checklist template is copied into the account's own
// templates here, where the plan has checklist templates (the copy is drawn
// locked with the plan that has them otherwise); a device set is added from a
// rack's page and a work-order template from a property's work orders, where
// the rack or the room they need is to hand. Each card says exactly what it
// makes, and none of them invents a make, a model, an address, or a subnet.

const propertyNameSchema = z.object({
  clientId: z.string().check(z.minLength(1, 'Pick a client')),
  name: z.string().check(z.trim(), z.minLength(1, 'Required')),
});

/** A property template's request, once a client and a name are chosen. */
interface UseTemplateValues {
  readonly clientId: string;
  readonly name: string;
}

function UsePropertyTemplate({
  template,
  onClose,
}: {
  readonly template: PropertyTemplate;
  readonly onClose: () => void;
}) {
  const clients = useClients();
  const live = (clients.data?.clients ?? []).filter((client) => !isArchived(client));
  const [clientId, setClientId] = useState('');
  const [name, setName] = useState('');
  const [, navigate] = useLocation();
  const chosen = clientId === '' ? (live[0]?.id ?? '') : clientId;
  const create = usePropertyFromTemplate(chosen);
  const sender = useSubmit(propertyNameSchema, {
    isPending: create.isPending,
    mutate: (values: UseTemplateValues, options) => {
      const input: PropertyFromTemplateInput = {
        template: template.key,
        property: {
          name: values.name,
          kind: template.kind,
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      };
      create.mutate(input, {
        onSuccess: (made) => {
          options?.onSuccess?.();
          navigate(`/properties/${made.property.id}`);
        },
        onError: (error) => options?.onError?.(error),
      });
    },
  });
  return (
    <Sheet
      title={`New property from ${template.name}`}
      onClose={onClose}
      initialFocus="first-field"
    >
      {live.length === 0 ? (
        <p className={styles['muted']}>{t('templates_page.add_a_client_first_a')}</p>
      ) : (
        <FormFrame
          errors={sender.errors}
          pending={sender.pending}
          dirty={name !== ''}
          submitLabel={t('property_template_form.create_property')}
          onCancel={onClose}
          onSubmit={() => {
            sender.submit({ clientId: chosen, name }, onClose);
          }}
        >
          <SelectField
            label={t('map_page.client')}
            value={chosen}
            onChange={setClientId}
            error={sender.errors['clientId']}
            options={live.map((client) => ({ value: client.id, label: client.name }))}
          />
          <TextField
            label={t('property_form.property_name')}
            value={name}
            onChange={setName}
            error={sender.errors['name']}
            hint={t('templates_page.add_the_address_and_access')}
            required
          />
          <p className={styles['muted']}>
            {t('drop_batch_form.makes')} {template.rooms.length} {t('templates_page.rooms')}{' '}
            {template.rack.name} ({template.rack.units}
            {t('property_template_form.u_with_the')}{' '}
            {midSentence(deviceSetOf(template.rack.deviceSet).name)}, {template.vlans.length}{' '}
            {t('templates_page.vlans_and_the')} {checklistEntryOf(template.checklist).name}{' '}
            {t('property_template_form.checklist')}
          </p>
        </FormFrame>
      )}
    </Sheet>
  );
}

/** A card's list of what it holds: up to `limit` lines, then how many more. */
function Contents({ lines, limit }: { readonly lines: readonly string[]; readonly limit: number }) {
  const more = lines.length - limit;
  return (
    <ul className={styles['contents']}>
      {lines.slice(0, limit).map((line) => (
        <li key={line}>{line}</li>
      ))}
      {more > 0 ? (
        <li className={styles['muted']}>
          {t('completeness.and')} {more} {t('completeness.more')}
        </li>
      ) : null}
    </ul>
  );
}

function deviceLines(set: DeviceSet): string[] {
  return set.devices.map((device) => {
    const size = device.units === null ? '' : ` · ${String(device.units)}U`;
    return `${device.name} — ${ITEM_TYPE_DEFINITIONS[device.type].label}${size}`;
  });
}

function PropertyCard({
  template,
  canUse,
  onUse,
}: {
  readonly template: PropertyTemplate;
  readonly canUse: boolean;
  readonly onUse: () => void;
}) {
  const set = deviceSetOf(template.rack.deviceSet);
  return (
    <li className={styles['card']}>
      <h3 className={styles['title']}>
        <Icon name={template.kind === 'residential' ? 'home' : 'building'} size="1.125rem" />
        {template.name}
      </h3>
      <p className={styles['description']}>{template.description}</p>
      <dl className={styles['facts']}>
        <dt>{t('property_page.rooms')}</dt>
        <dd>{template.rooms.map((room) => room.name).join(', ')}</dd>
        <dt>{t('templates_page.rack')}</dt>
        <dd>
          {template.rack.name}, {template.rack.units}
          {t('templates_page.u_in')} {template.rack.room}: {set.devices.length}{' '}
          {t('location_cards.devices')}
        </dd>
        <dt>{t('vlans.vlans')}</dt>
        <dd>{template.vlans.map((vlan) => `${String(vlan.tag)} ${vlan.name}`).join(', ')}</dd>
        <dt>{t('plan_editor.checklist')}</dt>
        <dd>{checklistEntryOf(template.checklist).name}</dd>
      </dl>
      {canUse ? (
        <button className={buttons['accent']} type="button" onClick={onUse}>
          <Icon name="plus" size="1rem" />
          {t('templates_page.use_for_a_new_property')}
        </button>
      ) : null}
    </li>
  );
}

function ChecklistCard({
  entry,
  added,
  canAdd,
  locked,
}: {
  readonly entry: ChecklistGalleryEntry;
  readonly added: boolean;
  readonly canAdd: boolean;
  /** A manager whose plan lacks `checklist_templates`: the copy is drawn locked with the plan. */
  readonly locked: boolean;
}) {
  const create = useCreateChecklistTemplate();
  return (
    <li className={styles['card']}>
      <h3 className={styles['title']}>
        <Icon name="file-text" size="1.125rem" />
        {entry.name}
      </h3>
      <p className={styles['description']}>{entry.description}</p>
      <Contents lines={entry.steps.map((step) => step.text)} limit={5} />
      {added ? (
        <p className={styles['added']}>
          <Icon name="check" size="1rem" />
          {t('templates_page.in_your_checklist_templates')}
        </p>
      ) : canAdd ? (
        <button
          className={buttons['secondary']}
          type="button"
          disabled={create.isPending}
          onClick={() => {
            create.mutate(
              z.parse(checklistTemplateInputSchema, { name: entry.name, steps: entry.steps }),
            );
          }}
        >
          <Icon name="plus" size="1rem" />
          {t('templates_page.add_to_your_checklist_templates')}
        </button>
      ) : locked ? (
        <LockedAction
          label={t('templates_page.add_to_your_checklist_templates')}
          feature="checklist_templates"
          look="tool"
        />
      ) : null}
    </li>
  );
}

export function TemplatesPage() {
  useDocumentTitle('Template gallery');
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  const scoped = (session.data?.clientScope ?? null) !== null;
  // A property from a template is a new property, which a field seat does not
  // add.
  const mayWrite = useMayWrite();
  const canUse =
    role !== undefined &&
    !isPortalAccount(role) &&
    !scoped &&
    mayWrite({ method: 'POST', path: '/api/clients/:id/properties/from-template' });
  const manages = useManages();
  // Copying a gallery checklist into the templates is writing one, so it needs
  // their plan feature; the rest of the gallery is every plan's.
  const templatePlan = usePlanFeature('checklist_templates');
  const copies = manages && templatePlan.included;
  const copyLocked = manages && !templatePlan.included;
  const templates = useChecklistTemplates();
  const owned = new Set(
    (templates.data?.templates ?? []).map((template) => template.name.toLowerCase()),
  );
  const [using, setUsing] = useState<PropertyTemplate | null>(null);
  const firstRun = useFirstRun(manages);
  return (
    <>
      <PageHeader
        title={t('templates_page.template_gallery')}
        lead={t('templates_page.ready_made_starting_points_each')}
      />
      {manages ? (
        <Section title={t('templates_page.sample_client')}>
          <QueryState
            query={firstRun}
            what="sample client"
            render={(run) => <SampleClient run={run} manages={manages} />}
          />
        </Section>
      ) : null}
      <Section title={t('client_page.properties')} count={PROPERTY_TEMPLATES.length}>
        <ul className={styles['grid']} aria-label={t('templates_page.property_templates')}>
          {PROPERTY_TEMPLATES.map((template) => (
            <PropertyCard
              key={template.key}
              template={template}
              canUse={canUse}
              onUse={() => {
                setUsing(template);
              }}
            />
          ))}
        </ul>
      </Section>
      <Section title={t('templates_page.device_sets')} count={DEVICE_SETS.length}>
        <p className={styles['hint']}>{t('templates_page.add_one_to_a_rack')}</p>
        <ul className={styles['grid']} aria-label={t('templates_page.device_sets')}>
          {DEVICE_SETS.map((set) => (
            <li key={set.key} className={styles['card']}>
              <h3 className={styles['title']}>
                <Icon name="rack" size="1.125rem" />
                {set.name}
              </h3>
              <p className={styles['description']}>
                {set.description} {deviceSetUnits(set)}
                {t('templates_page.u_in_all')}
              </p>
              <Contents lines={deviceLines(set)} limit={6} />
            </li>
          ))}
        </ul>
      </Section>
      <Section
        title={t('checklist_templates_page.checklist_templates')}
        count={CHECKLIST_GALLERY.length}
      >
        {manages ? <PlanNote feature="checklist_templates" /> : null}
        {copyLocked ? (
          <p className={styles['hint']}>{t('templates_page.a_property_or_work_order')}</p>
        ) : null}
        <ul
          className={styles['grid']}
          aria-label={t('checklist_templates_page.checklist_templates')}
        >
          {CHECKLIST_GALLERY.map((entry) => (
            <ChecklistCard
              key={entry.key}
              entry={entry}
              added={owned.has(entry.name.toLowerCase())}
              canAdd={copies}
              locked={copyLocked}
            />
          ))}
        </ul>
      </Section>
      <Section title={t('work_orders.work_orders')} count={WORK_ORDER_TEMPLATES.length}>
        <p className={styles['hint']}>{t('templates_page.plan_one_from_a_property')}</p>
        <ul className={styles['grid']} aria-label={t('templates_page.work_order_templates')}>
          {WORK_ORDER_TEMPLATES.map((template) => (
            <li key={template.key} className={styles['card']}>
              <h3 className={styles['title']}>
                <Icon name="clock" size="1.125rem" />
                {template.name}
              </h3>
              <p className={styles['description']}>{template.description}</p>
              <dl className={styles['facts']}>
                <dt>{t('templates_page.order')}</dt>
                <dd>{template.title}</dd>
                <dt>{t('templates_page.devices')}</dt>
                <dd>
                  {template.rack.name} ({template.rack.units}
                  {t('property_template_form.u_with_the')}{' '}
                  {midSentence(deviceSetOf(template.deviceSet).name)}
                  {t('templates_page.planned')}
                </dd>
                <dt>{t('plan_editor.checklist')}</dt>
                <dd>{checklistEntryOf(template.checklist).name}</dd>
              </dl>
            </li>
          ))}
        </ul>
      </Section>
      {using === null ? null : (
        <UsePropertyTemplate
          template={using}
          onClose={() => {
            setUsing(null);
          }}
        />
      )}
    </>
  );
}
