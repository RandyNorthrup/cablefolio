// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  edgeLine,
  escapeXml,
  type Topology,
  type TopologyEdge,
  type TopologyGroup,
  type TopologyNode,
} from './topology.ts';

// The topology as a draw.io (diagrams.net) file: the same nodes and links the
// SVG draws, as editable shapes and connectors in the mxGraph model draw.io
// reads — an mxfile holding one diagram whose root cells are the two draw.io
// always expects (the model root and the default layer), then one swimlane per
// subnet band, one vertex per node, and one edge per link, each with its
// geometry from the laid-out map. Colors and dashes are the map's own
// (edgeLine), so the file opens looking like the page; draw.io itself can then
// save it as Visio, PNG, or anything else it writes.

/** draw.io's fixed cell ids: the model root and the layer every shape sits on. */
const ROOT_CELL = '0';
const LAYER_CELL = '1';
/** A link joins the shapes' centers with no arrowheads; draw.io routes the line. */
const EDGE_STYLE_BASE = 'endArrow=none;html=1;rounded=0;';
/** Each node is one rounded box holding the label and, beneath it, its sub-line. */
const NODE_STYLE_BASE = 'rounded=1;whiteSpace=wrap;html=1;verticalAlign=middle;';
const NODE_FILL = '#ffffff';
const NODE_STROKE = '#333333';
/** A subnet band on the layer-3 map: a vertical swimlane with its title along the side. */
const LANE_STYLE = 'swimlane;horizontal=0;html=1;startSize=40;';
/**
 * A room boundary or an off-port group: a dashed, unfilled box with its name
 * along the top, behind the shapes it groups. Not a draw.io container: the
 * shapes keep the default layer as their parent, so moving a device in draw.io
 * never drags the whole room with it.
 */
const GROUP_STYLE_BASE =
  'rounded=1;html=1;dashed=1;verticalAlign=top;align=left;spacing=8;fillColor=none;';
const GROUP_DASH: Readonly<Record<TopologyGroup['kind'], string>> = {
  room: 'dashPattern=6 4;strokeColor=#8c96a0;',
  children: 'dashPattern=2 3;strokeColor=#b0b8c1;',
};
const DIAGRAM_ID = 'topology';

/** A shape's label: the name, then the sub-line on its own line when there is one. */
function labelled(label: string, sub: string): string {
  return sub === '' ? label : `${label}<br>${sub}`;
}

/** A device is a white box, an ISP a cloud, a spare run a box in its own color. */
function nodeStyle(node: TopologyNode): string {
  const fill = node.kind === 'run' ? (node.color ?? NODE_FILL) : NODE_FILL;
  const shape = node.kind === 'isp' ? 'shape=cloud;' : '';
  return `${NODE_STYLE_BASE}${shape}fillColor=${fill};strokeColor=${NODE_STROKE};`;
}

/** A link's line in the map's color, dashed the way the map dashes that medium; a tree bus runs orthogonally. */
function edgeStyle(edge: TopologyEdge): string {
  const { stroke, dash } = edgeLine(edge.medium, edge.color, edge.dash);
  const dashed = dash === '' ? '' : `dashed=1;dashPattern=${dash};`;
  const routed = edge.tree ? 'edgeStyle=orthogonalEdgeStyle;' : '';
  return `${EDGE_STYLE_BASE}strokeColor=${stroke};strokeWidth=2;${dashed}${routed}`;
}

/** A laid-out box on the map: a node or a subnet band. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function vertex(id: string, value: string, style: string, box: Box): string {
  return `<mxCell id="${escapeXml(id)}" value="${escapeXml(value)}" style="${escapeXml(style)}" vertex="1" parent="${LAYER_CELL}"><mxGeometry x="${String(box.x)}" y="${String(box.y)}" width="${String(box.w)}" height="${String(box.h)}" as="geometry"/></mxCell>`;
}

/** The whole map as a draw.io file, written by `host`: the deployment's name. */
export function topologyDrawio(topology: Topology, host: string): string {
  const cells = [
    `<mxCell id="${ROOT_CELL}"/>`,
    `<mxCell id="${LAYER_CELL}" parent="${ROOT_CELL}"/>`,
    ...(topology.lanes ?? []).map((lane) =>
      vertex(`lane-${lane.id}`, labelled(lane.label, lane.sub), LANE_STYLE, lane),
    ),
    // The boundaries come before the shapes they group, so draw.io paints them
    // behind rather than over the devices.
    ...(topology.groups ?? []).map((group) =>
      vertex(
        `group-${group.id}`,
        group.label,
        `${GROUP_STYLE_BASE}${GROUP_DASH[group.kind]}`,
        group,
      ),
    ),
    ...topology.nodes.map((node) =>
      vertex(node.id, labelled(node.label, node.sub), nodeStyle(node), node),
    ),
    ...topology.edges.map(
      (edge) =>
        `<mxCell id="${escapeXml(edge.id)}" value="${escapeXml(edge.label)}" style="${escapeXml(edgeStyle(edge))}" edge="1" parent="${LAYER_CELL}" source="${escapeXml(edge.from)}" target="${escapeXml(edge.to)}"><mxGeometry relative="1" as="geometry"/></mxCell>`,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="${escapeXml(host)}" type="device"><diagram name="${escapeXml(topology.title)}" id="${DIAGRAM_ID}"><mxGraphModel grid="1" gridSize="10" guides="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${String(topology.width)}" pageHeight="${String(topology.height)}" background="${NODE_FILL}"><root>${cells.join('')}</root></mxGraphModel></diagram></mxfile>
`;
}
