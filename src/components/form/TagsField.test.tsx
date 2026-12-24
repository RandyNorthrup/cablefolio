// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PHOTO_TAG_MAX_LENGTH, PHOTO_TAGS_MAX } from '../../../shared/constants.ts';
import { TagsField } from './TagsField.tsx';

function renderField(tags: readonly string[]) {
  const onChange = vi.fn();
  render(<TagsField label="Tags" tags={tags} onChange={onChange} />);
  return onChange;
}

describe('TagsField', () => {
  it('adds a suggestion with one tap and stops offering it afterwards', () => {
    const onChange = renderField([]);
    const suggestions = screen.getByRole('list', { name: 'Tags: suggestions' });
    fireEvent.click(within(suggestions).getByRole('button', { name: 'before' }));
    expect(onChange).toHaveBeenCalledWith(['before']);

    renderField(['before']);
    const lists = screen.getAllByRole('list', { name: 'Tags: suggestions' });
    const offered = lists.at(-1)!;
    expect(within(offered).queryByRole('button', { name: 'before' })).toBeNull();
    expect(within(offered).getByRole('button', { name: 'after' })).toBeVisible();
  });

  it('adds a typed tag trimmed, with Add or with Enter, and never a blank one', () => {
    const onChange = renderField([]);
    const input = screen.getByLabelText('Tags');
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    fireEvent.change(input, { target: { value: '  wall plate  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onChange).toHaveBeenCalledWith(['wall plate']);

    onChange.mockClear();
    fireEvent.change(input, { target: { value: 'label' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(['label']);

    onChange.mockClear();
    fireEvent.change(input, { target: { value: ' '.repeat(3) } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('never adds the same tag twice, and takes one off again', () => {
    const onChange = renderField(['damage']);
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'damage' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag damage' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('stops at the most a photo can carry and says why', () => {
    const full = Array.from({ length: PHOTO_TAGS_MAX }, (_, at) => `tag ${String(at)}`);
    const onChange = renderField(full);
    expect(screen.getByLabelText('Tags')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    expect(screen.getByText(/That is the most tags one photo can carry/u)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /^before/u }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('cannot type a tag past the length the Worker accepts', () => {
    renderField([]);
    expect(screen.getByLabelText('Tags')).toHaveAttribute(
      'maxLength',
      String(PHOTO_TAG_MAX_LENGTH),
    );
  });
});
