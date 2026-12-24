// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type RefObject, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import {
  ARTICLE_IMPORT_ACCEPT,
  importExtensionOf,
  importFileToArticleBody,
  isImportableFilename,
} from '../../shared/article-import.ts';
import { ARTICLE_TEMPLATES, articleTemplate } from '../../shared/article-templates.ts';
import { ARTICLE_BODY_MAX_LENGTH, ARTICLE_FOLDER_MAX_LENGTH } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { sectionHref } from '../../shared/navigation.ts';
import { canReadDraft } from '../../shared/roles.ts';
import { type Article } from '../../shared/schemas/article.ts';
import { ARTICLE_DRAFT_MARK } from '../../shared/status-marks.ts';
import { useArticle, useArticles, useDeleteArticle, useUpdateArticle } from '../api/articles.ts';
import { useClientTree } from '../api/hooks.ts';
import { sessionActor, useMayWrite, useSession } from '../auth/session.ts';
import { ArticleBody } from '../components/ArticleBody.tsx';
import { ArticleReview } from '../components/ArticleReview.tsx';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import fields from '../components/form/fields.module.css';
import { CheckboxField, FormActions, SelectField, TextField } from '../components/form/fields.tsx';
import { Icon } from '../components/Icon.tsx';
import { MoreActions } from '../components/MoreActions.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { Relationships } from '../components/Relationships.tsx';
import { Section } from '../components/Section.tsx';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { StatusMark } from '../components/StatusMark.tsx';
import { Toolbar } from '../components/Toolbar.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ArticlePage.module.css';
import { QueryState } from './query-state.tsx';
import type { PathEntry } from '../../shared/schemas/common.ts';

// An article: read first, with its form behind Edit. The form is a title, a
// folder (one level; the node's existing folders are offered), a Markdown body
// typed into a text box with a preview beside it, a starting template while the
// article is still empty, a document import, and a draft state that only its
// author and the managers can read. The body is Markdown text, escaped on render
// by ArticleBody, so nothing typed here becomes markup. A PDF is a plain link to
// the export route. The page is lazy: it is opened from an "Articles" section,
// not on the way round a site.
//
// Its review (the date, who last read it through, the log) sits beside it in
// ArticleReview, and a draft is linked to nothing until it is published.

interface ArticlePageProps {
  readonly id: string;
}

const TEMPLATE_OPTIONS = [
  { value: '', label: 'Blank' },
  ...ARTICLE_TEMPLATES.map((template) => ({ value: template.key, label: template.label })),
];

/** The page an article belongs to: its property's, or its client's when it has none. */
function homeOf(article: Article): {
  readonly nodeType: 'client' | 'property';
  readonly nodeId: string;
} {
  return article.propertyId === null
    ? { nodeType: 'client', nodeId: article.clientId }
    : { nodeType: 'property', nodeId: article.propertyId };
}

/** The placeholder title a new article opens on; a template or a save replaces it. */
const UNTITLED = 'Untitled article';

/**
 * The trail to the article, the one every node page wears: the client, its
 * property when the article is a property's, then the article. The names come
 * from the client's tree, which the rail beside the page has already fetched.
 * Until it is in, the page links back to the node it belongs to, so the way
 * back is never missing.
 */
function ArticleTrail({ article, title }: { readonly article: Article; readonly title: string }) {
  const tree = useClientTree(article.clientId).data;
  const { nodeType, nodeId } = homeOf(article);
  const property = tree?.properties.find((entry) => entry.property.id === article.propertyId);
  if (tree === undefined || (article.propertyId !== null && property === undefined)) {
    return (
      <Link className={styles['back']} href={sectionHref(nodeType, nodeId, 'files')}>
        <Icon name="arrow-left" size="1rem" />
        <span>
          {t('article_page.back_to_the')} {nodeType}
        </span>
      </Link>
    );
  }
  const path: PathEntry[] = [{ type: 'client', id: tree.client.id, name: tree.client.name }];
  if (property !== undefined) {
    path.push({ type: 'property', id: property.property.id, name: property.property.name });
  }
  // The article itself ends the trail, unlinked; its type is the node it sits under.
  path.push({ type: nodeType, id: article.id, name: title });
  return <Breadcrumb path={path} back={sectionHref(nodeType, nodeId, 'files')} />;
}

/** The folders already in use beside this article, by name, for the folder field to offer. */
function useFolderNames(nodeType: 'client' | 'property', nodeId: string): string[] {
  const siblings = useArticles(nodeType, nodeId).data?.articles ?? [];
  return [...new Set(siblings.map((entry) => entry.folder).filter((name) => name !== ''))].toSorted(
    (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }),
  );
}

interface EditorProps {
  readonly article: Article;
  /** Back to the article as it reads: after a save, or with the edits given up. */
  readonly onDone: () => void;
}

/** Whether the body is shown as it is typed, or as it will read. */
type Face = 'write' | 'preview';

function Editor({ article, onDone }: EditorProps) {
  // The button that opened the form left with it, so typing starts in the form.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.querySelector('input')?.focus();
  }, []);
  const update = useUpdateArticle(article.id);
  const [title, setTitle] = useState(article.title);
  const [body, setBody] = useState(article.body);
  const [template, setTemplate] = useState(article.template);
  const [folder, setFolder] = useState(article.folder);
  const [draft, setDraft] = useState(article.draft);
  const [face, setFace] = useState<Face>('write');
  const [importNote, setImportNote] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [folderError, setFolderError] = useState<string | undefined>();
  const [discarding, setDiscarding] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const { nodeType, nodeId } = homeOf(article);
  const folders = useFolderNames(nodeType, nodeId);
  // Whether this reader may make it a draft or publish it: its author or a
  // manager.
  const me = sessionActor(useSession().data);
  const mayDraft = me !== null && canReadDraft(me, article.userId);
  const dirty =
    title !== article.title ||
    body !== article.body ||
    template !== article.template ||
    folder.trim() !== article.folder ||
    draft !== article.draft;
  const fresh = body.trim() === '';

  const applyTemplate = (key: string) => {
    setTemplate(key);
    const chosen = articleTemplate(key);
    if (chosen === null) {
      return;
    }
    setBody(chosen.body);
    if (title.trim() === '' || title === UNTITLED) {
      setTitle(chosen.title);
    }
  };

  const save = () => {
    if (title.trim() === '') {
      setError('A title is needed.');
      return;
    }
    if (folder.trim().length > ARTICLE_FOLDER_MAX_LENGTH) {
      setFolderError(`A folder name is at most ${String(ARTICLE_FOLDER_MAX_LENGTH)} characters.`);
      return;
    }
    setError(undefined);
    setFolderError(undefined);
    update.mutate(
      { title: title.trim(), body, template, folder: folder.trim(), draft },
      {
        onSuccess: onDone,
        onError: (failure: Error) => {
          setError(failure.message);
        },
      },
    );
  };

  const importFrom = async (file: File) => {
    setImportNote('');
    if (!isImportableFilename(file.name)) {
      setImportNote('That file type cannot be imported.');
      return;
    }
    try {
      const extension = importExtensionOf(file.name);
      const text = extension === 'pdf' ? null : await file.text();
      const result = importFileToArticleBody(file.name, text);
      if (result.body !== '') {
        setBody((current) => {
          const next = current.trim() === '' ? result.body : `${current}\n\n${result.body}`;
          return next.slice(0, ARTICLE_BODY_MAX_LENGTH);
        });
      }
      setImportNote(result.note);
    } catch {
      setImportNote('The file could not be read.');
    }
  };

  return (
    <Section title={t('article_page.edit_article')}>
      <form
        ref={formRef}
        className={styles['form']}
        aria-label={t('article_page.edit_article')}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className={fields['pairs']}>
          <TextField
            label={t('attachments.title')}
            value={title}
            onChange={setTitle}
            required
            error={error}
          />
          <TextField
            label={t('backup_form.folder')}
            value={folder}
            onChange={setFolder}
            list={folders}
            error={folderError}
            hint={t('article_page.pick_one_this_list_already')}
          />
          {fresh ? (
            <SelectField
              label={t('article_page.start_from_a_template')}
              value={template}
              onChange={applyTemplate}
              options={TEMPLATE_OPTIONS}
              hint={t('article_page.templates_fill_the_body_while')}
            />
          ) : null}
          {mayDraft ? (
            <CheckboxField
              label={t('article_page.draft_only_you_and_the')}
              checked={draft}
              onChange={setDraft}
            />
          ) : null}
        </div>
        <Toolbar
          label={t('article_page.body_toolbar')}
          end={
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                fileInput.current?.click();
              }}
            >
              <Icon name="upload" />
              {t('article_page.import_from_file')}
            </button>
          }
        >
          <SegmentedControl<Face>
            label={t('article_page.body_shown_as')}
            value={face}
            onChange={setFace}
            options={[
              { value: 'write', label: t('article_page.write') },
              { value: 'preview', label: t('article_page.preview') },
            ]}
          />
        </Toolbar>
        <input
          ref={fileInput}
          className={surfaces['file-input']}
          type="file"
          tabIndex={-1}
          aria-label={t('article_page.choose_a_file_to_import')}
          accept={ARTICLE_IMPORT_ACCEPT}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) {
              void importFrom(file);
            }
          }}
        />
        {importNote === '' ? null : (
          <p className={styles['note']} role="status">
            {importNote}
          </p>
        )}
        {face === 'preview' ? (
          <div className={styles['preview']}>
            <ArticleBody body={body} />
          </div>
        ) : (
          <textarea
            className={styles['body']}
            aria-label={t('article_page.body_markdown')}
            value={body}
            rows={18}
            maxLength={ARTICLE_BODY_MAX_LENGTH}
            onChange={(event) => {
              setBody(event.target.value);
            }}
          />
        )}
        <p className={styles['hint']}>
          {t('article_page.markdown')} <code>{t('article_page.heading')}</code>,{' '}
          <code>{t('article_page.bullet')}</code>, <code>{t('article_page.bold')}</code>,{' '}
          <code>{t('article_page.italic')}</code>, <code>{t('article_page.code')}</code>
          {t('article_page.links_and_images_are_not')}
        </p>
        <FormActions
          submitLabel={t('article_page.save')}
          pending={update.isPending}
          // The same words saved again would date the article today and move it
          // to the top of its list.
          disabled={!dirty}
          onCancel={() => {
            if (dirty) {
              setDiscarding(true);
            } else {
              onDone();
            }
          }}
        />
      </form>
      {discarding ? (
        <ConfirmSheet
          title={t('ports_page.discard_changes')}
          confirmLabel={t('sheet.discard')}
          onConfirm={onDone}
          onClose={() => {
            setDiscarding(false);
          }}
        >
          <p>{t('article_page.your_edits_are_not_saved')}</p>
        </ConfirmSheet>
      ) : null}
    </Section>
  );
}

/** What can be done to the whole article, at the end of its name's row. */
function ArticleActions({
  article,
  editRef,
  onEdit,
}: {
  readonly article: Article;
  readonly editRef: RefObject<HTMLButtonElement | null>;
  /** Absent for an account that may not change it (a field seat). */
  readonly onEdit?: (() => void) | undefined;
}) {
  const remove = useDeleteArticle();
  const [, navigate] = useLocation();
  const [removing, setRemoving] = useState(false);
  const { nodeType, nodeId } = homeOf(article);
  return (
    <>
      {onEdit === undefined ? null : (
        <button ref={editRef} className={buttons['secondary']} type="button" onClick={onEdit}>
          <Icon name="pencil" />
          {t('article_page.edit_article')}
        </button>
      )}
      <a
        className={buttons['secondary']}
        href={`/api/articles/${article.id}/pdf`}
        target="_blank"
        rel="noreferrer"
      >
        <Icon name="download" />
        {t('article_page.pdf')}
      </a>
      {onEdit === undefined ? null : (
        <MoreActions>
          <button
            className={buttons['danger']}
            type="button"
            onClick={() => {
              setRemoving(true);
            }}
          >
            <Icon name="trash" />
            <span>{t('confirm_delete.delete')}</span>
          </button>
        </MoreActions>
      )}
      {removing ? (
        <ConfirmSheet
          title={t('article_page.delete_article')}
          confirmLabel={remove.isPending ? 'Deleting…' : 'Delete'}
          disabled={remove.isPending}
          error={remove.error?.message}
          onConfirm={() => {
            remove.mutate(article.id, {
              onSuccess: () => {
                navigate(sectionHref(nodeType, nodeId, 'files'));
              },
            });
          }}
          onClose={() => {
            setRemoving(false);
          }}
        >
          <p>
            <strong>{article.title}</strong> {t('article_page.will_be_removed_from_this')}{' '}
            {nodeType}.
          </p>
        </ConfirmSheet>
      ) : null}
    </>
  );
}

/** "Runbooks · Started from: Reboot order · Edited Dec 23, 2026": what the article is, in a line. */
function articleFacts(article: Article): string {
  const template = articleTemplate(article.template)?.label ?? article.template;
  return [
    article.folder,
    template === '' ? '' : `${t('article_page.started_from')} ${template}`,
    t('article_page.edited_on', { day: formatDay(article.updatedAt) }),
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * An article opens as it reads. Edit turns it into its form, and a save turns it
 * back; one with nothing in it yet opens ready to type.
 */
function ArticleView({ article, writes }: { readonly article: Article; readonly writes: boolean }) {
  const [editing, setEditing] = useState(writes && article.body.trim() === '');
  // The form takes the focus with it when it closes; the way back in gets it.
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) {
      editRef.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);
  const title = article.title.trim() === '' ? UNTITLED : article.title;
  return (
    <PageLayout
      readable
      head={
        <>
          <ArticleTrail article={article} title={title} />
          <PageHeader
            title={title}
            help={article.draft ? <StatusMark mark={ARTICLE_DRAFT_MARK} as="chip" /> : undefined}
            lead={
              article.draft ? t('article_page.only_you_and_the_managers') : articleFacts(article)
            }
            // While it is being edited, the form's own Save and Cancel are the
            // two things to do.
            actions={
              editing ? undefined : (
                <ArticleActions
                  article={article}
                  editRef={editRef}
                  onEdit={
                    writes
                      ? () => {
                          setEditing(true);
                        }
                      : undefined
                  }
                />
              )
            }
          />
        </>
      }
      aside={
        <>
          <ArticleReview article={article} />
          {article.draft ? (
            // A draft is no relationship's end: a link is read by everyone
            // who can see its other end, and a draft by a few.
            <Section title={t('relationships.relationships')}>
              <p className={styles['hint']}>{t('article_page.a_draft_is_linked_to')}</p>
            </Section>
          ) : (
            <Relationships type="article" id={article.id} />
          )}
        </>
      }
    >
      {editing ? (
        <Editor
          article={article}
          onDone={() => {
            setEditing(false);
          }}
        />
      ) : (
        <div className={`${surfaces['card'] ?? ''} ${styles['reading'] ?? ''}`}>
          {article.body.trim() === '' ? (
            <p className={styles['hint']}>{t('article_page.nothing_written_yet')}</p>
          ) : (
            <ArticleBody body={article.body} />
          )}
        </div>
      )}
    </PageLayout>
  );
}

export function ArticlePage({ id }: ArticlePageProps) {
  const article = useArticle(id);
  const mayWrite = useMayWrite();
  const writes = mayWrite({ method: 'PATCH', path: `/api/articles/${id}` });
  useReportCurrentClient(article.data?.clientId ?? null);
  useDocumentTitle(article.data?.title);
  return (
    <QueryState
      query={article}
      what="article"
      render={(data) => <ArticleView key={data.id} article={data} writes={writes} />}
    />
  );
}
