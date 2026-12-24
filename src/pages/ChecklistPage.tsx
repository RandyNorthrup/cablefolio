// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useLocation } from 'wouter';
import { checklistPercent, stepCounts, templateLabel } from '../../shared/checklists.ts';
import { formatDay, formatWhen } from '../../shared/date-format.ts';
import { canRemoveChecklist } from '../../shared/roles.ts';
import { checklistProgress } from '../../shared/schemas/checklist.ts';
import { signerText, standingSignoff } from '../../shared/schemas/signoff.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { SIGNED_OFF_MARK } from '../../shared/status-marks.ts';
import { useChecklist, useDeleteChecklist, useRenameChecklist } from '../api/checklists.ts';
import { sessionActor, useMayWrite, useSession } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { ChecklistSteps } from '../components/ChecklistSteps.tsx';
import { DeleteSheet } from '../components/ConfirmDelete.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import { ChecklistForm } from '../components/forms/ChecklistForm.tsx';
import { Icon } from '../components/Icon.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { SignOff } from '../components/SignOff.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { sectionHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import { QueryState } from './query-state.tsx';

// One checklist: its standing in the header (template, progress, who made it,
// when it was completed, who signed it off), rename behind Edit, delete behind
// a confirm for whoever made it or a manager, the steps themselves, and the
// customer's sign-off. A signed list is locked: no Edit, no Delete, and steps
// shown as they stand until a manager re-opens it.

interface ChecklistPageProps {
  readonly id: string;
}

export function ChecklistPage({ id }: ChecklistPageProps) {
  const detail = useChecklist(id);
  const clientId = detail.data?.path[0]?.id ?? null;
  const propertyId = detail.data?.checklist.propertyId ?? null;
  useReportCurrentClient(clientId);
  useDocumentTitle(detail.data?.checklist.name);
  const rename = useRenameChecklist(id);
  const [, navigate] = useLocation();
  const remove = useDeleteChecklist(id, () => {
    navigate(propertyId === null ? '/' : sectionHref('property', propertyId, 'work'), {
      replace: true,
    });
  });
  const session = useSession();
  const [confirming, setConfirming] = useState(false);
  const actor = sessionActor(session.data);
  // A field seat starts, steps, and signs a checklist; it renames and deletes
  // none, so Edit (its PATCH) is not offered either.
  const mayWrite = useMayWrite();

  return (
    <QueryState
      query={detail}
      what="checklist"
      render={({ checklist, items, signoffs, path }) => {
        const counts = stepCounts(items);
        const standing = standingSignoff(signoffs);
        const locked = standing !== null;
        const removable =
          !locked &&
          actor !== null &&
          canRemoveChecklist(actor, checklist.userId) &&
          mayWrite({ method: 'DELETE', path: `/api/checklists/${checklist.id}` });
        const open = counts.total - counts.done;
        return (
          <>
            <Breadcrumb
              path={[...path, { type: 'property', id: checklist.propertyId, name: checklist.name }]}
              back={sectionHref('property', checklist.propertyId, 'work')}
            />
            <EntityHeader
              kind="Checklist"
              icon="check"
              name={checklist.name}
              mark={locked ? SIGNED_OFF_MARK : null}
              summary={[
                { label: 'Template', value: templateLabel(checklist.templateName) },
                {
                  label: 'Progress',
                  value:
                    counts.total === 0
                      ? checklistProgress(counts)
                      : `${checklistProgress(counts)} (${String(checklistPercent(counts))}%)`,
                },
                {
                  label: 'Made by',
                  value: `${shownName(checklist)} · ${formatWhen(checklist.createdAt)}`,
                  // A name and a moment read as one phrase, the room of two
                  // facts: in one a phone wrapped it into its left half.
                  wide: true,
                },
                {
                  label: 'Due by',
                  value: checklist.dueOn === null ? '' : formatDay(checklist.dueOn),
                },
                {
                  label: 'Completed',
                  value: checklist.completedAt === null ? '' : formatWhen(checklist.completedAt),
                },
                {
                  label: 'Signed off',
                  value:
                    standing === null
                      ? ''
                      : `${signerText(standing)} · ${formatWhen(standing.signedAt)}`,
                  wide: true,
                },
              ]}
              editForm={
                locked
                  ? undefined
                  : (close) => (
                      <ChecklistForm
                        initial={{ name: checklist.name, dueOn: checklist.dueOn }}
                        mutation={rename}
                        submitLabel={t('checklist_page.save_checklist')}
                        onSaved={close}
                        onCancel={close}
                      />
                    )
              }
              more={
                removable ? (
                  <button
                    className={buttons['danger']}
                    type="button"
                    aria-label={`Delete ${checklist.name}`}
                    onClick={() => {
                      setConfirming(true);
                    }}
                  >
                    <Icon name="trash" />
                    <span>{t('confirm_delete.delete')}</span>
                  </button>
                ) : undefined
              }
            />
            <PageLayout
              aside={
                <Section title={t('sign_off.customer_sign_off')}>
                  <SignOff
                    target={{ kind: 'checklist', id: checklist.id }}
                    what="checklist"
                    signoffs={signoffs}
                    openNote={
                      open === 0
                        ? ''
                        : `${String(open)} ${open === 1 ? 'step is' : 'steps are'} still open; the signature records the list as it stands.`
                    }
                  />
                </Section>
              }
            >
              <Section title={t('checklist_steps.steps')} count={items.length}>
                <ChecklistSteps
                  checklistId={checklist.id}
                  propertyId={checklist.propertyId}
                  items={items}
                  locked={locked}
                />
              </Section>
            </PageLayout>
            {confirming ? (
              <DeleteSheet
                name={checklist.name}
                remove={remove}
                onClose={() => {
                  setConfirming(false);
                }}
              >
                <p className={confirm['text']}>
                  {t('attachments.this_removes')} <strong>{checklist.name}</strong>{' '}
                  {t('checklist_page.and_its')} {items.length} {t('checklist_page.step')}
                  {items.length === 1 ? '' : 's'}
                  {t('checklist_page.ticked_or_not_the_property')}
                </p>
              </DeleteSheet>
            ) : null}
          </>
        );
      }}
    />
  );
}
