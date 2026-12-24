// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../App.tsx';
import { ActivityBar } from './ActivityBar.tsx';

function SlowRead({ answer }: { readonly answer: Promise<string> }) {
  const query = useQuery({ queryKey: ['slow'], queryFn: async () => await answer });
  return <p>{query.data ?? 'waiting'}</p>;
}

describe('ActivityBar', () => {
  it('shows a progress bar while a read is in flight and nothing once it lands', async () => {
    let resolve: ((value: string) => void) | undefined;
    const answer = new Promise<string>((done) => {
      resolve = done;
    });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ActivityBar />
        <SlowRead answer={answer} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('progressbar', { name: 'Working' })).toBeInTheDocument();
    await act(async () => {
      resolve?.('done');
      await answer;
    });
    expect(await screen.findByText('done')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });
});
