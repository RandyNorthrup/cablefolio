// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId } from 'react';
import { Link, useLocation } from 'wouter';
import { articleTemplate } from '../../shared/article-templates.ts';
import { formatDay } from '../../shared/date-format.ts';
import {
  type ArticleFolder,
  articleHref,
  type ArticleNodeType,
  articleReviewState,
  articlesByFolder,
  type ArticleSummary,
} from '../../shared/schemas/article.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { ARTICLE_DRAFT_MARK, articleReviewMark } from '../../shared/status-marks.ts';
import { useArticles, useCreateArticle } from '../api/articles.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { nodeSegment } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './Articles.module.css';
import { Icon } from './Icon.tsx';
import { type ReviewDays, useReviewDays } from './review-days.ts';
import { SectionAction } from './Section.tsx';
import { StatusMark } from './StatusMark.tsx';

// The "Docs" section on a client or a property: its knowledge-base articles,
// each a link to its editor page. "New article" makes a blank one and opens it.
// Runbooks and site summaries live here.
//
// The articles in no folder come first, then each folder under its own heading
// with how many it holds; a draft (which only its author and the managers are
// sent) says so, and an article past or near its review-by date says that too.
// Within a folder the newest edit is first.

interface ArticlesProps {
  readonly nodeType: ArticleNodeType;
  readonly nodeId: string;
}

/** A new article's placeholder title, which the editor opens on so it can be renamed. */
const UNTITLED = 'Untitled article';

function Row({ article, days }: { readonly article: ArticleSummary; readonly days: ReviewDays }) {
  const template = article.template === '' ? null : articleTemplate(article.template);
  const state = articleReviewState(article.reviewBy, days.today, days.horizon);
  // Only a review that wants doing is worth a mark in the list; the page says the rest.
  const review = state === 'overdue' || state === 'soon' ? articleReviewMark(state) : null;
  return (
    <li className={surfaces['row']}>
      <Link className={styles['open']} href={articleHref(article.id)}>
        <Icon name="file-text" size="1rem" />
        <span className={styles['title']}>{article.title}</span>
      </Link>
      <span className={styles['meta']}>
        {article.draft ? <StatusMark mark={ARTICLE_DRAFT_MARK} as="chip" /> : null}
        {review === null ? null : <StatusMark mark={review} as="chip" />}
        {template === null ? null : <span className={styles['tag']}>{template.label}</span>}
        {shownName(article) === '' ? null : <span>{shownName(article)}</span>}
        <time dateTime={article.updatedAt}>{formatDay(article.updatedAt)}</time>
      </span>
    </li>
  );
}

/** One folder's articles under its name and count; the unfiled ones are the plain list. */
function FolderGroup({
  group,
  days,
}: {
  readonly group: ArticleFolder<ArticleSummary>;
  readonly days: ReviewDays;
}) {
  const headingId = useId();
  const rows = group.articles.map((article) => (
    <Row key={article.id} article={article} days={days} />
  ));
  if (group.folder === '') {
    return (
      <ul className={surfaces['rows']} aria-label={t('articles.articles')}>
        {rows}
      </ul>
    );
  }
  return (
    <div className={styles['folder']}>
      <h3 className={styles['folder-name']}>
        {/* The list is named by the folder alone; the space reads the count apart from it. */}
        <span id={headingId}>{group.folder}</span>{' '}
        <span className={styles['count']}>{group.articles.length}</span>
      </h3>
      <ul className={surfaces['rows']} aria-labelledby={headingId}>
        {rows}
      </ul>
    </div>
  );
}

export function Articles({ nodeType, nodeId }: ArticlesProps) {
  const articles = useArticles(nodeType, nodeId);
  const create = useCreateArticle(nodeType, nodeId);
  // A field seat reads the docs and writes none.
  const mayWrite = useMayWrite();
  const writes = mayWrite({
    method: 'POST',
    path: `/api/${nodeSegment(nodeType)}/${nodeId}/articles`,
  });
  const days = useReviewDays();
  const [, navigate] = useLocation();
  const startNew = () => {
    create.mutate(
      { title: UNTITLED, body: '', template: '', folder: '', reviewBy: null, draft: false },
      {
        onSuccess: (article) => {
          navigate(articleHref(article.id));
        },
      },
    );
  };
  return (
    <div className={styles['articles']}>
      <QueryState
        query={articles}
        what="articles"
        render={({ articles: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="file-text" size="1.5rem" />
              <p>{t('articles.no_articles_yet_write_a')}</p>
            </div>
          ) : (
            articlesByFolder(list).map((group) => (
              <FolderGroup key={group.folder} group={group} days={days} />
            ))
          )
        }
      />
      {writes ? (
        <SectionAction>
          <button
            className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            disabled={create.isPending}
            onClick={startNew}
          >
            <Icon name="plus" />
            {create.isPending ? 'Adding…' : 'New article'}
          </button>
        </SectionAction>
      ) : null}
    </div>
  );
}
