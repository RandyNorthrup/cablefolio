// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Icon } from '../../../src/components/Icon.tsx';
import { HELP_DIR, KB_CATEGORIES, type KbCategory } from '../../content/kb.ts';
import { documentText, faqsFromMarkdown, howTos } from '../documents.ts';
import { categoryPath, type KbArticle } from '../kb.ts';
import { blocksMarkdown } from '../markdown.ts';
import { Blocks } from '../render/blocks.tsx';
import { PageHeader, RelatedLinks } from '../render/parts.tsx';
import { faqPage, howTo, SEARCH_QUERY_PARAMETER, techArticle } from '../seo.ts';
import { heading, linkList, twin } from '../twin.ts';
import type { BuildContext } from '../context.ts';
import type { Crumb, PageDraft } from '../model.ts';

// The help center: its home with every category, a page per category, an
// article per guide or help file (with its breadcrumb, an "On this page"
// list, the previous and next articles, "Was this helpful?", and a way to
// contact support), and the search page. Articles are the same Markdown the
// in-app guide is built from (site/src/kb.ts).

const BRAND = ' | Cablefolio Help';
const HELP_CRUMB: Crumb = { name: 'Help center', path: '/help/' };
export const SEARCH_PATH = '/help/search/';
const SUPPORT_HREF = '/support/';

function SearchForm({ id }: { readonly id: string }) {
  return (
    <form
      className="search-form"
      action={SEARCH_PATH}
      method="get"
      role="search"
      aria-label="Search the help center"
    >
      <label htmlFor={id}>Search the help center</label>
      <div className="search-row">
        <input id={id} name={SEARCH_QUERY_PARAMETER} type="search" autoComplete="off" />
        <button type="submit" className="button button-primary">
          <Icon name="search" size="1.1rem" />
          <span>Search</span>
        </button>
      </div>
    </form>
  );
}

function SupportBox() {
  return (
    <aside className="support-box" aria-label="Contact support">
      <Icon name="mail" size="1.25rem" />
      <div>
        <p className="support-box-title">Still need help?</p>
        <p>
          <a href={SUPPORT_HREF}>Contact support</a> — a person who works on Cablefolio answers.
        </p>
      </div>
    </aside>
  );
}

function articlesOf(context: BuildContext, category: KbCategory): KbArticle[] {
  return context.articles.filter((article) => article.category.slug === category.slug);
}

function helpHome(context: BuildContext): PageDraft {
  return {
    path: '/help/',
    title: `Cablefolio help center: guides, answers, and troubleshooting${BRAND}`,
    name: 'Help center',
    description:
      'Cablefolio’s help center: the complete user guide, getting-started and how-to articles, frequently asked questions, and troubleshooting, with search and support.',
    group: 'Help center',
    kicker: 'Help center',
    crumbs: [],
    sources: ['site/content/kb.ts'],
    indexable: true,
    jsonLd: [],
    body: () => (
      <>
        <PageHeader
          kicker="Help center"
          title="How can we help?"
          lead="The complete Cablefolio guide — the same one the app carries — with getting-started articles, answers, and troubleshooting."
        >
          <SearchForm id="help-search" />
        </PageHeader>
        <div className="container section">
          <ul className="categories" aria-label="Help categories">
            {KB_CATEGORIES.map((category) => (
              <li key={category.slug} className="category">
                <h2>
                  <a href={categoryPath(category)}>{category.name}</a>
                </h2>
                <p>{category.description}</p>
                <ul>
                  {articlesOf(context, category).map((article) => (
                    <li key={article.slug}>
                      <a href={article.path}>{article.title}</a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <SupportBox />
        </div>
      </>
    ),
    markdown: () =>
      twin([
        heading(1, 'Cablefolio help center'),
        ...KB_CATEGORIES.map((category) =>
          [
            heading(2, category.name),
            category.description,
            linkList(
              articlesOf(context, category).map((article) => ({
                label: article.title,
                href: article.path,
                text: article.summary,
              })),
            ),
          ].join('\n\n'),
        ),
      ]),
  };
}

function categoryPage(context: BuildContext, category: KbCategory): PageDraft {
  const articles = articlesOf(context, category);
  return {
    path: categoryPath(category),
    title: `${category.name}${BRAND}`,
    name: category.name,
    description: `${category.description} Guides and answers from the Cablefolio help center.`,
    group: 'Help center',
    kicker: 'Help center',
    crumbs: [HELP_CRUMB],
    sources: ['site/content/kb.ts', ...articles.map((article) => article.file)],
    indexable: true,
    jsonLd: [],
    body: () => (
      <>
        <PageHeader kicker="Help center" title={category.name} lead={category.description} />
        <div className="container section">
          <ul className="article-list" aria-label={`${category.name} articles`}>
            {articles.map((article) => (
              <li key={article.slug}>
                <h2>
                  <a href={article.path}>{article.title}</a>
                </h2>
                <p>{article.summary}</p>
              </li>
            ))}
          </ul>
          <SupportBox />
        </div>
      </>
    ),
    markdown: () =>
      twin([
        heading(1, category.name),
        category.description,
        linkList(
          articles.map((article) => ({
            label: article.title,
            href: article.path,
            text: article.summary,
          })),
        ),
      ]),
  };
}

function articlePage(context: BuildContext, article: KbArticle, index: number): PageDraft {
  const previous = context.articles[index - 1];
  const next = context.articles[index + 1];
  const updated = context.lastmod([article.file]);
  const steps = howTos(article.blocks);
  const text = documentText(article.blocks);
  const isFaq = article.file === `${HELP_DIR}/faq.md`;
  const siblings = articlesOf(context, article.category);
  return {
    path: article.path,
    title: `${article.title}${BRAND}`,
    name: article.title,
    description: article.summary,
    group: 'Help center',
    kicker: article.category.name,
    crumbs: [HELP_CRUMB, { name: article.category.name, path: categoryPath(article.category) }],
    sources: [article.file],
    indexable: true,
    jsonLd: [
      techArticle({
        path: article.path,
        headline: article.title,
        description: article.summary,
        section: article.category.name,
        lastmod: updated,
        wordCount: text.split(' ').length,
      }),
      ...steps.map((each) => howTo(article.path, each)),
      ...(isFaq ? [faqPage(article.path, faqsFromMarkdown(context.read(article.file)))] : []),
    ],
    body: (resolve) => (
      <div className="container article-layout">
        <article className="prose article" data-source={article.file}>
          <p className="kicker">{article.category.name}</p>
          <h1>{article.title}</h1>
          <p className="updated">
            Updated <time dateTime={updated}>{updated}</time>
          </p>
          <Blocks blocks={article.blocks} resolve={resolve} />
          <div className="helpful" data-helpful={article.path} hidden>
            <p className="helpful-question" id={`helpful-${article.slug}`}>
              Was this helpful?
            </p>
            <div
              className="helpful-buttons"
              role="group"
              aria-labelledby={`helpful-${article.slug}`}
            >
              <button
                type="button"
                className="button button-secondary button-small"
                data-helpful-answer="yes"
              >
                Yes
              </button>
              <button
                type="button"
                className="button button-secondary button-small"
                data-helpful-answer="no"
              >
                No
              </button>
            </div>
            <p className="helpful-thanks" role="status" />
          </div>
          <SupportBox />
          <nav className="pager" aria-label="Previous and next articles">
            {previous === undefined ? (
              <span />
            ) : (
              <a className="pager-link" href={previous.path} rel="prev">
                <Icon name="chevron-left" size="1rem" />
                <span>
                  <span className="pager-label">Previous</span> {previous.title}
                </span>
              </a>
            )}
            {next === undefined ? null : (
              <a className="pager-link pager-next" href={next.path} rel="next">
                <span>
                  <span className="pager-label">Next</span> {next.title}
                </span>
                <Icon name="chevron-right" size="1rem" />
              </a>
            )}
          </nav>
        </article>
        <aside className="aside article-aside">
          {article.sections.length === 0 ? null : (
            <nav className="toc" aria-label="On this page">
              <h2>On this page</h2>
              <ul>
                {article.sections.map((section) => (
                  <li key={section.slug}>
                    <a href={`#${section.slug}`}>{section.title}</a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <RelatedLinks
            title={article.category.name}
            links={siblings.map((each) => ({ href: each.path, label: each.title }))}
          />
        </aside>
      </div>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, article.title),
        `Category: ${article.category.name}. Updated ${updated}.`,
        blocksMarkdown(article.blocks, resolve),
        heading(2, 'More help'),
        linkList([
          ...(next === undefined ? [] : [{ label: `Next: ${next.title}`, href: next.path }]),
          { label: 'Contact support', href: SUPPORT_HREF },
        ]),
      ]),
  };
}

function searchPage(context: BuildContext): PageDraft {
  return {
    path: SEARCH_PATH,
    title: `Search the help center${BRAND}`,
    name: 'Search',
    description:
      'Search Cablefolio’s help center and website: guides, answers, features, and pricing.',
    group: 'Help center',
    kicker: 'Help center',
    crumbs: [HELP_CRUMB],
    sources: ['site/content/kb.ts'],
    indexable: false,
    jsonLd: [],
    body: () => (
      <>
        <PageHeader
          kicker="Help center"
          title="Search"
          lead="Find a guide, an answer, or a page of the site."
        >
          <SearchForm id="search-page" />
        </PageHeader>
        <div className="container section">
          <section
            className="search-results"
            aria-labelledby="results-title"
            data-search-results
            hidden
          >
            <h2 id="results-title">Results</h2>
            <p className="search-count" role="status" />
            <ol className="article-list" />
          </section>
          <section aria-labelledby="all-articles">
            <h2 id="all-articles">Every article</h2>
            <ul className="article-list compact">
              {context.articles.map((article) => (
                <li key={article.slug}>
                  <a href={article.path}>{article.title}</a>
                  <span className="muted"> — {article.category.name}</span>
                </li>
              ))}
            </ul>
          </section>
          <SupportBox />
        </div>
      </>
    ),
    markdown: () => twin([heading(1, 'Search the help center')]),
  };
}

export function helpPages(context: BuildContext): PageDraft[] {
  return [
    helpHome(context),
    ...KB_CATEGORIES.map((category) => categoryPage(context, category)),
    ...context.articles.map((article, index) => articlePage(context, article, index)),
    searchPage(context),
  ];
}
