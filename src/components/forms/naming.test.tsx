// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../App.tsx';
import { client, drop, property, rack, room, switchItem } from '../../test-utils/fixtures.ts';
import { fakeMutation } from '../../test-utils/mutation.ts';
import { ClientForm } from './ClientForm.tsx';
import { DropForm } from './DropForm.tsx';
import { ItemForm } from './ItemForm.tsx';
import { PropertyForm } from './PropertyForm.tsx';
import { RackForm } from './RackForm.tsx';
import { RoomForm } from './RoomForm.tsx';
import type { FormMutation } from '../form/use-submit.ts';
import type { ReactNode } from 'react';

const CASES: readonly {
  kind: string;
  form: (mutation: FormMutation<unknown>) => ReactNode;
  expected: Readonly<Record<string, string>>;
}[] = [
  {
    kind: 'client',
    form: (mutation) => (
      <ClientForm initial={client} mutation={mutation} submitLabel="Save node" onSaved={vi.fn()} />
    ),
    expected: { name: client.name },
  },
  {
    kind: 'property',
    form: (mutation) => (
      <PropertyForm
        initial={property}
        mutation={mutation}
        submitLabel="Save node"
        onSaved={vi.fn()}
      />
    ),
    expected: { name: property.name },
  },
  {
    kind: 'room',
    form: (mutation) => (
      <RoomForm initial={room} mutation={mutation} submitLabel="Save node" onSaved={vi.fn()} />
    ),
    expected: { name: room.name },
  },
  {
    kind: 'rack',
    form: (mutation) => (
      <RackForm initial={rack} mutation={mutation} submitLabel="Save node" onSaved={vi.fn()} />
    ),
    expected: { name: rack.name },
  },
  {
    kind: 'item',
    form: (mutation) => (
      <ItemForm
        inRack
        item={switchItem}
        mutation={mutation}
        submitLabel="Save node"
        onSaved={vi.fn()}
      />
    ),
    expected: { name: switchItem.name },
  },
  {
    kind: 'drop',
    form: (mutation) => (
      <DropForm
        drop={{ ...drop, fromNode: null, toNode: null }}
        origins={[]}
        destinations={[]}
        mutation={mutation}
        submitLabel="Save node"
        onSaved={vi.fn()}
      />
    ),
    expected: { label: drop.label },
  },
];

describe('node naming forms', () => {
  it.each(CASES)(
    '$kind saves an ID separately from the human name and refuses spaces',
    ({ form, expected }) => {
      const mutation = fakeMutation<unknown>();
      render(
        <QueryClientProvider client={createQueryClient()}>{form(mutation)}</QueryClientProvider>,
      );
      const identifier = screen.getByLabelText('Short ID', { exact: true });
      fireEvent.change(identifier, { target: { value: 'WITH SPACE' } });
      fireEvent.submit(screen.getByRole('form', { name: 'Save node' }));
      expect(mutation.calls).toHaveLength(0);
      expect(screen.getByRole('alert')).toHaveTextContent(/no spaces/u);
      fireEvent.change(identifier, { target: { value: 'CUSTOM01' } });
      fireEvent.submit(screen.getByRole('form', { name: 'Save node' }));
      expect(mutation.calls).toHaveLength(1);
      expect(mutation.calls[0]).toMatchObject({ ...expected, identifier: 'CUSTOM01' });
    },
  );
});
