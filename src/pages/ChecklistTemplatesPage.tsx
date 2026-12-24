// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  CHECKLIST_ANSWER_KIND_LABELS,
  CHECKLIST_ANSWER_KINDS,
  stepRulesText,
} from '../../shared/checklists.ts';
import {
  CHECKLIST_ANSWER_HINT_MAX_LENGTH,
  CHECKLIST_ANSWER_UNIT_MAX_LENGTH,
  CHECKLIST_TEMPLATE_STEPS_MAX,
} from '../../shared/constants.ts';
import {
  type ChecklistTemplate,
  type ChecklistTemplateInput,
  checklistTemplateInputSchema,
  type TemplateStep,
} from '../../shared/schemas/checklist.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  useChecklistTemplates,
  useCreateChecklistTemplate,
  useDeleteChecklistTemplate,
  useUpdateChecklistTemplate,
} from '../api/checklist-templates.ts';
import { useManages } from '../auth/session.ts';
import fields from '../components/form/fields.module.css';
import { CheckboxField, SelectField, TextField } from '../components/form/fields.tsx';
import { FormFrame } from '../components/form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../components/form/use-submit.ts';
import { firstErrorUnder } from '../components/form/validation.ts';
import editor from '../components/forms/editor.module.css';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { LockedAction, PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { RemoveSheet } from '../components/RemoveSheet.tsx';
import { MoveUpDown, RowAction } from '../components/RowAction.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ChecklistTemplatesPage.module.css';
import { QueryState } from './query-state.tsx';

// The account's checklist templates: the procedures a checklist starts from,
// beside the presets in Settings. Each step carries its rules — a photo it
// needs before the check, an N/A it allows, an answer it asks for — and every
// list made from the template copies them. Only a manager changes the list (the
// Worker holds the same line); everyone sees what each one asks.

/** A new step in the editor: written, then given its rules. */
const BLANK_STEP: TemplateStep = {
  text: '',
  requiresPhoto: false,
  allowNa: false,
  answerKind: 'none',
  unit: '',
  hint: '',
};

/**
 * A step being written, with a key of its own: the steps have no ids until a
 * list copies them, and two new ones read alike (both blank) until typed in.
 */
interface DraftStep {
  readonly key: string;
  readonly step: TemplateStep;
}

function draft(step: TemplateStep): DraftStep {
  return { key: crypto.randomUUID(), step };
}

/** The list with the entry at `from` moved to `to`. */
function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [entry] = next.splice(from, 1);
  if (entry !== undefined) {
    next.splice(to, 0, entry);
  }
  return next;
}

/** One step's fields: its words, its rules, and the buttons that move or drop it. */
function StepEditor({
  step,
  index,
  count,
  error,
  onChange,
  onMove,
  onRemove,
}: {
  readonly step: TemplateStep;
  readonly index: number;
  readonly count: number;
  readonly error: string | undefined;
  readonly onChange: (step: TemplateStep) => void;
  readonly onMove: (to: number) => void;
  readonly onRemove: () => void;
}) {
  const place = `step ${String(index + 1)}`;
  return (
    <li className={styles['step']}>
      <fieldset
        className={`${editor['group'] ?? ''} ${editor['card'] ?? ''} ${styles['fieldset'] ?? ''}`}
      >
        <legend className={editor['legend']}>
          {t('plan_editor.step_2')} {index + 1}
        </legend>
        <TextField
          label={t('checklist_templates_page.what_to_do')}
          value={step.text}
          onChange={(text) => {
            onChange({ ...step, text });
          }}
          error={error}
          required
        />
        <div className={styles['rules']}>
          <CheckboxField
            label={t('checklist_templates_page.needs_a_photo_before_it')}
            checked={step.requiresPhoto}
            onChange={(requiresPhoto) => {
              onChange({ ...step, requiresPhoto });
            }}
          />
          <CheckboxField
            label={t('checklist_templates_page.can_be_marked_n_a')}
            checked={step.allowNa}
            onChange={(allowNa) => {
              onChange({ ...step, allowNa });
            }}
          />
        </div>
        <div className={styles['answer']}>
          <SelectField
            label={t('checklist_templates_page.answer')}
            value={step.answerKind}
            onChange={(value) => {
              const answerKind =
                CHECKLIST_ANSWER_KINDS.find((kind) => kind === value) ?? step.answerKind;
              // A unit belongs to a number alone; another kind sheds it.
              onChange({ ...step, answerKind, unit: answerKind === 'number' ? step.unit : '' });
            }}
            options={CHECKLIST_ANSWER_KINDS.map((kind) => ({
              value: kind,
              label: CHECKLIST_ANSWER_KIND_LABELS[kind],
            }))}
          />
          {step.answerKind === 'number' ? (
            <TextField
              label={t('plan_editor.unit')}
              value={step.unit}
              onChange={(unit) => {
                onChange({ ...step, unit: unit.slice(0, CHECKLIST_ANSWER_UNIT_MAX_LENGTH) });
              }}
              hint={t('checklist_templates_page.min_dbm_v')}
            />
          ) : null}
          {step.answerKind === 'none' ? null : (
            <TextField
              label={t('checklist_templates_page.hint')}
              value={step.hint}
              onChange={(hint) => {
                onChange({ ...step, hint: hint.slice(0, CHECKLIST_ANSWER_HINT_MAX_LENGTH) });
              }}
              hint={t('checklist_templates_page.what_to_record_said_under')}
            />
          )}
        </div>
        <div className={styles['step-actions']}>
          <MoveUpDown
            subject={place}
            index={index}
            count={count}
            onMove={(by) => {
              onMove(index + by);
            }}
          />
          <RowAction
            kind="remove"
            label={`Remove ${place}`}
            disabled={count === 1}
            onClick={onRemove}
          />
        </div>
      </fieldset>
    </li>
  );
}

/** The editor behind "Add template" and "Edit": a name and the steps, in order, with their rules. */
export function ChecklistTemplateForm({
  template,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: {
  readonly template?: ChecklistTemplate | undefined;
  readonly mutation: FormMutation<ChecklistTemplateInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState(template?.name ?? '');
  const [rows, setRows] = useState<readonly DraftStep[]>(() =>
    (template?.steps ?? [BLANK_STEP]).map((step) => draft(step)),
  );
  const values: ChecklistTemplateInput = { name, steps: rows.map((row) => row.step) };
  const frame = useEntityForm(checklistTemplateInputSchema, mutation, values, onSaved);
  const { errors } = frame;
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={t('checklist_templates_page.template_name')}
        value={name}
        onChange={setName}
        error={errors['name']}
        required
      />
      <ol className={styles['steps']} aria-label={t('checklist_templates_page.template_steps')}>
        {rows.map((row, index) => (
          <StepEditor
            key={row.key}
            step={row.step}
            index={index}
            count={rows.length}
            error={firstErrorUnder(errors, `steps.${String(index)}`)}
            onChange={(next) => {
              setRows(
                rows.map((entry) => (entry.key === row.key ? { ...entry, step: next } : entry)),
              );
            }}
            onMove={(to) => {
              setRows(moved(rows, index, to));
            }}
            onRemove={() => {
              setRows(rows.filter((entry) => entry.key !== row.key));
            }}
          />
        ))}
      </ol>
      {errors['steps'] === undefined ? null : (
        <p className={fields['error']} role="alert">
          {errors['steps']}
        </p>
      )}
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        disabled={rows.length >= CHECKLIST_TEMPLATE_STEPS_MAX}
        onClick={() => {
          setRows([...rows, draft(BLANK_STEP)]);
        }}
      >
        <Icon name="plus" />
        <span>{t('checklist_steps.add_step')}</span>
      </button>
    </FormFrame>
  );
}

/** The edit sheet, wired to its own template so the mutation is keyed to that id. */
function EditTemplateSheet({
  template,
  onClose,
}: {
  readonly template: ChecklistTemplate;
  readonly onClose: () => void;
}) {
  const update = useUpdateChecklistTemplate(template.id);
  return (
    <Sheet title={`Edit ${template.name}`} onClose={onClose} initialFocus="first-field" wide>
      <ChecklistTemplateForm
        template={template}
        mutation={update}
        submitLabel={t('checklist_templates_page.save_template')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

/** "10 steps · 1 needs a photo · 2 allow N/A · 1 asks for an answer". */
function templateFacts(template: ChecklistTemplate): string {
  const photos = template.steps.filter((step) => step.requiresPhoto).length;
  const na = template.steps.filter((step) => step.allowNa).length;
  const answers = template.steps.filter((step) => step.answerKind !== 'none').length;
  return [
    `${String(template.steps.length)} ${template.steps.length === 1 ? 'step' : 'steps'}`,
    photos === 0 ? '' : `${String(photos)} ${photos === 1 ? 'needs' : 'need'} a photo`,
    na === 0 ? '' : `${String(na)} ${na === 1 ? 'allows' : 'allow'} N/A`,
    answers === 0 ? '' : `${String(answers)} ${answers === 1 ? 'asks' : 'ask'} for an answer`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** One template: its name, what its steps ask, the steps themselves, and a manager's actions. */
function TemplateRow({
  template,
  manages,
  onEdit,
  onRemove,
}: {
  readonly template: ChecklistTemplate;
  readonly manages: boolean;
  readonly onEdit: (template: ChecklistTemplate) => void;
  readonly onRemove: (template: ChecklistTemplate) => void;
}) {
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-lines']}>
        <p className={surfaces['row-name']}>
          <Icon name="check" size="1rem" />
          {template.name}
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>{templateFacts(template)}</span>
          {template.username === '' ? null : (
            <span>
              {t('checklist_templates_page.last_changed_by')} {shownName(template)}
            </span>
          )}
        </p>
        <details>
          <summary>{t('checklist_templates_page.show_the_steps')}</summary>
          <ol className={styles['preview']} aria-label={`Steps in ${template.name}`}>
            {template.steps.map((step) => {
              const rules = stepRulesText(step);
              // A template's steps are distinct by their words (the schema says so).
              return (
                <li key={step.text}>
                  {step.text}
                  {rules === '' ? null : <span className={styles['rules-text']}> — {rules}</span>}
                </li>
              );
            })}
          </ol>
        </details>
      </div>
      {manages ? (
        <div className={surfaces['row-actions']}>
          <RowAction
            kind="edit"
            label={`Edit ${template.name}`}
            onClick={() => {
              onEdit(template);
            }}
          />
          <RowAction
            kind="remove"
            label={`Remove ${template.name}`}
            onClick={() => {
              onRemove(template);
            }}
          />
        </div>
      ) : null}
    </li>
  );
}

export function ChecklistTemplatesPage() {
  useReportCurrentClient(null);
  useDocumentTitle('Checklist templates');
  const templates = useChecklistTemplates();
  const create = useCreateChecklistTemplate();
  const remove = useDeleteChecklistTemplate();
  const manages = useManages();
  const plan = usePlanFeature('checklist_templates');
  const [editing, setEditing] = useState<ChecklistTemplate | null>(null);
  const [removing, setRemoving] = useState<ChecklistTemplate | null>(null);

  return (
    <>
      <PageHeader
        title={t('checklist_templates_page.checklist_templates')}
        lead={t('checklist_templates_page.the_procedures_a_checklist_starts')}
      />
      <Section
        title={t('checklist_templates_page.templates')}
        count={templates.data?.templates.length}
        {...(manages && !plan.included
          ? { actions: <LockedAction label={t('checklist_templates_page.add_template')} /> }
          : {})}
        {...(manages && plan.included
          ? {
              addLabel: 'Add template',
              addForm: (close: () => void) => (
                <ChecklistTemplateForm
                  mutation={create}
                  submitLabel={t('checklist_templates_page.add_template')}
                  onSaved={close}
                  onCancel={close}
                />
              ),
            }
          : {})}
      >
        {manages ? <PlanNote feature="checklist_templates" /> : null}
        <QueryState
          query={templates}
          what="checklist templates"
          render={({ templates: list }) =>
            list.length === 0 ? (
              <div className={surfaces['empty']}>
                <Icon name="check" size="1.5rem" />
                <p>
                  {t('checklist_templates_page.no_templates_yet')}{' '}
                  {manages
                    ? 'add the procedure your technicians follow on site.'
                    : 'a manager adds the procedures technicians follow on site.'}
                </p>
              </div>
            ) : (
              <ul
                className={surfaces['rows']}
                aria-label={t('checklist_templates_page.checklist_templates')}
              >
                {list.map((template) => (
                  <TemplateRow
                    key={template.id}
                    template={template}
                    manages={manages}
                    onEdit={setEditing}
                    onRemove={setRemoving}
                  />
                ))}
              </ul>
            )
          }
        />
      </Section>
      {editing === null ? null : (
        <EditTemplateSheet
          template={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={t('checklist_templates_page.remove_checklist_template')}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <strong>{removing.name}</strong>{' '}
          {t('checklist_templates_page.stops_being_offered_for_new')}
        </RemoveSheet>
      )}
    </>
  );
}
