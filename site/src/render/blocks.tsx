// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type ArticleBlock,
  headingSlug,
  type InlineSpan,
  type ListBlock,
} from '../../../shared/article-body.ts';
import type { LinkResolver } from '../links.ts';
import type { ReactNode } from 'react';

// The site's renderer for parsed Markdown blocks (shared/article-body.ts),
// drawn to static HTML at build time. The app draws the same blocks with
// src/components/ArticleBody.tsx, which routes links inside the SPA and
// styles them with CSS Modules; the site needs plain anchors whose addresses
// go through the site's link resolver (site/src/links.ts) and its global
// stylesheet, so it has this small renderer of its own over the same blocks.
// Every piece of text is a React text node, so the platform escapes it.

function keyed<T>(items: readonly T[], prefix: string): { key: string; item: T }[] {
  return items.map((item, index) => ({ key: `${prefix}${String(index)}`, item }));
}

function Span({
  span,
  resolve,
}: {
  readonly span: InlineSpan;
  readonly resolve: LinkResolver;
}): ReactNode {
  switch (span.kind) {
    case 'text': {
      return span.text;
    }
    case 'code': {
      return <code>{span.text}</code>;
    }
    case 'strong': {
      return (
        <strong>
          <Spans spans={span.spans} resolve={resolve} />
        </strong>
      );
    }
    case 'em': {
      return (
        <em>
          <Spans spans={span.spans} resolve={resolve} />
        </em>
      );
    }
    case 'link': {
      const href = resolve(span.href);
      if (href === null) {
        return <Spans spans={span.spans} resolve={resolve} />;
      }
      return (
        <a href={href} {...(href.startsWith('https://') ? { rel: 'noopener' } : {})}>
          <Spans spans={span.spans} resolve={resolve} />
        </a>
      );
    }
  }
}

export function Spans({
  spans,
  resolve,
}: {
  readonly spans: readonly InlineSpan[];
  readonly resolve: LinkResolver;
}) {
  return (
    <>
      {keyed(spans, 's').map(({ key, item }) => (
        <Span key={key} span={item} resolve={resolve} />
      ))}
    </>
  );
}

function List({ block, resolve }: { readonly block: ListBlock; readonly resolve: LinkResolver }) {
  const items = keyed(block.items, 'i').map(({ key, item }) => (
    <li key={key}>
      <Spans spans={item.spans} resolve={resolve} />
      {item.sublist === null ? null : <List block={item.sublist} resolve={resolve} />}
    </li>
  ));
  return block.kind === 'bullets' ? <ul>{items}</ul> : <ol>{items}</ol>;
}

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

interface BlockProps {
  readonly block: ArticleBlock;
  readonly resolve: LinkResolver;
  readonly offset: number;
  /** The heading's anchor, when the block is a heading. */
  readonly anchor: string;
}

function Block({ block, resolve, offset, anchor }: BlockProps): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Tag = HEADING_TAGS[Math.min(block.level + offset, HEADING_TAGS.length) - 1] ?? 'h6';
      return (
        <Tag id={anchor}>
          <Spans spans={block.spans} resolve={resolve} />
        </Tag>
      );
    }
    case 'paragraph': {
      return (
        <p>
          {keyed(block.lines, 'l').map(({ key, item }, index) => (
            <span key={key}>
              {index === 0 ? null : <br />}
              <Spans spans={item} resolve={resolve} />
            </span>
          ))}
        </p>
      );
    }
    case 'quote': {
      return (
        <blockquote>
          {keyed(block.lines, 'q').map(({ key, item }) => (
            <p key={key}>
              <Spans spans={item} resolve={resolve} />
            </p>
          ))}
        </blockquote>
      );
    }
    case 'code': {
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
    }
    case 'bullets':
    case 'ordered': {
      return <List block={block} resolve={resolve} />;
    }
  }
}

interface BlocksProps {
  readonly blocks: readonly ArticleBlock[];
  readonly resolve: LinkResolver;
  /** Added to each heading's level: 0 when `##` is the page's second level. */
  readonly offset?: number;
  /**
   * Put before every heading's anchor where one page draws several documents
   * whose headings repeat (each release's "Changed"), so no id is used twice.
   */
  readonly anchorPrefix?: string;
}

/** Parsed blocks as prose, each heading anchored by its slug so a link can open the page at it. */
export function Blocks({ blocks, resolve, offset = 0, anchorPrefix = '' }: BlocksProps) {
  const anchors = headingAnchors(blocks, anchorPrefix);
  return (
    <>
      {keyed(blocks, 'b').map(({ key, item }, index) => (
        <Block
          key={key}
          block={item}
          resolve={resolve}
          offset={offset}
          anchor={anchors[index] ?? ''}
        />
      ))}
    </>
  );
}

/**
 * Each heading's anchor: its slug (shared/article-body.ts headingSlug, the
 * one the guide's links use), after the prefix; a heading whose words repeat
 * an earlier one's gets -2, -3, … so no anchor on the page is used twice.
 */
export function headingAnchors(blocks: readonly ArticleBlock[], prefix = ''): string[] {
  const seen = new Map<string, number>();
  return blocks.map((block) => {
    if (block.kind !== 'heading') {
      return '';
    }
    const slug = `${prefix}${headingSlug(block.spans)}`;
    const count = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, count);
    return count === 1 ? slug : `${slug}-${String(count)}`;
  });
}
