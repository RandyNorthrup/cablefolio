// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { topologyDrawio } from './drawio.ts';
import type { Topology } from './topology.ts';

/** The deployment the file says wrote it; any name will do. */
const HOST = 'Northwind Docs';

// The draw.io file of a laid-out map: one vertex per node with its geometry,
// one edge per link joining the right ends in the map's own color and dash, a
// swimlane per subnet band, everything escaped.

const MAP: Topology = {
  title: 'Acme & Co <net>',
  width: 640,
  height: 480,
  nodes: [
    {
      id: 'isp:1',
      kind: 'isp',
      label: 'Comcast',
      sub: '',
      icon: null,
      picture: null,
      color: null,
      x: 10,
      y: 10,
      w: 120,
      h: 40,
    },
    {
      id: 'gw',
      kind: 'device',
      label: 'Gateway "A"',
      sub: '10.0.0.1',
      icon: 'router',
      picture: null,
      color: null,
      x: 10,
      y: 100,
      w: 120,
      h: 60,
    },
    {
      id: 'run',
      kind: 'run',
      label: 'Spare D-02',
      sub: 'Closet',
      icon: null,
      picture: null,
      color: '#ff0000',
      x: 200,
      y: 100,
      w: 120,
      h: 40,
    },
  ],
  edges: [
    {
      id: 'e1',
      from: 'isp:1',
      to: 'gw',
      medium: 'fiber',
      label: 'WAN <1>',
      dropId: null,
      dash: null,
      color: null,
      tree: true,
    },
    {
      id: 'e2',
      from: 'gw',
      to: 'run',
      medium: 'cable',
      label: '',
      dropId: 'd1',
      dash: null,
      color: '#00ff00',
      tree: false,
    },
  ],
  legend: [],
  hidden: 0,
  filtered: 0,
  unlinked: 0,
  spares: 1,
  lanes: [{ id: 'v20', label: '20 · Cameras', sub: '10.0.20.0/24', x: 0, y: 0, w: 640, h: 200 }],
};

describe('topologyDrawio', () => {
  it('writes one diagram with the root cells, a swimlane per band, a vertex per node, and an edge per link', () => {
    const xml = topologyDrawio(MAP, HOST);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<mxfile ')).toBe(true);
    expect(xml).toContain('<mxfile host="Northwind Docs" type="device">');
    expect(topologyDrawio(MAP, 'A & B <docs>')).toContain('<mxfile host="A &amp; B &lt;docs&gt;"');
    expect(xml).toContain('<diagram name="Acme &amp; Co &lt;net&gt;" id="topology">');
    expect(xml).toContain('pageWidth="640" pageHeight="480"');
    expect(xml).toContain('<mxCell id="0"/><mxCell id="1" parent="0"/>');
    expect(xml).toContain(
      '<mxCell id="lane-v20" value="20 · Cameras&lt;br&gt;10.0.20.0/24" style="swimlane;horizontal=0;html=1;startSize=40;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="640" height="200" as="geometry"/></mxCell>',
    );
    // An ISP is a cloud; a device a white box with its sub-line; a spare run a box in its color.
    expect(xml).toContain(
      'id="isp:1" value="Comcast" style="rounded=1;whiteSpace=wrap;html=1;verticalAlign=middle;shape=cloud;fillColor=#ffffff;strokeColor=#333333;" vertex="1"',
    );
    expect(xml).toContain(
      'id="gw" value="Gateway &quot;A&quot;&lt;br&gt;10.0.0.1" style="rounded=1;whiteSpace=wrap;html=1;verticalAlign=middle;fillColor=#ffffff;strokeColor=#333333;" vertex="1" parent="1"><mxGeometry x="10" y="100" width="120" height="60" as="geometry"/>',
    );
    expect(xml).toContain(
      'id="run" value="Spare D-02&lt;br&gt;Closet" style="rounded=1;whiteSpace=wrap;html=1;verticalAlign=middle;fillColor=#ff0000;strokeColor=#333333;"',
    );
    // A tree link routes orthogonally in the medium's color and dash; a link with its own color keeps it.
    expect(xml).toContain(
      '<mxCell id="e1" value="WAN &lt;1&gt;" style="endArrow=none;html=1;rounded=0;strokeColor=#d97706;strokeWidth=2;dashed=1;dashPattern=8 4;edgeStyle=orthogonalEdgeStyle;" edge="1" parent="1" source="isp:1" target="gw"><mxGeometry relative="1" as="geometry"/></mxCell>',
    );
    expect(xml).toContain(
      '<mxCell id="e2" value="" style="endArrow=none;html=1;rounded=0;strokeColor=#00ff00;strokeWidth=2;" edge="1" parent="1" source="gw" target="run">',
    );
    expect(xml).not.toContain('<net>');
  });

  it('places every vertex where the map put it, so a hand-arranged map exports as arranged', () => {
    const arranged: Topology = {
      ...MAP,
      nodes: MAP.nodes.map((node) => (node.id === 'gw' ? { ...node, x: 480, y: 360 } : node)),
    };
    expect(topologyDrawio(arranged, HOST)).toContain(
      '<mxGeometry x="480" y="360" width="120" height="60" as="geometry"/>',
    );
    expect(topologyDrawio(arranged, HOST)).not.toContain('<mxGeometry x="10" y="100"');
  });

  it('writes a room boundary behind the shapes it groups, not as a container', () => {
    const grouped: Topology = {
      ...MAP,
      groups: [{ id: 'room:r1', kind: 'room', label: 'Closet', x: 0, y: 60, w: 300, h: 140 }],
    };
    const xml = topologyDrawio(grouped, HOST);
    expect(xml).toContain(
      '<mxCell id="group-room:r1" value="Closet" style="rounded=1;html=1;dashed=1;verticalAlign=top;align=left;spacing=8;fillColor=none;dashPattern=6 4;strokeColor=#8c96a0;" vertex="1" parent="1"><mxGeometry x="0" y="60" width="300" height="140" as="geometry"/></mxCell>',
    );
    // Behind the devices, and every device still hangs off the default layer,
    // so dragging one in draw.io never drags the room with it.
    expect(xml.indexOf('id="group-room:r1"')).toBeLessThan(xml.indexOf('id="gw"'));
    expect(xml).not.toContain('parent="group-room:r1"');
    expect(topologyDrawio(MAP, HOST)).not.toContain('group-');
  });

  it('carries a signal-flow link’s own color and dash into the file', () => {
    const signal: Topology = {
      ...MAP,
      edges: MAP.edges.map((edge) =>
        edge.id === 'e1' ? { ...edge, color: '#c026d3', dash: '10 4' } : edge,
      ),
    };
    // The family's line, not the medium's: fiber's own amber and "8 4" are gone.
    expect(topologyDrawio(signal, HOST)).toContain(
      '<mxCell id="e1" value="WAN &lt;1&gt;" style="endArrow=none;html=1;rounded=0;strokeColor=#c026d3;strokeWidth=2;dashed=1;dashPattern=10 4;edgeStyle=orthogonalEdgeStyle;"',
    );
    expect(topologyDrawio(signal, HOST)).not.toContain('dashPattern=8 4;');
  });

  it('leaves out the bands when the map has none', () => {
    const { lanes: _lanes, ...physical } = MAP;
    expect(topologyDrawio(physical, HOST)).not.toContain('swimlane');
  });
});
