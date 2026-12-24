// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import {
  answerMissing,
  answerProblem,
  answerText,
  isYesNoAnswer,
  YES_NO_ANSWERS,
  YES_NO_LABELS,
  type YesNoAnswer,
} from '../../shared/checklists.ts';
import {
  CHECKLIST_ANSWER_MAX_LENGTH,
  CHECKLIST_ITEM_MAX_LENGTH,
  CHECKLIST_ITEM_NOTE_MAX_LENGTH,
  PHOTO_CAPTION_MAX_LENGTH,
} from '../../shared/constants.ts';
import { formatWhen } from '../../shared/date-format.ts';
import {
  type ChecklistItem,
  checklistItemInputSchema,
  type ChecklistItemPatch,
  checklistItemPatchSchema,
  doneByName,
} from '../../shared/schemas/checklist.ts';
import { STEP_NA_MARK, STEP_PHOTO_NEEDED_MARK } from '../../shared/status-marks.ts';
import {
  useAddChecklistItem,
  useDeleteChecklistItem,
  useUpdateChecklistItem,
} from '../api/checklists.ts';
import { usePhotoSource } from '../api/photos.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { PinCamera } from '../photos/PinCamera.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ChecklistSteps.module.css';
import fields from './form/fields.module.css';
import { type FormMutation, useSubmit } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { StatusMark } from './StatusMark.tsx';

// The steps of one checklist, built for a phone in one hand: a row per
// step whose whole label is the tap target, checked or unchecked the moment
// it is touched (the Worker records who and when), with the record shown
// under a resolved step, a note that opens in place, and a field at the
// bottom for the next step. Removing a step asks first.
//
// A step from a template carries its rules: a step that needs a photo offers
// the camera and stays unchecked until a photo is attached; one that allows N/A
// offers "Mark N/A"; one that asks for an answer offers the answer — Yes/No
// buttons, or a field with its unit — before the check. The check says why it is
// held back, and the Worker refuses the same things.

interface ChecklistStepsProps {
  readonly checklistId: string;
  /** The list's property: where a step's photo is filed. */
  readonly propertyId: string;
  readonly items: readonly ChecklistItem[];
  /**
   * The list is signed off: its steps are shown as they stand, with nothing to
   * check, answer, file, note, add, or remove until a manager re-opens it.
   */
  readonly locked?: boolean | undefined;
}

/** The ids a field's hint and error paragraphs carry, for aria-describedby; none when neither shows. */
function describedBy(fieldId: string, hint: boolean, error: boolean): string | undefined {
  const parts = [hint ? `${fieldId}-hint` : '', error ? `${fieldId}-error` : ''].filter(
    (part) => part !== '',
  );
  return parts.length === 0 ? undefined : parts.join(' ');
}

type ItemUpdate = ReturnType<typeof useUpdateChecklistItem>;

/** The shared update mutation, aimed at one step, in the shape a form expects. */
function forStep(update: ItemUpdate, id: string): FormMutation<ChecklistItemPatch> {
  return {
    isPending: update.isPending && update.variables.id === id,
    mutate(patch, options) {
      update.mutate({ id, patch }, options);
    },
  };
}

/** Why a step cannot be checked yet, or null when nothing holds it back. */
function heldBack(item: ChecklistItem): string | null {
  if (item.done && !item.na) {
    return null;
  }
  if (item.requiresPhoto && item.photoId === null) {
    return 'Take a photo first';
  }
  return answerMissing(item) ? 'Answer the step first' : null;
}

function NoteEditor({
  item,
  update,
  onDone,
}: {
  readonly item: ChecklistItem;
  readonly update: ItemUpdate;
  readonly onDone: () => void;
}) {
  const [note, setNote] = useState(item.note);
  const { errors, pending, submit } = useSubmit(checklistItemPatchSchema, forStep(update, item.id));
  const fieldId = useId();
  const error = errors['note'] ?? errors['_form'];
  return (
    <form
      className={styles['note-form']}
      aria-label={`Note on ${item.text}`}
      onSubmit={(event) => {
        event.preventDefault();
        submit({ note }, onDone);
      }}
    >
      <label className={fields['label']} htmlFor={fieldId}>
        {t('article_review.note')}
      </label>
      <textarea
        id={fieldId}
        className={`${fields['input'] ?? ''} ${fields['textarea'] ?? ''}`}
        value={note}
        rows={2}
        maxLength={CHECKLIST_ITEM_NOTE_MAX_LENGTH}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : `${fieldId}-error`}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
      {error === undefined ? null : (
        <p id={`${fieldId}-error`} className={fields['error']} role="alert">
          {error}
        </p>
      )}
      <div className={styles['note-buttons']}>
        <button
          className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="submit"
          disabled={pending}
        >
          {pending ? 'Saving…' : 'Save note'}
        </button>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          onClick={onDone}
        >
          {t('checklist_steps.cancel')}
        </button>
      </div>
    </form>
  );
}

/**
 * A number or text answer, typed and saved in place. The kind is checked here
 * with the Worker's own rule before anything is sent, so "4o" is refused under
 * the field rather than after the round trip.
 */
function TypedAnswer({
  item,
  update,
}: {
  readonly item: ChecklistItem;
  readonly update: ItemUpdate;
}) {
  const [answer, setAnswer] = useState(item.answer);
  const [problem, setProblem] = useState<string | null>(null);
  const { errors, pending, submit } = useSubmit(checklistItemPatchSchema, forStep(update, item.id));
  const fieldId = useId();
  const error = problem ?? errors['answer'] ?? errors['_form'];
  const label = item.unit === '' ? 'Answer' : `Answer (${item.unit})`;
  return (
    <form
      className={styles['answer-form']}
      aria-label={`Answer to ${item.text}`}
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = answer.trim();
        const found = answerProblem(item.answerKind, trimmed);
        setProblem(found);
        if (found === null) {
          submit({ answer: trimmed }, () => {
            setAnswer(trimmed);
          });
        }
      }}
    >
      <label className={fields['label']} htmlFor={fieldId}>
        {label}
      </label>
      <div className={styles['answer-row']}>
        <input
          id={fieldId}
          className={fields['input']}
          type="text"
          inputMode={item.answerKind === 'number' ? 'decimal' : 'text'}
          value={answer}
          maxLength={CHECKLIST_ANSWER_MAX_LENGTH}
          autoComplete="off"
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy(fieldId, item.hint !== '', error !== undefined)}
          onChange={(event) => {
            setAnswer(event.target.value);
          }}
        />
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="submit"
          disabled={pending || answer.trim() === item.answer}
        >
          {pending ? 'Saving…' : 'Save answer'}
        </button>
      </div>
      {error === undefined ? null : (
        <p id={`${fieldId}-error`} className={fields['error']} role="alert">
          {error}
        </p>
      )}
      {item.hint === '' ? null : (
        <p id={`${fieldId}-hint`} className={fields['hint']}>
          {item.hint}
        </p>
      )}
    </form>
  );
}

/** What a step asks for beyond the check, while it is open: Yes/No, or a typed answer. */
function AnswerControl({
  item,
  update,
}: {
  readonly item: ChecklistItem;
  readonly update: ItemUpdate;
}) {
  if (item.answerKind === 'none') {
    return null;
  }
  if (item.answerKind === 'yes-no') {
    return (
      <div className={styles['answer-form']}>
        {item.hint === '' ? null : <p className={fields['hint']}>{item.hint}</p>}
        <SegmentedControl<YesNoAnswer | ''>
          label={`Answer to ${item.text}`}
          value={isYesNoAnswer(item.answer) ? item.answer : ''}
          onChange={(answer) => {
            update.mutate({ id: item.id, patch: { answer } });
          }}
          options={YES_NO_ANSWERS.map((answer) => ({
            value: answer,
            label: YES_NO_LABELS[answer],
          }))}
        />
      </div>
    );
  }
  return <TypedAnswer item={item} update={update} />;
}

/** The step's photo: its thumbnail once one is attached, else the camera that files one. */
function StepPhoto({
  item,
  propertyId,
  update,
  locked,
}: {
  readonly item: ChecklistItem;
  readonly propertyId: string;
  readonly update: ItemUpdate;
  readonly locked: boolean;
}) {
  if (item.photoId !== null) {
    return (
      <AttachedPhoto
        photoId={item.photoId}
        item={item}
        update={update}
        // A checked step that needs its photo keeps it until it is unchecked;
        // the Worker refuses the same thing.
        removable={!locked && !(item.requiresPhoto && item.done && !item.na)}
      />
    );
  }
  if (!item.requiresPhoto) {
    return null;
  }
  return (
    <div className={styles['photo']}>
      <StatusMark mark={STEP_PHOTO_NEEDED_MARK} as="chip" />
      <PinCamera
        nodeType="property"
        nodeId={propertyId}
        name={item.text}
        caption={item.text.slice(0, PHOTO_CAPTION_MAX_LENGTH)}
        disabled={locked}
        onFiled={(photo) => {
          update.mutate({ id: item.id, patch: { photoId: photo.id } });
        }}
      />
    </div>
  );
}

function AttachedPhoto({
  photoId,
  item,
  update,
  removable,
}: {
  readonly photoId: string;
  readonly item: ChecklistItem;
  readonly update: ItemUpdate;
  readonly removable: boolean;
}) {
  const source = usePhotoSource({ id: photoId });
  return (
    <div className={styles['photo']}>
      <a href={source.file} target="_blank" rel="noreferrer" className={styles['thumb-link']}>
        <img
          className={styles['thumb']}
          src={source.thumb}
          alt={`Taken for: ${item.text}`}
          loading="lazy"
          decoding="async"
        />
      </a>
      {removable ? (
        <button
          className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-label={`Take off the photo of ${item.text}`}
          onClick={() => {
            update.mutate({ id: item.id, patch: { photoId: null } });
          }}
        >
          <Icon name="x" />
          <span>{t('checklist_steps.take_off')}</span>
        </button>
      ) : null}
    </div>
  );
}

function Step({
  item,
  propertyId,
  update,
  locked,
  onRemove,
}: {
  readonly item: ChecklistItem;
  readonly propertyId: string;
  readonly update: ItemUpdate;
  readonly locked: boolean;
  readonly onRemove: () => void;
}) {
  // A field seat adds, checks, and notes steps; removing one is not a capture.
  const mayWrite = useMayWrite();
  const removes = mayWrite({ method: 'DELETE', path: `/api/checklist-items/${item.id}` });
  const [editingNote, setEditingNote] = useState(false);
  // The tap shows in the same tick it lands; the cached list catches up a
  // moment later and the server's answer (or a refusal) replaces both.
  const [tapped, setTapped] = useState<boolean | null>(null);
  const ticked = tapped ?? (item.done && !item.na);
  const writing = update.isPending && update.variables.id === item.id;
  const reason = heldBack(item);
  const reasonId = useId();
  const answer = answerText(item);
  return (
    <li
      className={`${surfaces['row'] ?? ''} ${styles['step'] ?? ''} ${item.done ? (styles['done'] ?? '') : ''} ${item.na ? (styles['na'] ?? '') : ''}`}
    >
      <div className={surfaces['row-text']}>
        <label className={styles['tick']}>
          <input
            className={styles['box']}
            type="checkbox"
            checked={ticked}
            disabled={writing || locked || reason !== null}
            aria-describedby={reason === null ? undefined : reasonId}
            onChange={(event) => {
              setTapped(event.target.checked);
              update.mutate(
                { id: item.id, patch: { done: event.target.checked } },
                {
                  onSettled: () => {
                    setTapped(null);
                  },
                },
              );
            }}
          />
          <span className={styles['text']}>{item.text}</span>
        </label>
        {reason === null ? null : (
          <p id={reasonId} className={styles['meta']}>
            {reason}
          </p>
        )}
        {item.na ? (
          <p className={styles['meta']}>
            <StatusMark mark={STEP_NA_MARK} as="chip" />
          </p>
        ) : null}
        {item.done && item.doneAt !== null ? (
          <p className={styles['meta']}>
            {item.na ? 'Marked N/A by' : 'Done by'} <strong>{doneByName(item)}</strong> ·{' '}
            <time dateTime={item.doneAt}>{formatWhen(item.doneAt)}</time>
          </p>
        ) : null}
        {item.na ? null : item.done || locked ? (
          answer === '' ? null : (
            <p className={styles['meta']}>
              {t('checklist_steps.answer')} <strong>{answer}</strong>
            </p>
          )
        ) : (
          <AnswerControl item={item} update={update} />
        )}
        <StepPhoto item={item} propertyId={propertyId} update={update} locked={locked} />
        {editingNote ? (
          <NoteEditor
            item={item}
            update={update}
            onDone={() => {
              setEditingNote(false);
            }}
          />
        ) : item.note === '' ? null : (
          <p className={styles['note']}>{item.note}</p>
        )}
      </div>
      {locked || editingNote ? null : (
        <span className={surfaces['row-actions']}>
          {item.allowNa && !item.done ? (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Mark N/A: ${item.text}`}
              disabled={writing}
              onClick={() => {
                update.mutate({ id: item.id, patch: { na: true } });
              }}
            >
              <Icon name="x" />
              <span>{t('checklist_steps.mark_n_a')}</span>
            </button>
          ) : null}
          {item.na ? (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Undo N/A on ${item.text}`}
              disabled={writing}
              onClick={() => {
                update.mutate({ id: item.id, patch: { na: false } });
              }}
            >
              <Icon name="undo" />
              <span>{t('checklist_steps.undo_n_a')}</span>
            </button>
          ) : null}
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            aria-label={`${item.note === '' ? 'Add note to' : 'Edit note on'} ${item.text}`}
            onClick={() => {
              setEditingNote(true);
            }}
          >
            <Icon name="pencil" />
            <span>{item.note === '' ? 'Add note' : 'Edit note'}</span>
          </button>
          {removes ? (
            <RowAction kind="remove" label={`Remove step ${item.text}`} onClick={onRemove} />
          ) : null}
        </span>
      )}
    </li>
  );
}

export function ChecklistSteps({
  checklistId,
  propertyId,
  items,
  locked = false,
}: ChecklistStepsProps) {
  const update = useUpdateChecklistItem(checklistId);
  const add = useAddChecklistItem(checklistId);
  const remove = useDeleteChecklistItem();
  const [text, setText] = useState('');
  const [removing, setRemoving] = useState<ChecklistItem | null>(null);
  const { errors, pending, submit } = useSubmit(checklistItemInputSchema, add);
  const fieldId = useId();
  const error = errors['text'] ?? errors['_form'];
  return (
    <div className={styles['steps']}>
      {items.length === 0 ? (
        <div className={surfaces['empty']}>
          <Icon name="list" size="1.5rem" />
          <p>{locked ? 'No steps were written.' : 'No steps yet. Write the first one below.'}</p>
        </div>
      ) : (
        <ol className={surfaces['rows']} aria-label={t('checklist_steps.steps')}>
          {items.map((item) => (
            <Step
              key={item.id}
              item={item}
              propertyId={propertyId}
              update={update}
              locked={locked}
              onRemove={() => {
                setRemoving(item);
              }}
            />
          ))}
        </ol>
      )}
      {locked ? null : (
        <form
          className={styles['add']}
          aria-label={t('checklist_steps.add_step')}
          onSubmit={(event) => {
            event.preventDefault();
            submit({ text }, () => {
              setText('');
            });
          }}
        >
          <label className={fields['label']} htmlFor={fieldId}>
            {t('checklist_steps.new_step')}
          </label>
          <div className={styles['add-row']}>
            <input
              id={fieldId}
              className={fields['input']}
              type="text"
              value={text}
              maxLength={CHECKLIST_ITEM_MAX_LENGTH}
              autoComplete="off"
              aria-invalid={error === undefined ? undefined : true}
              aria-describedby={error === undefined ? undefined : `${fieldId}-error`}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
            <button className={buttons['secondary']} type="submit" disabled={pending}>
              {pending ? 'Adding…' : 'Add step'}
            </button>
          </div>
          {error === undefined ? null : (
            <p id={`${fieldId}-error`} className={fields['error']} role="alert">
              {error}
            </p>
          )}
        </form>
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={t('checklist_steps.remove_step')}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p className={styles['text']}>{removing.text}</p>
        </RemoveSheet>
      )}
    </div>
  );
}
