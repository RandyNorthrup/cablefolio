// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { readZipStored, zipEntryText } from '../shared/zip.ts';
import { type ApiClient, apiClient, call, login } from './helpers.ts';
import { jpegHeader } from './images.ts';
import { createSite, photoForm, type Site } from './site.ts';

// Journey 4 against the real Worker: the HTML report of a client and of a
// property, its content-security policy and escaping, the PDF route's behavior
// where no renderer exists (workerd locally has no Browser Rendering: the
// binding throws, which must surface as a readable 503), and the Word document
// built from the same facts.

const ROOM_NAME = '<script>alert(1)</script> closet';
const WIDTH = 640;
const HEIGHT = 480;
const THUMB_EDGE = 160;

let cookie = '';
let api: ApiClient;
let site: Site;

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, {
    client: 'Report & Co',
    property: 'Clinic',
    room: ROOM_NAME,
    rack: 'Rack A',
    item: 'Core switch',
  });
  await api(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: {
        label: 'Drop 1',
        lengthValue: 25,
        lengthUnit: 'm',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: 'Ceiling',
        fromNode: { type: 'rack', id: site.rack },
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/rooms/${site.room}/photos`,
    {
      method: 'POST',
      body: photoForm(jpegHeader(WIDTH, HEIGHT), jpegHeader(THUMB_EDGE, THUMB_EDGE), 'Front'),
    },
    HTTP_STATUS.CREATED,
  );
  // A drawn floor with a room outline and a wall, so the report carries the
  // floor-plan drawing section.
  const { floor } = await api<{ floor: { id: string } }>(
    `/api/properties/${site.property}/floors`,
    { method: 'POST', json: { name: 'Ground' } },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/floors/${floor.id}/shapes`,
    {
      method: 'POST',
      json: {
        kind: 'room',
        points: [
          { x: 0, y: 0 },
          { x: 400, y: 0 },
          { x: 400, y: 300 },
          { x: 0, y: 300 },
        ],
        nodeType: 'room',
        nodeId: site.room,
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/floors/${floor.id}/shapes`,
    {
      method: 'POST',
      json: {
        kind: 'wall',
        points: [
          { x: 0, y: 0 },
          { x: 400, y: 0 },
        ],
      },
    },
    HTTP_STATUS.CREATED,
  );
});

describe('HTML report', () => {
  it('renders a client report with its own CSP, escaped text, and embedded thumbnails', async () => {
    const response = await call(`/api/clients/${site.client}/report`, { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toMatch(/^text\/html/u);
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'",
    );
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain(`<title>Report &amp; Co — ${env.APP_NAME}</title>`);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; closet');
    expect(html).not.toContain('<script');
    expect(html).toContain('<h2>Clinic</h2>');
    expect(html).toContain('Rack: Rack A');
    expect(html).toContain('Core switch');
    expect(html).toContain(
      '<td data-label="Label">Drop 1 <code>DR01</code></td><td data-label="Length">25 m</td>',
    );
    expect(html).toContain('Ceiling — Rack A');
    expect(html).toContain('<img src="data:image/jpeg;base64,');
    expect(html).toContain('<figcaption>Front</figcaption>');
  });

  it('draws the property’s floor plan as a server-side SVG section', async () => {
    const response = await call(`/api/properties/${site.property}/report`, { cookie });
    const html = await response.text();
    expect(html).toContain('<h3>Floor plans</h3>');
    expect(html).toContain('<figure class="floorplan">');
    expect(html).toContain('aria-label="Floor plan: Ground"');
    expect(html).toContain('<figcaption>Ground</figcaption>');
    // The drawing is resolved hexes, matching the light screen palette.
    expect(html).toContain('#1d47b3');
  });

  it('prints the topology map with its devices grouped by room', async () => {
    const response = await call(`/api/clients/${site.client}/report`, { cookie });
    const html = await response.text();
    expect(html).toContain('<section class="topology">');
    // The room's boundary is drawn behind the devices, named for a reader.
    expect(html).toContain('<g role="group" aria-label="Room ');
    // The name is escaped like every other name the report prints.
    expect(html).not.toContain('aria-label="Room <script>');
  });

  it('renders a property report scoped to that property', async () => {
    await api(
      `/api/clients/${site.client}/properties`,
      {
        method: 'POST',
        json: {
          name: 'Warehouse',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
      HTTP_STATUS.CREATED,
    );
    const response = await call(`/api/properties/${site.property}/report`, { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const html = await response.text();
    expect(html).toContain('<h1>Report &amp; Co — Clinic</h1>');
    expect(html).toContain('<h2>Clinic</h2>');
    expect(html).not.toContain('<h2>Warehouse</h2>');
    const wholeResponse = await call(`/api/clients/${site.client}/report`, { cookie });
    const whole = await wholeResponse.text();
    expect(whole).toContain('<h2>Warehouse</h2>');
    expect(whole).toContain('No rooms recorded.');
  });

  it('needs a session and 404s an unknown node', async () => {
    const anonymous = await call(`/api/clients/${site.client}/report`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const unknown = await call(`/api/clients/${crypto.randomUUID()}/report`, { cookie });
    expect(unknown.status).toBe(HTTP_STATUS.NOT_FOUND);
    const room = await call(`/api/rooms/${site.room}/report`, { cookie });
    expect(room.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

describe('PDF report without a renderer', () => {
  it('answers 503 as JSON for API callers and as a page for a browser navigation', async () => {
    const json = await call(`/api/clients/${site.client}/report.pdf`, { cookie });
    expect(json.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await json.json()).toMatchObject({ error: 'pdf_unavailable' });

    const page = await call(`/api/clients/${site.client}/report.pdf`, {
      cookie,
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    expect(page.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(page.headers.get('Content-Type')).toMatch(/^text\/html/u);
    expect(page.headers.get('Content-Security-Policy')).toContain("style-src 'unsafe-inline'");
    const html = await page.text();
    expect(html).toContain('PDF not available');
    expect(html).toContain(`href="/api/clients/${site.client}/report"`);
  });

  it('still needs a session and 404s an unknown node before rendering', async () => {
    const anonymous = await call(`/api/clients/${site.client}/report.pdf`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const unknown = await call(`/api/properties/${crypto.randomUUID()}/report.pdf`, { cookie });
    expect(unknown.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

describe('Word report', () => {
  it('writes the report as a .docx with the same facts, escaped, and a note on what is only drawn', async () => {
    const response = await call(`/api/clients/${site.client}/report.docx`, { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="Report-Co-report.docx"',
    );
    const entries = readZipStored(new Uint8Array(await response.arrayBuffer()));
    const document = zipEntryText(entries, 'word/document.xml') ?? '';
    expect(document).toContain(
      '<w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Report &amp; Co</w:t>',
    );
    expect(document).toContain('&lt;script&gt;alert(1)&lt;/script&gt; closet');
    expect(document).not.toContain('<script');
    expect(document).toContain('Rack: Rack A');
    expect(document).toContain('Core switch');
    expect(document).toContain('<w:t xml:space="preserve">Drop 1 (DR01)</w:t>');
    expect(document).toContain('Ceiling — Rack A');
    // The photo is a picture: counted, not embedded.
    expect(document).toContain('1 photo recorded under this property');
    expect(document).not.toContain('base64');
    expect(document).toContain('the drawn floor plans');
    expect(zipEntryText(entries, 'word/styles.xml')).toContain('w:styleId="Heading2"');
  });

  it('scopes a property document to that property and needs a session', async () => {
    const response = await call(`/api/properties/${site.property}/report.docx`, { cookie });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const document =
      zipEntryText(
        readZipStored(new Uint8Array(await response.arrayBuffer())),
        'word/document.xml',
      ) ?? '';
    expect(document).toContain('Report &amp; Co — Clinic');
    expect(document).not.toContain('Warehouse');
    const anonymous = await call(`/api/properties/${site.property}/report.docx`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const unknown = await call(`/api/clients/${crypto.randomUUID()}/report.docx`, { cookie });
    expect(unknown.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});
