// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { topologyMermaid } from './mermaid.ts';
import type { Topology, TopologyEdge, TopologyNode } from './topology.ts';

function makeNode(
  id: string,
  kind: TopologyNode['kind'],
  label: string,
  sub: string,
  x: number,
  y: number,
  overrides: Partial<TopologyNode> = {},
): TopologyNode {
  return {
    id,
    kind,
    label,
    sub,
    icon: null,
    picture: null,
    color: null,
    x,
    y,
    w: 120,
    h: 50,
    ...overrides,
  };
}

function makeEdge(
  id: string,
  from: string,
  to: string,
  medium: TopologyEdge['medium'],
  label = '',
  dash: string | null = null,
): TopologyEdge {
  return { id, from, to, medium, label, dropId: null, dash, color: null, tree: false };
}

const DIAGRAM: Topology = {
  title: 'Harbor <net>\nCampus',
  width: 800,
  height: 600,
  nodes: [
    makeNode('end', 'isp', 'Fiber ISP', '', 10, 10),
    makeNode('gw:core', 'device', 'Gateway "A" | Main', '10.0.0.1', 40, 120, { icon: 'router' }),
    makeNode('run-1', 'run', 'Spare D-02', 'Closet', 400, 300, { color: '#ff0000' }),
  ],
  edges: [
    makeEdge('e1', 'end', 'gw:core', 'fiber', 'WAN <1> | Primary', '6 4'),
    makeEdge('e2', 'gw:core', 'run-1', 'cable'),
    makeEdge('e-dangling', 'gw:core', 'missing-node', 'cable', 'Ghost'),
  ],
  legend: [],
  hidden: 0,
  filtered: 0,
  unlinked: 0,
  spares: 1,
  groups: [
    { id: 'r1', kind: 'room', label: 'MDF "North"', x: 0, y: 100, w: 250, h: 150 },
    { id: 'r-empty', kind: 'room', label: 'Empty room', x: 500, y: 0, w: 100, h: 50 },
    { id: 'c1', kind: 'children', label: 'Off Gateway', x: 0, y: 100, w: 250, h: 150 },
  ],
};

describe('topologyMermaid', () => {
  it('writes a flowchart with escaped labels, safe sequential IDs, room subgraphs, and solid/dashed links', () => {
    const out = topologyMermaid(DIAGRAM, 'Northwind Docs');
    expect(
      out.startsWith('%% Harbor <net> Campus — exported by Northwind Docs\nflowchart LR\n'),
    ).toBe(true);
    expect(out).toContain('  n1(["Fiber ISP"])');
    expect(out).toContain('  subgraph g1 ["MDF &quot;North&quot;"]');
    expect(out).toContain('    n2["Gateway &quot;A&quot; &#124; Main<br/>10.0.0.1"]');
    expect(out).toContain('  n3("Spare D-02<br/>Closet")');
    expect(out).not.toContain('Empty room');
    expect(out).not.toContain('Off Gateway');
    expect(out).toContain('  n1 -.-|"WAN &lt;1&gt; &#124; Primary"| n2');
    expect(out).toContain('  n2 --- n3');
    expect(out).not.toContain('Ghost');
  });

  it('groups Layer 3 diagrams by subnet lane when lanes are present', () => {
    const l3: Topology = {
      ...DIAGRAM,
      lanes: [{ id: 'v10', label: '10 · Staff', sub: '10.0.0.0/24', x: 0, y: 80, w: 300, h: 150 }],
    };
    const out = topologyMermaid(l3, 'Northwind Docs');
    expect(out).toContain('  subgraph g1 ["10 · Staff (10.0.0.0/24)"]');
    expect(out).not.toContain('MDF &quot;North&quot;');
  });
});
