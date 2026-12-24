// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOAST_DURATION_MS } from '../constants.ts';
import { ToastProvider, ToastRegion, useToast } from './Toast.tsx';

function Notifier() {
  const { notify } = useToast();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          notify('Saved');
        }}
      >
        Save
      </button>
      <button
        type="button"
        onClick={() => {
          notify('Could not reach the server', 'error');
        }}
      >
        Fail
      </button>
    </>
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('toasts', () => {
  it('announce in a polite live region, can be dismissed, and go away on their own', () => {
    vi.useFakeTimers();
    const { container } = render(
      <ToastProvider>
        <Notifier />
        <ToastRegion />
      </ToastProvider>,
    );
    const region = container.querySelector('[aria-live="polite"]');
    expect(region).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fail' }));
    expect(region).toHaveTextContent('Saved');
    expect(screen.getByText('Could not reach the server').closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'error',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Saved' }));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    expect(screen.getByText('Could not reach the server')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(TOAST_DURATION_MS - 1);
    });
    expect(screen.getByText('Could not reach the server')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(region).toBeEmptyDOMElement();
  });

  it('refuse to be used outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    expect(() => renderHook(() => useToast())).toThrow(
      'useToast must be used inside ToastProvider',
    );
    expect(() => render(<ToastRegion />)).toThrow('ToastRegion must be used inside ToastProvider');
    vi.restoreAllMocks();
  });
});
