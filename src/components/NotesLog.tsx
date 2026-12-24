// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useId, useRef, useState } from 'react';
import { NOTE_MAX_LENGTH } from '../../shared/constants.ts';
import { formatWhen } from '../../shared/date-format.ts';
import { canRemoveNote } from '../../shared/roles.ts';
import { isSafeHttpUrl, ticketDisplayLabel } from '../../shared/schemas/common.ts';
import {
  DEFAULT_NOTE_LEVEL,
  type Note,
  noteAuthor,
  noteInputSchema,
  NOTE_LEVEL_LABELS,
  NOTE_LEVELS,
  type NoteLevel,
  type NoteNodeType,
} from '../../shared/schemas/note.ts';
import { noteLevelMark } from '../../shared/status-marks.ts';
import { useAddNote, useDeleteNote, useFlagNote, useNotes } from '../api/notes.ts';
import { sessionActor, useMayWrite, useSession } from '../auth/session.ts';
import { NOTE_COUNTER_FROM_REMAINING } from '../constants.ts';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { t } from '../i18n/index.ts';
import { nodeSegment } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import fields from './form/fields.module.css';
import { CheckboxField, FormActions, TextField } from './form/fields.tsx';
import { useSubmit } from './form/use-submit.ts';
import { Help } from './Help.tsx';
import { Icon } from './Icon.tsx';
import styles from './NotesLog.module.css';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { SectionAction, SectionHelp } from './Section.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusMark } from './StatusMark.tsx';

// A node's running notes: a form to add one (Ctrl/Cmd+Enter sends it), then
// the log newest first — who wrote each note, when, and what, with line
// breaks kept. A note's words are never edited; a correction is another
// note. The author or a manager can remove one, after a confirm; an imported
// note (from the old free-text field) has no author, so only a manager can.
//
// A note can be a flag: a level and a pin, chosen when it is written and
// changed later from its own "Flag" button. A pinned note is the banner at the
// top of this page and every page below it (NodeFlags).

interface NotesLogProps {
  readonly nodeType: NoteNodeType;
  readonly nodeId: string;
}

const LEVEL_OPTIONS = NOTE_LEVELS.map((level) => ({
  value: level,
  label: NOTE_LEVEL_LABELS[level],
}));

/** What pinning does, said where the choice is made. */
const PIN_LABEL = 'Pin as a flag on this page and every page below it';

/** Change a written note's level and pin; its words stay as they were. */
function FlagSheet({ note, onClose }: { readonly note: Note; readonly onClose: () => void }) {
  const [level, setLevel] = useState<NoteLevel>(note.level);
  const [pinned, setPinned] = useState(note.pinned);
  const flag = useFlagNote(note);
  const [error, setError] = useState<string | undefined>();
  return (
    <Sheet
      title={t('notes_log.flag_this_note')}
      onClose={onClose}
      dirty={level !== note.level || pinned !== note.pinned}
    >
      <form
        className={styles['form']}
        aria-label={t('notes_log.flag_this_note')}
        onSubmit={(event) => {
          event.preventDefault();
          flag.mutate(
            { level, pinned },
            {
              onSuccess: onClose,
              onError: (failure: Error) => {
                setError(failure.message);
              },
            },
          );
        }}
      >
        <p className={styles['body']}>{note.body}</p>
        <SegmentedControl
          label={t('notes_log.level')}
          value={level}
          onChange={setLevel}
          options={LEVEL_OPTIONS}
        />
        <CheckboxField label={PIN_LABEL} checked={pinned} onChange={setPinned} />
        <FormActions
          submitLabel={t('notes_log.save_flag')}
          pending={flag.isPending}
          onCancel={onClose}
          error={error}
        />
      </form>
    </Sheet>
  );
}

function Entry({
  note,
  flaggable,
  removable,
  onRemove,
  onFlag,
}: {
  readonly note: Note;
  /** The account may change the note's flag (a field seat writes no notes). */
  readonly flaggable: boolean;
  readonly removable: boolean;
  readonly onRemove: () => void;
  readonly onFlag: () => void;
}) {
  return (
    <li className={styles['entry']} data-level={note.level}>
      <div className={styles['meta']}>
        <span className={styles['author']}>{noteAuthor(note)}</span>
        <time dateTime={note.createdAt}>{formatWhen(note.createdAt)}</time>
        {note.level === DEFAULT_NOTE_LEVEL ? null : (
          <StatusMark mark={noteLevelMark(note.level)} as="chip" />
        )}
        {note.pinned ? (
          <span className={styles['pinned']}>
            <Icon name="flag" size="0.875rem" />
            {t('favourites.pinned')}
          </span>
        ) : null}
        {ticketDisplayLabel(note.ticketRef, note.ticketUrl) === '' ? null : (
          <span className={styles['ticket']}>
            {isSafeHttpUrl(note.ticketUrl) ? (
              <a href={note.ticketUrl} target="_blank" rel="noopener noreferrer">
                {t('ticket.ticket', {
                  ticket: ticketDisplayLabel(note.ticketRef, note.ticketUrl),
                })}
              </a>
            ) : (
              t('ticket.ticket', { ticket: note.ticketRef })
            )}
          </span>
        )}
        {flaggable || removable ? (
          <span className={surfaces['row-actions']}>
            {flaggable ? (
              <RowAction
                kind="flag"
                label={`Flag the note from ${noteAuthor(note)}`}
                onClick={onFlag}
              />
            ) : null}
            {removable ? (
              <RowAction
                kind="remove"
                label={`Remove note from ${noteAuthor(note)}`}
                onClick={onRemove}
              />
            ) : null}
          </span>
        ) : null}
      </div>
      <p className={styles['body']}>{note.body}</p>
    </li>
  );
}

export function NotesLog({ nodeType, nodeId }: NotesLogProps) {
  const notes = useNotes(nodeType, nodeId);
  const add = useAddNote(nodeType, nodeId);
  const remove = useDeleteNote();
  const session = useSession();
  const mayWrite = useMayWrite();
  // A field seat reads the notes and writes none.
  const writes = mayWrite({
    method: 'POST',
    path: `/api/${nodeSegment(nodeType)}/${nodeId}/notes`,
  });
  const [body, setBody] = useState('');
  const [level, setLevel] = useState<NoteLevel>(DEFAULT_NOTE_LEVEL);
  const [pinned, setPinned] = useState(false);
  const [ticketRef, setTicketRef] = useState('');
  const [ticketUrl, setTicketUrl] = useState('');
  const [flagging, setFlagging] = useState<Note | null>(null);
  // The compose box opens from the heading row, the way every other section's
  // add control works; it stays open while notes are written.
  const [writing, setWriting] = useState(false);
  const [removing, setRemoving] = useState<Note | null>(null);
  const { errors, pending, submit } = useSubmit(noteInputSchema, add);
  const fieldId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (writing) {
      fieldRef.current?.focus();
    }
  }, [writing]);
  const actor = sessionActor(session.data);
  const remaining = NOTE_MAX_LENGTH - body.length;
  const send = () => {
    submit({ body, level, pinned, ticketRef, ticketUrl }, () => {
      setBody('');
      setLevel(DEFAULT_NOTE_LEVEL);
      setPinned(false);
      setTicketRef('');
      setTicketUrl('');
    });
  };
  const error = errors['body'] ?? errors['_form'];
  return (
    <div className={styles['log']}>
      <SectionAction>
        {writing || !writes ? null : (
          <button
            className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              setWriting(true);
            }}
          >
            <Icon name="plus" />
            {t('notes_log.write_a_note')}
          </button>
        )}
      </SectionAction>
      <SectionHelp>
        <Help label={t('notes_log.notes')} guide={GUIDE_SECTIONS.notes}>
          <p>{t('notes_log.ctrl_enter_or_enter_adds')}</p>
        </Help>
      </SectionHelp>
      {writing ? (
        <form
          className={styles['form']}
          aria-label={t('notes_log.add_note')}
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <label className={fields['label']} htmlFor={fieldId}>
            {t('notes_log.new_note')}
          </label>
          <textarea
            ref={fieldRef}
            id={fieldId}
            className={`${fields['input'] ?? ''} ${fields['textarea'] ?? ''}`}
            value={body}
            rows={3}
            maxLength={NOTE_MAX_LENGTH}
            aria-invalid={error === undefined ? undefined : true}
            aria-describedby={error === undefined ? undefined : `${fieldId}-error`}
            onChange={(event) => {
              setBody(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                send();
              }
            }}
          />
          {error === undefined ? null : (
            <p id={`${fieldId}-error`} className={fields['error']} role="alert">
              {error}
            </p>
          )}
          <div className={styles['ticket-fields']}>
            <TextField
              label={t('ticket.reference')}
              value={ticketRef}
              onChange={setTicketRef}
              error={errors['ticketRef']}
              placeholder={t('ticket.reference_example')}
            />
            <TextField
              label={t('ticket.url')}
              value={ticketUrl}
              onChange={setTicketUrl}
              error={errors['ticketUrl']}
              placeholder="https://"
            />
          </div>
          <SegmentedControl
            label={t('notes_log.level')}
            value={level}
            onChange={setLevel}
            options={LEVEL_OPTIONS}
          />
          <CheckboxField label={PIN_LABEL} checked={pinned} onChange={setPinned} />
          <div className={styles['form-row']}>
            <button className={buttons['primary']} type="submit" disabled={pending}>
              {pending ? 'Adding…' : 'Add note'}
            </button>
            <button
              className={buttons['secondary']}
              type="button"
              onClick={() => {
                setWriting(false);
              }}
            >
              {t('checklist_steps.cancel')}
            </button>
            {remaining <= NOTE_COUNTER_FROM_REMAINING ? (
              <span className={styles['counter']} aria-live="polite">
                {remaining} {t('notes_log.left')}
              </span>
            ) : null}
          </div>
        </form>
      ) : null}
      <QueryState
        query={notes}
        what="notes"
        render={({ notes: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="file-text" size="1.5rem" />
              <p>{t('notes_log.no_notes_yet')}</p>
            </div>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('notes_log.notes_2')}>
              {list.map((note) => (
                <Entry
                  key={note.id}
                  note={note}
                  flaggable={mayWrite({ method: 'PATCH', path: `/api/notes/${note.id}` })}
                  removable={
                    actor !== null &&
                    canRemoveNote(actor, note.userId) &&
                    mayWrite({ method: 'DELETE', path: `/api/notes/${note.id}` })
                  }
                  onRemove={() => {
                    setRemoving(note);
                  }}
                  onFlag={() => {
                    setFlagging(note);
                  }}
                />
              ))}
            </ul>
          )
        }
      />
      {flagging === null ? null : (
        <FlagSheet
          note={flagging}
          onClose={() => {
            setFlagging(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={t('notes_log.remove_note')}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p className={styles['body']}>{removing.body}</p>
        </RemoveSheet>
      )}
    </div>
  );
}
