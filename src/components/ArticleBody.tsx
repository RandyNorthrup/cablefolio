// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode } from 'react';
import { Link } from 'wouter';
import {
  type ArticleBlock,
  headingSlug,
  type InlineSpan,
  type LinkSpan,
  type ListBlock,
  parseArticle,
} from '../../shared/article-body.ts';
import { t } from '../i18n/index.ts';
import styles from './ArticleBody.module.css';

// Renders Markdown as React elements: an article's body, or one of the app's
// own documents (the user guide, the trust pages, the changelog), whose blocks
// were parsed at build time (scripts/vite-markdown.ts). Because the text is
// turned into a closed set of blocks and spans first (shared/article-body.ts)
// and each is rendered as a real element, the platform escapes every piece of
// text — no dangerouslySetInnerHTML, so nothing in a body can become markup
// here. Keys are built off the parse position (stable across renders of the
// same text) in a separate step, so no key is the map index itself.

/** A link: this app's own paths move within it, an anchor scrolls, an https address opens apart. */
function LinkView({ span }: { readonly span: LinkSpan }) {
  if (span.href.startsWith('/')) {
    return (
      <Link className={styles['link']} href={span.href}>
        <Spans spans={span.spans} />
      </Link>
    );
  }
  return (
    <a
      className={styles['link']}
      href={span.href}
      {...(span.href.startsWith('#') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
    >
      <Spans spans={span.spans} />
    </a>
  );
}

function SpanView({ span }: { readonly span: InlineSpan }): ReactNode {
  switch (span.kind) {
    case 'text': {
      return span.text;
    }
    case 'code': {
      return <code className={styles['code']}>{span.text}</code>;
    }
    case 'strong': {
      return (
        <strong>
          <Spans spans={span.spans} />
        </strong>
      );
    }
    case 'em': {
      return (
        <em>
          <Spans spans={span.spans} />
        </em>
      );
    }
    case 'link': {
      return <LinkView span={span} />;
    }
  }
}

function Spans({ spans }: { readonly spans: readonly InlineSpan[] }) {
  const keyed = spans.map((span, index) => ({ key: `s${String(index)}`, span }));
  return (
    <>
      {keyed.map((entry) => (
        <SpanView key={entry.key} span={entry.span} />
      ))}
    </>
  );
}

function Lines({ lines }: { readonly lines: readonly (readonly InlineSpan[])[] }) {
  const keyed = lines.map((line, index) => ({ key: `l${String(index)}`, line }));
  return (
    <>
      {keyed.map((entry, index) => (
        <span key={entry.key}>
          {index === 0 ? null : <br />}
          <Spans spans={entry.line} />
        </span>
      ))}
    </>
  );
}

function List({ block }: { readonly block: ListBlock }) {
  const keyed = block.items.map((item, index) => ({ key: `i${String(index)}`, item }));
  const items = keyed.map((entry) => (
    <li key={entry.key}>
      <Spans spans={entry.item.spans} />
      {entry.item.sublist === null ? null : <List block={entry.item.sublist} />}
    </li>
  ));
  return block.kind === 'bullets' ? (
    <ul className={styles['list']}>{items}</ul>
  ) : (
    <ol className={styles['list']}>{items}</ol>
  );
}

/** The heading element for each rendered level; deeper than the scale stops at h6. */
const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

interface HeadingProps {
  readonly level: number;
  readonly spans: readonly InlineSpan[];
  /** Added to the Markdown level: an article's `#` sits under the page's own title. */
  readonly offset: number;
  /** Give the heading its anchor, so a link can open the page at it. */
  readonly anchored: boolean;
}

function Heading({ level, spans, offset, anchored }: HeadingProps) {
  const rendered = Math.min(level + offset, HEADING_TAGS.length);
  const Tag = HEADING_TAGS[rendered - 1] ?? 'h6';
  const look = styles[Tag === 'h2' || Tag === 'h3' ? Tag : 'h4'];
  return (
    <Tag
      className={`${look ?? ''} ${anchored ? (styles['anchored'] ?? '') : ''}`}
      {...(anchored ? { id: headingSlug(spans) } : {})}
    >
      <Spans spans={spans} />
    </Tag>
  );
}

interface BlockProps {
  readonly block: ArticleBlock;
  readonly offset: number;
  readonly anchored: boolean;
}

function BlockView({ block, offset, anchored }: BlockProps): ReactNode {
  switch (block.kind) {
    case 'heading': {
      return (
        <Heading level={block.level} spans={block.spans} offset={offset} anchored={anchored} />
      );
    }
    case 'paragraph': {
      return (
        <p className={styles['p']}>
          <Lines lines={block.lines} />
        </p>
      );
    }
    case 'quote': {
      return (
        <blockquote className={styles['quote']}>
          <Lines lines={block.lines} />
        </blockquote>
      );
    }
    case 'code': {
      return (
        <pre className={styles['pre']}>
          <code>{block.text}</code>
        </pre>
      );
    }
    case 'bullets':
    case 'ordered': {
      return <List block={block} />;
    }
  }
}

function Blocks({
  blocks,
  offset,
  anchored,
}: {
  readonly blocks: readonly ArticleBlock[];
  readonly offset: number;
  readonly anchored: boolean;
}) {
  const keyed = blocks.map((block, index) => ({ key: `b${String(index)}`, block }));
  return (
    <div className={styles['body']}>
      {keyed.map((entry) => (
        <BlockView key={entry.key} block={entry.block} offset={offset} anchored={anchored} />
      ))}
    </div>
  );
}

/** Heading levels an article's `#` starts at: the page has its own title above it. */
const ARTICLE_HEADING_OFFSET = 1;

export function ArticleBody({ body }: { readonly body: string }) {
  const blocks = parseArticle(body);
  if (blocks.length === 0) {
    return <p className={styles['empty']}>{t('article_body.nothing_written_yet')}</p>;
  }
  return <Blocks blocks={blocks} offset={ARTICLE_HEADING_OFFSET} anchored={false} />;
}

interface DocumentBodyProps {
  /** Blocks parsed in document mode, at build time. */
  readonly blocks: readonly ArticleBlock[];
  /** Added to each heading's level; 0 when `##` is the page's second level. */
  readonly headingOffset?: number;
}

/** One of the app's own documents: anchored headings, so the guide can link to a section. */
export function DocumentBody({ blocks, headingOffset = 0 }: DocumentBodyProps) {
  return <Blocks blocks={blocks} offset={headingOffset} anchored />;
}
