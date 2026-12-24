// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Abreast, PageLayout } from './PageLayout.tsx';

describe('PageLayout', () => {
  it('puts the aside after the main column, in the order a phone reads', () => {
    render(
      <PageLayout aside={<section aria-label="Photos">photos</section>}>
        <section aria-label="Properties">properties</section>
      </PageLayout>,
    );
    const main = screen.getByRole('region', { name: 'Properties' });
    const aside = screen.getByRole('region', { name: 'Photos' });
    expect(main.compareDocumentPosition(aside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(aside.closest('[data-page-aside]')).not.toBeNull();
    expect(main.closest('[data-page-aside]')).toBeNull();
  });

  it('draws no aside column for a page that has nothing to put beside itself', () => {
    render(
      <PageLayout>
        <section aria-label="Properties">properties</section>
      </PageLayout>,
    );
    expect(document.querySelector('[data-page-aside]')).toBeNull();
  });

  it('holds a settings or list page to a readable width only when asked', () => {
    const { container, rerender } = render(
      <PageLayout readable>
        <section aria-label="Recycle bin">rows</section>
      </PageLayout>,
    );
    expect(container.firstElementChild).toHaveAttribute('data-readable');
    rerender(
      <PageLayout>
        <section aria-label="Resources">a wide table</section>
      </PageLayout>,
    );
    expect(container.firstElementChild).not.toHaveAttribute('data-readable');
  });

  it('keeps a readable page’s aside inside the readable page', () => {
    const { container } = render(
      <PageLayout readable aside={<section aria-label="Review">review</section>}>
        <section aria-label="Article">text</section>
      </PageLayout>,
    );
    const page = container.firstElementChild;
    expect(page).toHaveAttribute('data-readable');
    expect(page).toContainElement(screen.getByRole('region', { name: 'Review' }));
    expect(screen.getByRole('region', { name: 'Review' }).closest('[data-page-aside]')).not.toBe(
      null,
    );
  });

  it('heads both columns of a readable page, inside its readable width', () => {
    const { container } = render(
      <PageLayout
        readable
        head={<h1>Gate runbook</h1>}
        aside={<section aria-label="Review">review</section>}
      >
        <section aria-label="Article">text</section>
      </PageLayout>,
    );
    const heading = screen.getByRole('heading', { level: 1, name: 'Gate runbook' });
    const text = screen.getByRole('region', { name: 'Article' });
    // The heading is a row of its own before either column, not part of one.
    expect(container.firstElementChild?.firstElementChild).toContainElement(heading);
    expect(heading.parentElement).not.toContainElement(text);
    expect(heading.compareDocumentPosition(text)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('puts the aside first when it is how to read the page (the API reference)', () => {
    const { container, rerender } = render(
      <PageLayout asideFirst aside={<section aria-label="Groups">index</section>}>
        <section aria-label="Operations">rows</section>
      </PageLayout>,
    );
    const main = screen.getByRole('region', { name: 'Operations' });
    const aside = screen.getByRole('region', { name: 'Groups' });
    expect(aside.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.firstElementChild).toHaveAttribute('data-aside-first');
    // With nothing beside it there is nothing to put first.
    rerender(
      <PageLayout asideFirst>
        <section aria-label="Operations">rows</section>
      </PageLayout>,
    );
    expect(container.firstElementChild).not.toHaveAttribute('data-aside-first');
  });

  it('marks a page with no rail beside it, whose columns fit from a narrower screen', () => {
    const { container, rerender } = render(
      <PageLayout noRail aside={<section aria-label="Contacts">people</section>}>
        <section aria-label="Properties">rows</section>
      </PageLayout>,
    );
    expect(container.firstElementChild).toHaveAttribute('data-no-rail');
    rerender(
      <PageLayout aside={<section aria-label="Contacts">people</section>}>
        <section aria-label="Properties">rows</section>
      </PageLayout>,
    );
    expect(container.firstElementChild).not.toHaveAttribute('data-no-rail');
  });

  it('sets neighboring sections in one row of their own, read from its own width', () => {
    // On a 3440px screen a room's racks, drops and sub-rooms each ran the whole
    // width; Abreast lets them stand side by side.
    render(
      <PageLayout>
        <Abreast>
          <section aria-label="Racks">racks</section>
          <section aria-label="Cable runs">drops</section>
        </Abreast>
      </PageLayout>,
    );
    const racks = screen.getByRole('region', { name: 'Racks' });
    const row = racks.parentElement;
    expect(row?.className).toContain('abreast-row');
    expect(row).toContainElement(screen.getByRole('region', { name: 'Cable runs' }));
    // The frame around the row is what the room is read from (a container).
    const frame = row?.parentElement;
    expect(frame?.className).toContain('abreast');
    expect(frame?.className).not.toContain('abreast-row');
  });
});
