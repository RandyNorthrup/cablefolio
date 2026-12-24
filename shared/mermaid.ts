// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { edgeLine, type Topology, type TopologyEdge, type TopologyNode } from './topology.ts';

// The topology as a Mermaid flowchart (.mmd): the same nodes, subnet lanes or
// room groupings, and solid/dashed links the SVG and draw.io export draw, ready
// to paste into Markdown wikis, GitHub READMEs, and ticket notes. Node
// identifiers are assigned sequentially (n1, n2, …) so arbitrary UUIDs, colons,
// or Mermaid reserved words ("end", "subgraph", "class") never break parsing,
// and every label is quoted and entity-escaped.

interface Box {
  readonly id: string;
  readonly title: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const HALF = 2;
const INDENT = '  ';
const INNER_INDENT = INDENT.repeat(2);

/** Single-line plain text safe inside a Mermaid `%%` comment. */
function commentText(value: string): string {
  return value.replaceAll(/[\r\n]+/gu, ' ').trim();
}

/** Escape characters that would terminate or inject markup inside a quoted Mermaid label. */
function escapeMermaid(value: string): string {
  return value
    .replaceAll(/[\r\n]+/gu, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '&#124;')
    .trim();
}

function nodeLabel(node: TopologyNode): string {
  const head = escapeMermaid(node.label);
  const sub = escapeMermaid(node.sub);
  return sub === '' ? head : `${head}<br/>${sub}`;
}

function nodeLine(id: string, node: TopologyNode, indent: string): string {
  const label = `"${nodeLabel(node)}"`;
  if (node.kind === 'isp') {
    return `${indent}${id}([${label}])`;
  }
  if (node.kind === 'run') {
    return `${indent}${id}(${label})`;
  }
  return `${indent}${id}[${label}]`;
}

function edgeLineMermaid(fromId: string, toId: string, edge: TopologyEdge, indent: string): string {
  const { dash } = edgeLine(edge.medium, edge.color, edge.dash);
  const connector = dash === '' ? '---' : '-.-';
  const label = escapeMermaid(edge.label);
  return label === ''
    ? `${indent}${fromId} ${connector} ${toId}`
    : `${indent}${fromId} ${connector}|"${label}"| ${toId}`;
}

function containsCenter(box: Box, node: TopologyNode): boolean {
  const cx = node.x + node.w / HALF;
  const cy = node.y + node.h / HALF;
  return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h;
}

function containersOf(topology: Topology): readonly Box[] {
  const lanes = topology.lanes ?? [];
  if (lanes.length > 0) {
    return lanes.map((lane) => ({
      id: lane.id,
      title: lane.sub === '' ? lane.label : `${lane.label} (${lane.sub})`,
      x: lane.x,
      y: lane.y,
      w: lane.w,
      h: lane.h,
    }));
  }
  return (topology.groups ?? [])
    .filter((group) => group.kind === 'room')
    .map((group) => ({
      id: group.id,
      title: group.label,
      x: group.x,
      y: group.y,
      w: group.w,
      h: group.h,
    }));
}

/** The laid-out topology map as a Mermaid `flowchart LR` source document. */
export function topologyMermaid(topology: Topology, host: string): string {
  const lines = [
    `%% ${commentText(topology.title)} — exported by ${commentText(host)}`,
    'flowchart LR',
  ];
  const nodeIds = new Map<string, string>();
  for (const [index, node] of topology.nodes.entries()) {
    nodeIds.set(node.id, `n${String(index + 1)}`);
  }

  const containers = containersOf(topology);
  const buckets = new Map<string, TopologyNode[]>();
  const loose: TopologyNode[] = [];
  for (const node of topology.nodes) {
    const owner = containers.find((box) => containsCenter(box, node));
    if (owner === undefined) {
      loose.push(node);
    } else {
      const list = buckets.get(owner.id) ?? [];
      list.push(node);
      buckets.set(owner.id, list);
    }
  }

  for (const [index, box] of containers.entries()) {
    const members = buckets.get(box.id);
    if (members === undefined || members.length === 0) {
      continue;
    }
    lines.push(`  subgraph g${String(index + 1)} ["${escapeMermaid(box.title)}"]`);
    for (const member of members) {
      const id = nodeIds.get(member.id);
      if (id !== undefined) {
        lines.push(nodeLine(id, member, INNER_INDENT));
      }
    }
    lines.push('  end');
  }

  for (const node of loose) {
    const id = nodeIds.get(node.id);
    if (id !== undefined) {
      lines.push(nodeLine(id, node, '  '));
    }
  }

  for (const edge of topology.edges) {
    const fromId = nodeIds.get(edge.from);
    const toId = nodeIds.get(edge.to);
    if (fromId !== undefined && toId !== undefined) {
      lines.push(edgeLineMermaid(fromId, toId, edge, '  '));
    }
  }

  return `${lines.join('\n')}\n`;
}
