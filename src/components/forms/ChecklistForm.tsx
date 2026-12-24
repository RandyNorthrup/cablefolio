// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { CUSTOM_TEMPLATE, stepRulesText } from '../../../shared/checklists.ts';
import {
  type ChecklistInput,
  checklistInputSchema,
  type ChecklistPatch,
  type ChecklistTemplate,
} from '../../../shared/schemas/checklist.ts';
import { useChecklistTemplates } from '../../api/checklist-templates.ts';
import { t } from '../../i18n/index.ts';
import { QueryState } from '../../pages/query-state.tsx';
import surfaces from '../../styles/surfaces.module.css';
import fields from '../form/fields.module.css';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';
import styles from './ChecklistForm.module.css';

// A new checklist: a name and the template whose steps it starts from — one of
// the account's own templates, or a custom list written on the property — with
// those steps and their rules shown so the person knows what they are getting.
// The name follows the template until it is typed over. Editing an existing
// list shows the name and the due date alone: its steps are already its own. A
// due date is optional; a list past it and not complete is on the attention
// list and in the digest.

const CUSTOM_LABEL = 'Custom (write the steps on the list)';

interface ChecklistFormProps {
  /** Renaming an existing list: only the name can change. */
  readonly initial?: ChecklistPatch | undefined;
  /** The account's templates, offered in order; a rename needs none. */
  readonly templates?: readonly ChecklistTemplate[] | undefined;
  readonly mutation: FormMutation<ChecklistInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function ChecklistForm({
  initial,
  templates = [],
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: ChecklistFormProps) {
  const renaming = initial !== undefined;
  const first = renaming ? undefined : templates[0];
  const [template, setTemplate] = useState<string>(first?.id ?? CUSTOM_TEMPLATE);
  const [name, setName] = useState(initial?.name ?? first?.name ?? '');
  const [dueOn, setDueOn] = useState(initial?.dueOn ?? '');
  const frame = useEntityForm(
    checklistInputSchema,
    mutation,
    { name, template, dueOn: dueOn === '' ? null : dueOn },
    onSaved,
  );
  const { errors } = frame;
  const chosen = templates.find((entry) => entry.id === template);
  const pickTemplate = (value: string) => {
    const next = templates.find((entry) => entry.id === value);
    if (next === undefined && value !== CUSTOM_TEMPLATE) {
      return;
    }
    // A name still reading as the old template's follows the new one.
    if (name === (chosen?.name ?? '')) {
      setName(next?.name ?? '');
    }
    setTemplate(value);
  };
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      {renaming ? null : (
        <SelectField
          label={t('checklist_form.template')}
          value={template}
          onChange={pickTemplate}
          options={[
            ...templates.map((entry) => ({ value: entry.id, label: entry.name })),
            { value: CUSTOM_TEMPLATE, label: CUSTOM_LABEL },
          ]}
          error={errors['template']}
          hint={t('checklist_form.the_steps_are_copied_onto')}
        />
      )}
      <TextField
        label={t('checklist_form.checklist_name')}
        value={name}
        onChange={setName}
        error={errors['name']}
        required
      />
      <TextField
        label={t('checklist_form.due_by')}
        type="date"
        value={dueOn}
        onChange={setDueOn}
        error={errors['dueOn']}
        hint={t('checklist_form.optional_past_it_and_still')}
      />
      {renaming ? null : chosen === undefined ? (
        <p className={fields['hint']}>{t('checklist_form.no_steps_to_start_from')}</p>
      ) : (
        <ol
          className={`${surfaces['inset'] ?? ''} ${styles['preview'] ?? ''}`}
          aria-label={`Steps in ${chosen.name}`}
        >
          {chosen.steps.map((step) => {
            const rules = stepRulesText(step);
            // A template's steps are distinct by their words (the schema says so).
            return (
              <li key={step.text}>
                {step.text}
                {rules === '' ? null : <span className={styles['rules']}> — {rules}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </FormFrame>
  );
}

/** "Add checklist": the form, once the account's templates have loaded. */
export function NewChecklistForm(props: Omit<ChecklistFormProps, 'initial' | 'templates'>) {
  const templates = useChecklistTemplates();
  return (
    <QueryState
      query={templates}
      what="checklist templates"
      render={({ templates: list }) => <ChecklistForm {...props} templates={list} />}
    />
  );
}
