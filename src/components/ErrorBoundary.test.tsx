// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { ApiError } from '../api/http.ts';
import { ErrorBoundary } from './ErrorBoundary.tsx';

function Explodes({ error }: { readonly error: Error }): never {
  throw error;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('shows its children while nothing is wrong', () => {
    render(
      <ErrorBoundary>
        <p>All fine</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('All fine')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('replaces a child that throws with the panel, keeping an internal message to itself', () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    render(
      <ErrorBoundary>
        <Explodes error={new TypeError('Cannot read properties of undefined')} />
      </ErrorBoundary>,
    );
    const panel = screen.getByRole('alert');
    expect(panel).toHaveTextContent('Something went wrong');
    expect(panel).not.toHaveTextContent('Cannot read properties');
    expect(panel).toHaveTextContent('Reloading usually puts it right');
    expect(screen.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/');
  });

  it("shows an ApiError's message, which was written for the person, and reloads on request", () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    render(
      <ErrorBoundary>
        <Explodes
          error={
            new ApiError(HTTP_STATUS.FORBIDDEN, API_ERROR.FORBIDDEN, 'Only the owner can do that')
          }
        />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Only the owner can do that');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Reference');
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('quotes the reference of a failure the server did not expect, so it can be looked up', () => {
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    render(
      <ErrorBoundary>
        <Explodes
          error={
            new ApiError(
              HTTP_STATUS.INTERNAL_SERVER_ERROR,
              API_ERROR.INTERNAL,
              'Unexpected server error',
              [],
              'req-42',
            )
          }
        />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Unexpected server error (Reference req-42)',
    );
  });
});
