// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ArticleBody } from './ArticleBody.tsx';

// The React renderer of an article's Markdown body: every block kind and
// heading level becomes a real element, so the platform escapes the text and
// nothing typed into the body can turn into markup.

describe('ArticleBody', () => {
  it('says so when the body is empty', () => {
    render(<ArticleBody body="" />);
    expect(screen.getByText('Nothing written yet.')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('maps the three heading levels onto h2, h3, and h4', () => {
    render(<ArticleBody body={'# One\n\n## Two\n\n### Three'} />);
    expect(screen.getByRole('heading', { name: 'One', level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Two', level: 3 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Three', level: 4 })).toBeInTheDocument();
  });

  it('keeps a soft line break inside a paragraph as a <br>', () => {
    const { container } = render(<ArticleBody body={'first line\nsecond line'} />);
    const paragraph = container.querySelector('p');
    expect(paragraph).not.toBeNull();
    // The two wrapped lines are separated by a line break, not a new block.
    expect(paragraph?.querySelectorAll('br')).toHaveLength(1);
    expect(paragraph).toHaveTextContent('first line');
    expect(paragraph).toHaveTextContent('second line');
  });

  it('renders every remaining block: code, quote, bullets, ordered, and inline runs', () => {
    render(
      <ArticleBody
        body={'```\nraw *code*\n```\n\n> a quote\n\n- b1\n- b2\n\n1. o1\n\n`inline` and **bold**'}
      />,
    );
    // A code block is verbatim preformatted text; the star is not italic there.
    expect(screen.getByText('raw *code*').closest('pre')).not.toBeNull();
    expect(screen.getByText('a quote').closest('blockquote')).not.toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('inline').tagName).toBe('CODE');
    expect(screen.getByText('bold').tagName).toBe('STRONG');
  });
});
