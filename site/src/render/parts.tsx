// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Icon } from '../../../src/components/Icon.tsx';
import {
  SCREEN_SIZES,
  type SCREEN_THEMES,
  SCREEN_WIDTHS,
  SCREENS,
  screenFile,
} from '../../content/screens.ts';
import { copyBlocks } from '../copy.ts';
import { Blocks } from './blocks.tsx';
import type { IconName } from '../../../shared/icons.ts';
import type { ContentSection, Faq, ScreenName } from '../../content/types.ts';
import type { CallToAction } from '../cta.ts';
import type { LinkResolver } from '../links.ts';
import type { ReactNode } from 'react';

// The pieces every page is built from: a page header with its one-line
// definition, prose from Markdown, call-to-action buttons, screenshots,
// cards, FAQ lists, and the closing band. Class names are the global
// stylesheet's (site/styles/site.css). Icons are the app's own set
// (src/components/Icon.tsx), drawn inline, so the site carries no icon font.

/** The screenshots the build found under site/public/screens; a missing one fails the build. */
export interface ScreenCatalog {
  has: (file: string) => boolean;
}

export function PageHeader({
  kicker,
  title,
  lead,
  children,
}: {
  readonly kicker?: string;
  readonly title: string;
  readonly lead: string;
  readonly children?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="container">
        {kicker === undefined ? null : <p className="kicker">{kicker}</p>}
        <h1>{title}</h1>
        <p className="lead">{lead}</p>
        {children}
      </div>
    </header>
  );
}

/** Markdown copy as prose. */
export function Markdown({
  markdown,
  resolve,
  offset = 0,
}: {
  readonly markdown: string;
  readonly resolve: LinkResolver;
  readonly offset?: number;
}) {
  return <Blocks blocks={copyBlocks(markdown)} resolve={resolve} offset={offset} />;
}

/** A titled section of copy: `## heading` and its prose. */
export function CopySections({
  sections,
  resolve,
}: {
  readonly sections: readonly ContentSection[];
  readonly resolve: LinkResolver;
}) {
  return (
    <>
      {sections.map((section) => (
        <section
          key={section.heading}
          className="copy-section"
          aria-labelledby={slugId(section.heading)}
        >
          <h2 id={slugId(section.heading)}>{section.heading}</h2>
          <Markdown markdown={section.body} resolve={resolve} offset={1} />
        </section>
      ))}
    </>
  );
}

/** An id for a heading the page writes itself (not from Markdown): its words, hyphenated. */
export function slugId(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '');
}

export function CtaButtons({
  cta,
  secondary,
}: {
  readonly cta: CallToAction;
  readonly secondary?: { readonly label: string; readonly href: string };
}) {
  return (
    <div className="cta">
      <div className="cta-buttons">
        <a className="button button-primary" href={cta.href}>
          {cta.label}
        </a>
        {secondary === undefined ? null : (
          <a className="button button-secondary" href={secondary.href}>
            {secondary.label}
          </a>
        )}
      </div>
      <p className="cta-note">{cta.note}</p>
    </div>
  );
}

/** The band that closes most pages: one line and the primary call to action. */
export function ClosingCta({ cta, title }: { readonly cta: CallToAction; readonly title: string }) {
  return (
    <section className="closing band" aria-labelledby="closing-title">
      <div className="container closing-inner">
        <h2 id="closing-title">{title}</h2>
        <CtaButtons cta={cta} secondary={{ label: 'Talk to us', href: '/support/' }} />
      </div>
    </section>
  );
}

/** A screenshot in the light or the dark theme, following the reader's own. */
export function Screenshot({
  name,
  screens,
  priority = false,
  caption,
}: {
  readonly name: ScreenName;
  readonly screens: ScreenCatalog;
  /** The page's main picture: fetched early, never lazily. */
  readonly priority?: boolean;
  readonly caption?: string;
}) {
  const screen = SCREENS[name];
  const widths = SCREEN_WIDTHS[screen.frame];
  const size = SCREEN_SIZES[screen.frame];
  const srcset = (theme: (typeof SCREEN_THEMES)[number]) =>
    widths
      .map((width) => {
        const file = screenFile(name, theme, width);
        if (!screens.has(file)) {
          throw new Error(`Missing screenshot ${file}: run npm run site:shots`);
        }
        return `/${file} ${String(width)}w`;
      })
      .join(', ');
  const sizes =
    screen.frame === 'phone' ? '(min-width: 40rem) 20rem, 80vw' : '(min-width: 80rem) 72rem, 100vw';
  return (
    <figure className={`shot shot-${screen.frame}`}>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={srcset('dark')} sizes={sizes} />
        <img
          src={`/${screenFile(name, 'light', widths[0] ?? size.width)}`}
          srcSet={srcset('light')}
          sizes={sizes}
          width={size.width}
          height={size.height}
          alt={screen.alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          {...(priority ? { fetchPriority: 'high' as const } : {})}
        />
      </picture>
      {caption === undefined ? null : <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export interface Card {
  readonly title: string;
  readonly text: string;
  readonly href: string;
  readonly icon: IconName;
}

export function CardGrid({
  cards,
  label,
  heading: Title = 'h2',
}: {
  readonly cards: readonly Card[];
  readonly label: string;
  /** The cards' heading: h2 directly under the page's h1, h3 inside a titled section. */
  readonly heading?: 'h2' | 'h3';
}) {
  return (
    // data-count lets the stylesheet pick a column count that leaves no lone card on a row.
    <ul className="cards" aria-label={label} data-count={cards.length}>
      {cards.map((card) => (
        <li key={card.href} className="card">
          <span className="card-icon" aria-hidden="true">
            <Icon name={card.icon} size="1.5rem" />
          </span>
          <Title className="card-title">
            <a href={card.href}>{card.title}</a>
          </Title>
          <p>{card.text}</p>
        </li>
      ))}
    </ul>
  );
}

/** Questions and answers, each answer complete on its own. */
export function FaqList({
  faqs,
  resolve,
  title = 'Questions and answers',
}: {
  readonly faqs: readonly Faq[];
  readonly resolve: LinkResolver;
  readonly title?: string;
}) {
  return (
    <section className="faq" aria-labelledby="faq-title">
      <h2 id="faq-title">{title}</h2>
      <div className="faq-list">
        {faqs.map((faq) => (
          <div key={faq.question} className="faq-item">
            <h3>{faq.question}</h3>
            <Markdown markdown={faq.answer} resolve={resolve} offset={2} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** A short bullet list with check marks. */
export function Checklist({
  items,
  label,
  inline = false,
}: {
  readonly items: readonly string[];
  readonly label: string;
  /** One wrapping row rather than a column. */
  readonly inline?: boolean;
}) {
  return (
    <ul className={inline ? 'checks checks-inline' : 'checks'} aria-label={label}>
      {items.map((item) => (
        <li key={item}>
          <Icon name="check" size="1.1rem" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** The headings of a long page as links, beside its prose; nothing where there are none. */
export function OnThisPage({
  sections,
}: {
  readonly sections: readonly { readonly slug: string; readonly title: string }[];
}) {
  return sections.length === 0 ? null : (
    <nav className="toc" aria-label="On this page">
      <h2>On this page</h2>
      <ul>
        {sections.map((section) => (
          <li key={section.slug}>
            <a href={`#${section.slug}`}>{section.title}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Links onward: "Read next" lists at the foot of a page. */
export function RelatedLinks({
  title,
  links,
}: {
  readonly title: string;
  readonly links: readonly {
    readonly href: string;
    readonly label: string;
    readonly text?: string;
  }[];
}) {
  return (
    <nav className="related" aria-label={title}>
      <h2>{title}</h2>
      <ul>
        {links.map((entry) => (
          <li key={entry.href}>
            <a href={entry.href}>{entry.label}</a>
            {entry.text === undefined ? null : <span> — {entry.text}</span>}
          </li>
        ))}
      </ul>
    </nav>
  );
}
