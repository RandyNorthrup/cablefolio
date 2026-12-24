// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId } from 'react';
import { answerText, stepCounts } from '../../shared/checklists.ts';
import { formatWhen } from '../../shared/date-format.ts';
import { type ChecklistItem, checklistProgress } from '../../shared/schemas/checklist.ts';
import { photoFileHref, photoThumbHref } from '../../shared/schemas/photo.ts';
import {
  type Signoff,
  signatureImageHref,
  signerText,
  standingSignoff,
} from '../../shared/schemas/signoff.ts';
import { useChecklist } from '../api/checklists.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import styles from './Portal.module.css';

// One checklist on the portal: its steps in order, which are done and which
// were marked not applicable, the answer and the photo a step recorded, and the
// customer's own sign-off with its signature; nothing to check or sign. A
// technician's note on a step is not shown: the Worker leaves it out of a
// portal account's copy (shared/checklists.ts clientCopyOfSteps), and the page
// draws none either, as the client's copy of the report carries none.

interface PortalChecklistPageProps {
  readonly id: string;
}

/** What a screen reader hears before a step: whether it is done, set aside, or still to do. */
function standing(item: ChecklistItem): string {
  if (item.na) {
    return 'Not applicable: ';
  }
  return item.done ? 'Done: ' : 'To do: ';
}

/** Which mark a step draws: done, set aside, or still to do. */
function state(item: ChecklistItem): 'done' | 'na' | 'open' {
  if (item.na) {
    return 'na';
  }
  return item.done ? 'done' : 'open';
}

/**
 * The glyph inside a step's ring; its meaning is spoken by `standing`. A step
 * still to do is the empty ring alone.
 */
const MARKS: Readonly<Record<ReturnType<typeof state>, string>> = {
  done: '✓',
  na: '–',
  open: '',
};

function Step({ item }: { readonly item: ChecklistItem }) {
  const answer = answerText(item);
  return (
    <li className={styles['step']}>
      <span className={styles['mark']} data-state={state(item)} aria-hidden="true">
        {MARKS[state(item)]}
      </span>
      <span className={styles['step-text']}>
        <span className={surfaces['visually-hidden']}>{standing(item)}</span>
        {item.text}
        {item.na ? (
          <span className={styles['muted']}> {t('portal_checklist_page.not_applicable')}</span>
        ) : null}
        {answer === '' ? null : <span className={styles['muted']}> — {answer}</span>}
        {item.photoId === null ? null : (
          <a
            className={styles['step-photo']}
            href={photoFileHref(item.photoId)}
            target="_blank"
            rel="noreferrer"
          >
            <img
              src={photoThumbHref(item.photoId)}
              alt={`Taken for: ${item.text}`}
              loading="lazy"
            />
          </a>
        )}
      </span>
    </li>
  );
}

/** The sign-off that stands, if one does: who signed, when, and the signature as given. */
function SignedOff({ signoffs }: { readonly signoffs: readonly Signoff[] }) {
  const headingId = useId();
  const signoff = standingSignoff(signoffs);
  if (signoff === null) {
    return null;
  }
  return (
    <section className={styles['signed']} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles['signed-title']}>
        {t('portal_checklist_page.signed_off')}
      </h2>
      {signoff.method === 'drawn' ? (
        <img
          className={styles['signature']}
          src={signatureImageHref(signoff.id)}
          alt={`Signature of ${signoff.signerName}`}
        />
      ) : (
        <p className={styles['typed']}>
          <span className={surfaces['visually-hidden']}>{t('sign_off.typed_signature')} </span>
          {signoff.signerName}
        </p>
      )}
      <p className={styles['muted']}>
        {signerText(signoff)} ·{' '}
        <time dateTime={signoff.signedAt}>{formatWhen(signoff.signedAt)}</time>
      </p>
    </section>
  );
}

export function PortalChecklistPage({ id }: PortalChecklistPageProps) {
  const checklist = useChecklist(id);
  useDocumentTitle(checklist.data?.checklist.name);
  return (
    <QueryState
      query={checklist}
      what="checklist"
      render={({ checklist: list, items, signoffs }) => (
        <>
          <PageHeader
            back={{
              href: `/properties/${list.propertyId}`,
              label: t('portal_checklist_page.back_to_the_property'),
            }}
            title={list.name}
            lead={
              <>
                {checklistProgress(stepCounts(items))}
                {list.completedAt === null ? '' : ' · Complete'}
              </>
            }
          />
          {items.length === 0 ? (
            <p className={styles['muted']}>{t('portal_checklist_page.no_steps_written_yet')}</p>
          ) : (
            <ol
              className={`${surfaces['panel'] ?? ''} ${styles['steps'] ?? ''}`}
              aria-label={t('checklist_steps.steps')}
            >
              {items.map((item) => (
                <Step key={item.id} item={item} />
              ))}
            </ol>
          )}
          <SignedOff signoffs={signoffs} />
        </>
      )}
    />
  );
}
