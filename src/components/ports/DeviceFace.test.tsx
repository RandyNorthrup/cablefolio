// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type PortConnectionState } from '../../../shared/port-state.ts';
import { computeDeviceFace } from '../../../shared/rack-svg.ts';
import { DeviceFace } from './DeviceFace.tsx';

const geometry = computeDeviceFace(
  4,
  new Map([
    [1, 'RJ45'],
    [2, 'SFP'],
    [3, 'LC'],
    [4, 'console'],
  ] as const),
);

const STATES: Record<number, PortConnectionState> = {
  1: 'complete',
  2: 'incomplete',
  3: 'landed',
  4: 'none',
};

describe('DeviceFace', () => {
  it('draws a mark per port, shaped by connector and tagged with its state', () => {
    render(<DeviceFace geometry={geometry} state={(port) => STATES[port] ?? 'none'} />);
    const face = screen.getByRole('img');
    expect(face.querySelectorAll('[data-port]')).toHaveLength(4);
    expect(face.querySelector('[data-port="1"]')).toHaveAttribute('data-state', 'complete');
    expect(face.querySelector('[data-port="4"]')).toHaveAttribute('data-state', 'none');
    // The fiber port is drawn as a circle; the others as rects.
    expect(face.querySelector('[data-port="3"] circle')).not.toBeNull();
    expect(face.querySelector('[data-port="1"] rect')).not.toBeNull();
  });

  it('summarizes its ports as the accessible name when none is given', () => {
    render(<DeviceFace geometry={geometry} state={() => 'complete'} />);
    expect(screen.getByRole('img')).toHaveAccessibleName('4 ports: 4 complete');
  });

  it('takes an explicit label and titles each port', () => {
    render(
      <DeviceFace
        geometry={geometry}
        state={() => 'complete'}
        label="Core switch ports"
        title={(port) => `Port ${String(port)} card`}
      />,
    );
    const face = screen.getByRole('img', { name: 'Core switch ports' });
    expect(within(face).getByText('Port 2 card')).toBeInTheDocument();
  });

  it('dims a switched-off port and lights the ports on a hovered chain', () => {
    render(
      <DeviceFace
        geometry={geometry}
        state={() => 'complete'}
        dimmed={(port) => port === 4}
        highlight={new Set([1])}
        hovered={1}
      />,
    );
    const face = screen.getByRole('img');
    expect(face).toHaveAttribute('data-active');
    expect(face.querySelector('[data-port="4"]')).toHaveAttribute('data-dim');
    expect(face.querySelector('[data-port="1"]')?.getAttribute('class')).toContain('lit');
    expect(face.querySelector('[data-port="1"]')?.getAttribute('class')).toContain('strong');
  });

  it('reports the port under the pointer', () => {
    const onPortEnter = vi.fn();
    const onPortLeave = vi.fn();
    render(
      <DeviceFace
        geometry={geometry}
        state={() => 'none'}
        onPortEnter={onPortEnter}
        onPortLeave={onPortLeave}
      />,
    );
    const port = screen.getByRole('img').querySelector('[data-port="2"]')!;
    fireEvent.mouseEnter(port);
    fireEvent.mouseLeave(port);
    expect(onPortEnter).toHaveBeenCalledWith(2);
    expect(onPortLeave).toHaveBeenCalled();
  });
});
