// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatDay } from '../../shared/date-format.ts';
import {
  type Article,
  articlePatchSchema,
  type ArticlePatch,
  articleReviewInputSchema,
  articleReviewState,
} from '../../shared/schemas/article.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { articleReviewMark } from '../../shared/status-marks.ts';
import { useArticleReviews, useMarkArticleReviewed, useUpdateArticle } from '../api/articles.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ArticleReview.module.css';
import { TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import { useReviewDays } from './review-days.ts';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusMark } from './StatusMark.tsx';

// The "Review" section beside an article: the day it should next be read
// through and how that stands, who last marked it reviewed, and the log of
// every review. "Mark reviewed" logs the reader and sets the next date (offered
// ARTICLE_REVIEW_INTERVAL_DAYS on); "Set review date" changes the date alone.
// Both are their own writes, never part of the editor's Save, so a review made
// while the body is being edited is not undone by that Save.

/** A date input's text as the API takes it: blank is no date. */
function dateOrNull(text: string): string | null {
  return text.trim() === '' ? null : text.trim();
}

function MarkReviewedForm({
  next,
  mutation,
  onDone,
}: {
  readonly next: string;
  readonly mutation: FormMutation<{ nextReviewBy: string | null; note: string }>;
  readonly onDone: () => void;
}) {
  const [nextReviewBy, setNextReviewBy] = useState(next);
  const [note, setNote] = useState('');
  const frame = useEntityForm(
    articleReviewInputSchema,
    mutation,
    { nextReviewBy: dateOrNull(nextReviewBy), note },
    onDone,
  );
  return (
    <FormFrame {...frame} submitLabel={t('article_review.mark_reviewed')} onCancel={onDone}>
      <TextField
        label={t('article_review.next_review_by')}
        type="date"
        value={nextReviewBy}
        onChange={setNextReviewBy}
        error={frame.errors['nextReviewBy']}
        hint={t('article_review.leave_it_blank_to_set')}
      />
      <TextField
        label={t('article_review.note')}
        multiline
        value={note}
        onChange={setNote}
        error={frame.errors['note']}
        hint={t('article_review.what_was_checked_if_worth')}
      />
    </FormFrame>
  );
}

function ReviewDateForm({
  reviewBy,
  mutation,
  onDone,
}: {
  readonly reviewBy: string | null;
  readonly mutation: FormMutation<ArticlePatch>;
  readonly onDone: () => void;
}) {
  const [value, setValue] = useState(reviewBy ?? '');
  const frame = useEntityForm(
    articlePatchSchema,
    mutation,
    { reviewBy: dateOrNull(value) },
    onDone,
  );
  return (
    <FormFrame {...frame} submitLabel={t('article_review.set_review_date')} onCancel={onDone}>
      <TextField
        label={t('article_review.review_by')}
        type="date"
        value={value}
        onChange={setValue}
        error={frame.errors['reviewBy']}
        hint={t('article_review.leave_it_blank_for_no')}
      />
    </FormFrame>
  );
}

function ReviewLog({ articleId }: { readonly articleId: string }) {
  const reviews = useArticleReviews(articleId);
  return (
    <QueryState
      query={reviews}
      what="reviews"
      render={({ reviews: list }) =>
        list.length === 0 ? (
          <p className={styles['quiet']}>{t('article_review.never_reviewed_read_it_through')}</p>
        ) : (
          <ul className={surfaces['rows']} aria-label={t('article_review.reviews')}>
            {list.map((review) => (
              <li key={review.id} className={surfaces['row']}>
                <div className={surfaces['row-lines']}>
                  <p className={surfaces['row-name']}>
                    <time dateTime={review.reviewedAt}>{formatDay(review.reviewedAt)}</time>
                    {shownName(review) === '' ? null : ` by ${shownName(review)}`}
                  </p>
                  <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
                    <span>
                      {review.nextReviewBy === null
                        ? 'No next review set'
                        : `Next review by ${formatDay(review.nextReviewBy)}`}
                    </span>
                    {review.note === '' ? null : <span>{review.note}</span>}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )
      }
    />
  );
}

export function ArticleReview({ article }: { readonly article: Article }) {
  const days = useReviewDays();
  const mark = useMarkArticleReviewed(article.id);
  const setDate = useUpdateArticle(article.id);
  // A field seat reads when an article was reviewed and reviews none.
  const mayWrite = useMayWrite();
  const reviews =
    mayWrite({ method: 'POST', path: `/api/articles/${article.id}/reviews` }) &&
    mayWrite({ method: 'PATCH', path: `/api/articles/${article.id}` });
  const [open, setOpen] = useState<'mark' | 'date' | null>(null);
  const close = () => {
    setOpen(null);
  };
  const state = articleReviewMark(articleReviewState(article.reviewBy, days.today, days.horizon));
  return (
    <Section
      title={t('article_review.review')}
      actions={
        reviews ? (
          <>
            <button
              className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                setOpen('mark');
              }}
            >
              <Icon name="check" />
              {t('article_review.mark_reviewed')}
            </button>
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                setOpen('date');
              }}
            >
              <Icon name="clock" />
              {t('article_review.set_review_date')}
            </button>
          </>
        ) : undefined
      }
    >
      <div className={styles['review']}>
        <dl className={styles['facts']}>
          <div>
            <dt>{t('article_review.review_by')}</dt>
            <dd>
              {article.reviewBy === null ? (
                'No date set'
              ) : (
                <>
                  <time dateTime={article.reviewBy}>{formatDay(article.reviewBy)}</time>
                  {state === null ? null : <StatusMark mark={state} as="chip" />}
                </>
              )}
            </dd>
          </div>
          <div>
            <dt>{t('article_review.last_reviewed')}</dt>
            <dd>
              {article.reviewedAt === null
                ? 'Never'
                : `${formatDay(article.reviewedAt)}${article.reviewedBy === '' ? '' : ` by ${article.reviewedBy}`}`}
            </dd>
          </div>
        </dl>
        <ReviewLog articleId={article.id} />
      </div>
      {open === 'mark' ? (
        <Sheet title={t('article_review.mark_reviewed')} onClose={close} initialFocus="first-field">
          <MarkReviewedForm next={days.next} mutation={mark} onDone={close} />
        </Sheet>
      ) : null}
      {open === 'date' ? (
        <Sheet
          title={t('article_review.set_review_date')}
          onClose={close}
          initialFocus="first-field"
        >
          <ReviewDateForm reviewBy={article.reviewBy} mutation={setDate} onDone={close} />
        </Sheet>
      ) : null}
    </Section>
  );
}
