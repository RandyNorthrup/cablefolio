// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as z from 'zod/mini';
import { RECORD_SECTIONS, sectionHref } from '../../shared/navigation.ts';
import { SCREEN_THEMES, SCREEN_WIDTHS, SCREENS, screenFile } from '../../site/content/screens.ts';
import { e2eCredentials, signIn } from '../auth.ts';
import { expect, test } from '../fixtures.ts';
import { readEstate, type DemoEstate } from './demo-estate.ts';
import { auditLayout } from './layout-audit.ts';
import type { NodeType } from '../../shared/schemas/common.ts';
import type { ScreenName } from '../../site/content/types.ts';
import type { Browser, BrowserContext, Page } from '@playwright/test';

// The docs and visual-QC screenshots of the demo estate (`npm run docs:seed`
// first). Three modes, chosen by e2e/docs/run.ts through DOCS_MODE:
//
//   docs  a curated set of the product's best views at a fixed desktop
//         (1440×900, 1×) and phone (393×852, 2×) size, light and dark, written
//         to docs/images/screens/ under stable names with an index.json the
//         README and the wiki link from;
//   qc    every route the app has, full page, at 393, 1280, 1920, and 3440
//         wide in both themes, plus the main sheets and dialogs opened, into
//         temp/qc/<date>/ with a report.json of what each page logged;
//   site  the public website's screenshots (site/content/screens.ts lists
//         them): each in the light and the dark theme, at the docs set's
//         desktop and phone sizes, written as WebP at the widths the site's
//         pages ask for into site/public/screens/ (npm run site:shots).
//
// Every shot waits for the page to settle — the network idle, no "Loading…"
// left, fonts and images in — so a picture never shows a spinner.

type Theme = 'light' | 'dark';
type Viewer = 'staff' | 'portal' | 'anonymous';

interface Frame {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  /** Phone emulation: touch, a coarse pointer, and the mobile viewport. */
  readonly phone: boolean;
}

const DESKTOP: Frame = { width: 1440, height: 900, scale: 1, phone: false };
const PHONE: Frame = { width: 393, height: 852, scale: 2, phone: true };
const QC_FRAMES: readonly Frame[] = [
  { width: 393, height: 852, scale: 1, phone: true },
  { width: 1280, height: 800, scale: 1, phone: false },
  { width: 1920, height: 1080, scale: 1, phone: false },
  { width: 3440, height: 1440, scale: 1, phone: false },
];
const THEMES: readonly Theme[] = ['light', 'dark'];

const MODES = ['docs', 'qc', 'site'] as const;
const MODE = MODES.find((mode) => mode === process.env['DOCS_MODE']) ?? 'docs';
const DOCS_DIR = path.resolve('docs', 'images', 'screens');
const QC_DIR = path.resolve('temp', 'qc', new Date().toISOString().slice(0, 10));
/** A whole QC route is eight full-page captures; a curated shot is one. */
const SHOT_TIMEOUT_MS = 300_000;
/** How long a page may take to settle before the shot is called a failure. */
const SETTLE_TIMEOUT_MS = 45_000;
/** The network counts as quiet once no request has been open for this long. */
const QUIET_MS = 600;
const QUIET_POLL_MS = 100;

// --- Sessions -----------------------------------------------------------------

type Session = Awaited<ReturnType<BrowserContext['storageState']>>;
const sessions = new Map<Viewer, Session>();

async function sessionFor(browser: Browser, viewer: Viewer, estate: DemoEstate): Promise<Session> {
  const known = sessions.get(viewer);
  if (known !== undefined) {
    return known;
  }
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    if (viewer === 'staff') {
      await signIn(page);
    } else if (viewer === 'portal') {
      await signIn(page, estate.portal);
    }
    const state = await context.storageState();
    sessions.set(viewer, state);
    return state;
  } finally {
    await context.close();
  }
}

async function open(
  browser: Browser,
  estate: DemoEstate,
  viewer: Viewer,
  frame: Frame,
  theme: Theme,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: { width: frame.width, height: frame.height },
    deviceScaleFactor: frame.scale,
    isMobile: frame.phone,
    hasTouch: frame.phone,
    colorScheme: theme,
    reducedMotion: 'reduce',
    storageState: await sessionFor(browser, viewer, estate),
  });
  // A control a shot reaches for that is not there fails the capture rather
  // than waiting out the whole test.
  context.setDefaultTimeout(SETTLE_TIMEOUT_MS);
  return context;
}

// --- Settling and capturing -------------------------------------------------

interface Watch {
  /** What spoils the picture: an uncaught page error (and, added later, a visible alert). */
  readonly fatal: string[];
  /** What the page logged without showing it: a console error, a failed API call. */
  readonly noted: string[];
  /** Requests sent and not yet answered, so a wait can tell when the page is done. */
  inflight: number;
}

/** Record what a page asks for and complains about while it is captured. */
function watch(page: Page): Watch {
  const state: Watch = { fatal: [], noted: [], inflight: 0 };
  const settled = (): void => {
    state.inflight -= 1;
  };
  page.on('request', () => {
    state.inflight += 1;
  });
  page.on('requestfinished', settled);
  page.on('requestfailed', settled);
  page.on('pageerror', (error) => state.fatal.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      state.noted.push(`console: ${message.text().slice(0, 200)}`);
    }
  });
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (response.status() >= 400 && pathname.startsWith('/api/')) {
      state.noted.push(`${String(response.status())} ${pathname}`);
    }
  });
  return state;
}

/**
 * Wait until no request has been open for a moment. Playwright's own
 * 'networkidle' is a load state: once a page has reached it, waiting for it
 * again returns at once, so it says nothing about what an action set off.
 */
async function quiet(state: Watch): Promise<void> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  let quietSince = Date.now();
  for (;;) {
    if (state.inflight > 0) {
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= QUIET_MS) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`The page never went quiet: ${String(state.inflight)} request(s) still open`);
    }
    await new Promise((resolve) => setTimeout(resolve, QUIET_POLL_MS));
  }
}

/**
 * Wait for the page to be done: the network quiet, no "Loading…" left, the
 * fonts in, and every image that will be in the picture loaded. A lazy image
 * outside the window never loads by itself, so a full-page capture scrolls
 * the page through first, and a window capture ignores what it cannot see.
 */
async function settle(page: Page, state: Watch, fullPage: boolean): Promise<void> {
  await quiet(state);
  await expect(page.getByRole('status').filter({ hasText: /^Loading/u })).toHaveCount(0, {
    timeout: SETTLE_TIMEOUT_MS,
  });
  await page.evaluate(async (scrollThrough) => {
    await document.fonts.ready;
    if (scrollThrough) {
      for (let top = 0; top < document.documentElement.scrollHeight; top += window.innerHeight) {
        window.scrollTo(0, top);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      window.scrollTo(0, 0);
    }
  }, fullPage);
  await quiet(state);
  await page.waitForFunction(
    () =>
      [...document.images].every((image) => {
        const box = image.getBoundingClientRect();
        const visible = box.bottom > 0 && box.top < window.innerHeight;
        return image.complete || (image.loading === 'lazy' && !visible);
      }),
    undefined,
    { timeout: SETTLE_TIMEOUT_MS },
  );
}

/**
 * The docs set is committed, and the signed-in owner is the developer's own
 * e2e login. Its display name in the demo database is invented, but the
 * accounts list prints the sign-in name beside it, so that one word is
 * blanked wherever it stands alone as text. The QC sweep leaves pages as
 * they are.
 */
async function blankSignInName(page: Page): Promise<void> {
  await page.evaluate((name) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.textContent?.trim() === name) {
        node.textContent = '';
      }
    }
  }, e2eCredentials().username);
}

/** Open a shot's page, settle it, act on it, settle again, and capture it. */
async function capture(
  page: Page,
  shot: Shot,
  estate: DemoEstate,
  file: string,
  fullPage: boolean,
): Promise<Watch> {
  const state = watch(page);
  await page.goto(shot.url(estate));
  await settle(page, state, fullPage);
  await shot.act?.(page, estate);
  await settle(page, state, fullPage);
  if (MODE === 'qc') {
    state.noted.push(...(await auditLayout(page)));
  } else {
    await blankSignInName(page);
  }
  await page.screenshot({ path: file, fullPage, animations: 'disabled', caret: 'hide' });
  state.fatal.push(...(await alerts(page)));
  return state;
}

/** An alert left on the page after it settled: the shot shows a failure. */
async function alerts(page: Page): Promise<string[]> {
  const texts = await page.getByRole('alert').allInnerTexts();
  return texts
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .map((text) => `alert: ${text.slice(0, 200)}`);
}

// --- Shots ----------------------------------------------------------------------

interface Shot {
  /** The file name without extension; stable, because docs link to it. */
  readonly name: string;
  readonly caption: string;
  /** The page as a reader would name it. */
  readonly page: string;
  readonly url: (estate: DemoEstate) => string;
  readonly viewer?: Viewer;
  /** Something to do once the page has settled: open a sheet, flip a face, make what it shows. */
  readonly act?: (page: Page, estate: DemoEstate) => Promise<void>;
  /** Captured at the phone width alone: the control it opens exists only on a phone. */
  readonly phoneOnly?: boolean;
}

interface DocsShot extends Shot {
  readonly frame: Frame;
  readonly theme: Theme;
}

const openPalette = async (page: Page): Promise<void> => {
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
};

/** Fold a page's side panels away, so the main view gets the width. */
const hidePanels = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Hide panels' }).click();
};

const chooseSegment =
  (group: string, option: string) =>
  async (page: Page): Promise<void> => {
    const choice = page
      .getByRole('group', { name: group, exact: true })
      .getByRole('button', { name: option, exact: true });
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
  };

const scrollTo =
  (region: string) =>
  async (page: Page): Promise<void> => {
    // To the top of the window, just below the app's sticky top bar, so the
    // shot shows the section from its heading rather than from its last line.
    // The name is matched as a part: a section's name carries its count.
    await page
      .getByRole('region', { name: region })
      .first()
      .evaluate((section) => {
        const topBar = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
        window.scrollTo(0, section.getBoundingClientRect().top + window.scrollY - topBar - 12);
      });
  };

const docsShot = (shot: Shot, frame: Frame, theme: Theme): DocsShot => ({ ...shot, frame, theme });

const DASHBOARD: Shot = {
  name: 'dashboard',
  caption: 'The dashboard: every client, what needs attention, and where the work is.',
  page: 'Dashboard',
  url: () => '/',
};
const RACK: Shot = {
  name: 'rack-front',
  caption: 'A 42U cabinet as an elevation, front face: every device at one 19-inch width.',
  page: 'Rack',
  url: (estate) => `/racks/${estate.racks.clinicMdf}`,
  // The rack itself, not the palette over it: the elevation's top under the
  // bar, so the cabinet fills the picture.
  act: async (page) => {
    await page.getByRole('list', { name: 'Rack elevation' }).evaluate((rack) => {
      const topBar = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
      window.scrollTo(0, rack.getBoundingClientRect().top + window.scrollY - topBar - 12);
    });
  },
};
const TOPOLOGY: Shot = {
  name: 'topology',
  caption: 'A saved topology view: the studio’s network drawn as it is cabled.',
  page: 'Topology',
  url: (estate) => `/clients/${estate.clients.studio}/topology`,
  act: async (page) => {
    await page.getByRole('button', { name: 'Saved views' }).click();
    await page
      .getByRole('group', { name: 'Saved views' })
      .getByRole('button', { name: 'Studio core', exact: true })
      .click();
  },
};
const PORTS: Shot = {
  name: 'ports-faceplate',
  caption: 'A 48-port switch faceplate: labels, VLANs, PoE, and what each port reaches.',
  page: 'Ports',
  url: (estate) => `/items/${estate.items.coreSwitch}/ports`,
  act: hidePanels,
};

// --- Imports, backups, first run, the digest, and the MCP panel ------
//
// The demo estate seeds none of what these screens show: no import, no backup
// destination. Each shot makes what it needs the first time, through the API
// or the page itself, and finds it again on every later run (the docs run's
// own database keeps it), so a re-taken shot never doubles anything. Every
// value is invented; the passwords and keys are random for each database.

/** The file names the docs imports carry: how a later run finds them again. */
const DOCS_DEVICE_IMPORT = 'admin-office-inventory-2026-11-13.csv';
const DOCS_VAULT_IMPORT = 'bitwarden-dental-2026-11-13.csv';
const DOCS_IMPORT_AS_OF = '2026-11-13';

const batchListSchema = z.object({
  batches: z.array(z.object({ id: z.string(), fileName: z.string() })),
});
const backupListSchema = z.object({ destinations: z.array(z.object({ name: z.string() })) });

/** A JSON reply from the docs server's API, as the signed-in page, checked against `schema`. */
async function apiJson<T>(
  page: Page,
  path: string,
  schema: z.ZodMiniType<T>,
  body?: unknown,
): Promise<T> {
  const origin = new URL(page.url()).origin;
  // A write carries the Origin the CSRF check asks of a cookie request.
  const response =
    body === undefined
      ? await page.request.get(`${origin}${path}`)
      : await page.request.post(`${origin}${path}`, { headers: { Origin: origin }, data: body });
  expect(response.ok(), `${path} answered ${String(response.status())}`).toBe(true);
  return z.parse(schema, await response.json());
}

/** One device row of an inventory file, its unset fields blank as a file leaves them. */
function scannedDevice(fields: Readonly<Record<string, string>>): Record<string, string> {
  return {
    type: 'other',
    name: '',
    make: '',
    model: '',
    serial: '',
    ipAddress: '',
    macAddress: '',
    firmware: '',
    ...fields,
  };
}

const roomItemsSchema = z.object({
  items: z.array(z.object({ id: z.string(), name: z.string(), macAddress: z.string() })),
});

/** The admin office's front office, which the docs device import lands in, with its devices. */
async function frontOffice(
  page: Page,
  estate: DemoEstate,
): Promise<{ readonly id: string } & z.infer<typeof roomItemsSchema>> {
  const { rooms } = await apiJson(
    page,
    `/api/properties/${estate.properties.office}`,
    z.object({ rooms: z.array(z.object({ id: z.string(), name: z.string() })) }),
  );
  const room = rooms.find((entry) => entry.name === 'Front office');
  if (room === undefined) {
    throw new Error('The demo estate has no Front office at the admin office');
  }
  return { id: room.id, ...(await apiJson(page, `/api/rooms/${room.id}`, roomItemsSchema)) };
}

async function importBatchId(page: Page, fileName: string): Promise<string | null> {
  const { batches } = await apiJson(page, '/api/imports', batchListSchema);
  return batches.find((batch) => batch.fileName === fileName)?.id ?? null;
}

/**
 * An inventory spreadsheet of the dental group's admin office, imported once
 * into its front office: three devices that are new (one then verified), a
 * row that is the office access point already recorded but with another
 * address and newer firmware (a change proposed, never written over), and a
 * patch panel, which the form refuses outside a rack (skipped with the
 * reason). The admin office is in no other docs shot, so the curated
 * pictures of the clinic stay as they were. The batch's id.
 */
async function ensureDeviceImport(page: Page, estate: DemoEstate): Promise<string> {
  const known = await importBatchId(page, DOCS_DEVICE_IMPORT);
  if (known !== null) {
    return known;
  }
  const room = await frontOffice(page, estate);
  const ap = room.items.find((entry) => entry.name === 'AP-OFFICE');
  if (ap === undefined) {
    throw new Error('The demo estate has no AP-OFFICE in the front office');
  }
  const { batchId } = await apiJson(
    page,
    `/api/rooms/${room.id}/import`,
    z.object({ batchId: z.string() }),
    {
      source: 'generic',
      fileName: DOCS_DEVICE_IMPORT,
      asOf: DOCS_IMPORT_AS_OF,
      rows: [
        scannedDevice({
          type: 'access_point',
          name: 'AP-OFFICE',
          make: 'Litware',
          model: 'LW-AP6 Lite',
          ipAddress: '10.21.99.36',
          macAddress: ap.macAddress,
          firmware: '6.6.77',
        }),
        scannedDevice({
          type: 'camera',
          name: 'CAM-FRONT-DOOR',
          make: 'Northwind',
          model: 'NW-C4 Dome',
          ipAddress: '10.21.30.21',
          macAddress: '02:5e:10:00:00:21',
          firmware: '2.1.0',
        }),
        scannedDevice({
          type: 'printer',
          name: 'PRN-FRONT',
          make: 'Fabrikam',
          model: 'FX-2100',
          ipAddress: '10.21.10.41',
          macAddress: '02:5e:10:00:00:41',
        }),
        scannedDevice({
          type: 'computer',
          name: 'WS-FRONT-2',
          make: 'Contoso',
          model: 'Mini 7',
          ipAddress: '10.21.10.52',
          macAddress: '02:5e:10:00:00:52',
        }),
        scannedDevice({ type: 'patch_panel', name: 'PP-FRONT', make: 'Contoso' }),
      ],
    },
  );
  // One new device verified already, so the review shows each state a row can be in.
  const { rows } = await apiJson(
    page,
    `/api/imports/${batchId}?filter=pending`,
    z.object({ rows: z.array(z.object({ id: z.string(), label: z.string() })) }),
  );
  const camera = rows.find((entry) => entry.label === 'CAM-FRONT-DOOR');
  if (camera !== undefined) {
    await apiJson(page, `/api/imports/${batchId}/decide`, z.unknown(), {
      decision: 'accept',
      rowIds: [camera.id],
    });
  }
  return batchId;
}

/** A Bitwarden export for the dental group: four logins and a card, which is not one. */
function bitwardenExport(): string {
  const secret = (): string => randomBytes(12).toString('base64url');
  // A one-time code's seed is base32: letters A–Z and digits 2–7.
  const seed = Array.from(randomBytes(16), (byte) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[byte % 32]);
  return [
    'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
    `Network,,login,Clinic firewall,,,0,https://10.20.99.1,admin,${secret()},`,
    `Network,,login,Wi-Fi controller,,,0,https://10.20.99.5,netadmin,${secret()},otpauth://totp/Controller?secret=${seed.join('')}`,
    `Cloud,,login,Practice management portal,,,0,https://portal.example.com,frontdesk@example.com,${secret()},`,
    `Cloud,,login,Domain registrar,,,0,https://registrar.example.com,it@example.com,${secret()},`,
    'Office,,card,Office card,,,0,,,,',
  ].join('\n');
}

/** The password import read as far as its preview: nothing sent yet. */
async function readPasswordExport(page: Page, estate: DemoEstate): Promise<void> {
  await page.goto('/imports/new/passwords');
  await page.getByLabel('Exported from').selectOption({ label: 'Bitwarden (CSV)' });
  await page.getByLabel('File', { exact: true }).setInputFiles({
    name: DOCS_VAULT_IMPORT,
    mimeType: 'text/csv',
    buffer: Buffer.from(bitwardenExport()),
  });
  await page.getByLabel('Into client').selectOption(estate.clients.dental);
  await page.getByLabel('As of').fill(DOCS_IMPORT_AS_OF);
  await page.getByRole('button', { name: 'Read the file' }).click();
  await expect(page.getByRole('region', { name: DOCS_VAULT_IMPORT })).toBeVisible();
}

/** Both docs imports, made once: the device scan through the API, the passwords through the page. */
async function ensureImports(page: Page, estate: DemoEstate): Promise<void> {
  await ensureDeviceImport(page, estate);
  if ((await importBatchId(page, DOCS_VAULT_IMPORT)) === null) {
    await readPasswordExport(page, estate);
    await page.getByRole('button', { name: /^Import \d+ rows?$/u }).click();
    await expect(page.getByRole('link', { name: 'Review the import' })).toBeVisible();
  }
}

/** A backup destination as the API takes it, with a fresh random key and passphrase. */
function docsDestination(
  name: string,
  fields: Readonly<Record<string, unknown>>,
): { readonly name: string } & Record<string, unknown> {
  return {
    name,
    prefix: 'nightly/',
    accessKeyId: randomBytes(16).toString('hex'),
    secretAccessKey: randomBytes(32).toString('base64url'),
    passphrase: randomBytes(24).toString('base64url'),
    ...fields,
  };
}

/**
 * Two backup destinations, added once through the API: an R2 bucket that
 * runs nightly and a paused S3 copy. Nothing is ever sent to either: the
 * addresses are invented, and no shot presses Test or Back up now.
 */
async function ensureBackupDestinations(page: Page): Promise<void> {
  const { destinations } = await apiJson(page, '/api/backups', backupListSchema);
  const wanted = [
    docsDestination('Offsite R2', {
      provider: 'r2',
      endpoint: 'https://0f1e2d3c4b5a69788796a5b4c3d2e1f0.r2.cloudflarestorage.com',
      region: 'auto',
      bucket: 'harborline-backups',
      keep: 14,
      hourUtc: 3,
    }),
    docsDestination('Second copy', {
      provider: 's3',
      endpoint: 'https://s3.us-east-1.amazonaws.com',
      region: 'us-east-1',
      bucket: 'harborline-records-copy',
      keep: 30,
      hourUtc: 5,
      enabled: false,
    }),
  ];
  for (const entry of wanted) {
    if (!destinations.some((known) => known.name === entry.name)) {
      await apiJson(page, '/api/backups', z.unknown(), entry);
    }
  }
}

/** Choose a segment by the start of its label: a segment whose label carries a count. */
const chooseSegmentStarting =
  (group: string, start: string) =>
  async (page: Page): Promise<void> => {
    const choice = page
      .getByRole('group', { name: group, exact: true })
      .getByRole('button', { name: new RegExp(`^${start}`, 'u') });
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
  };

/** Records marked seen in the audit's picture. */
const AUDIT_SEEN = 3;

/** An audit walk under way with its first few records seen: begun once, and left so for later runs. */
const walkAudit = async (page: Page): Promise<void> => {
  const main = page.getByRole('main');
  const start = main.getByRole('button', { name: 'Start audit' });
  if (await start.isVisible()) {
    await start.click();
  }
  await expect(main.getByRole('button', { name: 'Finish audit' })).toBeVisible();
  const seen = main.getByRole('list', { name: 'Seen this visit' }).getByRole('listitem');
  for (let count = await seen.count(); count < AUDIT_SEEN; count += 1) {
    await main
      .getByRole('button', { name: /^Seen: /u })
      .first()
      .click();
    await expect(seen).toHaveCount(count + 1);
  }
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
};

/** From a rack to the power its UPS gives: the device's own Connections part. */
const openUps = async (page: Page): Promise<void> => {
  await page
    .getByRole('list', { name: 'Mounted devices' })
    .getByRole('link', { name: /^U.*UPS-01/u })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'UPS-01' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Connections', exact: true }).click();
  await expect(page.getByRole('region', { name: /^Power/u })).toBeVisible();
};

const DOCS_SHOTS: readonly DocsShot[] = [
  docsShot(DASHBOARD, DESKTOP, 'light'),
  docsShot({ ...DASHBOARD, name: 'dashboard-dark' }, DESKTOP, 'dark'),
  docsShot(
    {
      name: 'client',
      caption: 'A client: its properties, contacts, tags, and notes, with the rest a click away.',
      page: 'Client',
      url: (estate) => `/clients/${estate.clients.dental}`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'property',
      caption:
        'A property: how to get in, what is there, its rooms, and the row of links to its other parts.',
      page: 'Property',
      url: (estate) => `/properties/${estate.properties.clinic}`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'floor-plan',
      caption: 'The floor plan editor: rooms outlined, devices pinned, runs drawn between them.',
      page: 'Property — floor plan',
      url: (estate) => `/properties/${estate.properties.clinic}/plan`,
      act: scrollTo('Floor plan'),
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'room',
      caption: 'A room: the devices in it and the cable runs that end there.',
      page: 'Room',
      url: (estate) => `/rooms/${estate.rooms.reception}`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(RACK, DESKTOP, 'light'),
  docsShot(
    {
      ...RACK,
      name: 'rack-back',
      caption: 'The same cabinet from the back: the PDUs and full-depth gear.',
      act: chooseSegment('Rack face', 'Back'),
    },
    DESKTOP,
    'light',
  ),
  docsShot({ ...RACK, name: 'rack-front-dark' }, DESKTOP, 'dark'),
  docsShot(
    {
      name: 'device',
      caption: 'A device: what it is, its credentials, its warranty, and its notes.',
      page: 'Device',
      url: (estate) => `/items/${estate.items.firewall}`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(PORTS, DESKTOP, 'light'),
  docsShot({ ...PORTS, name: 'ports-faceplate-dark' }, DESKTOP, 'dark'),
  docsShot(TOPOLOGY, DESKTOP, 'light'),
  docsShot(
    {
      ...TOPOLOGY,
      name: 'topology-wiring',
      caption: 'The wiring view: every run colored by its cable type.',
      act: async (page, estate) => {
        await TOPOLOGY.act?.(page, estate);
        await chooseSegment('View', 'Wiring')(page);
      },
    },
    DESKTOP,
    'dark',
  ),
  docsShot(
    {
      name: 'cable-run',
      caption: 'A cable run with its certifier readings, including the one that failed.',
      page: 'Cable run',
      url: (estate) => `/drops/${estate.drops.failing}`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'vlan',
      caption: 'A VLAN: its subnet, DHCP range, and the addresses in use on it.',
      page: 'VLAN',
      url: (estate) => `/vlans/${estate.vlan}`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'photos',
      caption: 'The property’s photo timeline, by day, with tags such as before and after.',
      page: 'Photo timeline',
      url: (estate) => `/properties/${estate.properties.clinic}/photos`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'report',
      caption:
        'The handover report, as HTML: score, contacts, networks, and counts; it also exports to PDF and Word.',
      page: 'Report',
      url: (estate) => `/api/properties/${estate.properties.clinic}/report`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'labels',
      caption: 'Printable labels for every rack, device, and run, with QR codes.',
      page: 'Labels',
      url: (estate) => `/racks/${estate.racks.clinicMdf}/labels`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'command-palette',
      caption:
        'Search everything from the command palette (Ctrl+K), each device by its type’s icon.',
      page: 'Command palette',
      url: () => '/',
      act: async (page) => {
        await openPalette(page);
        await page.keyboard.type('cam');
        await expect(page.getByRole('option', { name: /CAM-ENTRANCE/u })).toBeVisible();
      },
    },
    DESKTOP,
    'dark',
  ),
  docsShot(
    {
      name: 'attention',
      caption: 'Needs attention: failed tests, warranties running out, open requests.',
      page: 'Attention',
      url: () => '/attention',
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'resources',
      caption: 'Every device across every client, as one sortable table.',
      page: 'Resources',
      url: () => '/resources/devices',
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'offline',
      caption: 'Properties kept on the phone for a site with no signal.',
      page: 'Offline',
      // Nothing is kept in a fresh browser, so keep the clinic first.
      url: (estate) => `/properties/${estate.properties.clinic}`,
      act: async (page) => {
        await page.getByRole('button', { name: 'Keep offline' }).click();
        await expect(page.getByText(/^Kept offline /u)).toBeVisible();
        await page.goto('/offline');
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'security',
      caption: 'Account security: where you are signed in, and your second sign-in step.',
      page: 'Security',
      url: () => '/security',
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'users',
      caption: 'People: staff accounts and client-portal sign-ins.',
      page: 'Users',
      url: () => '/users',
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'imports',
      caption:
        'Imports: passwords, an IT Glue export, or a Hudu export, and every import so far with where its rows stand.',
      page: 'Imports',
      url: () => '/imports',
      act: async (page, estate) => {
        await ensureImports(page, estate);
        await page.goto('/imports');
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'import-review',
      caption:
        'An import’s review: new devices waiting to be verified, a change proposed field by field, and a skipped row with its reason.',
      page: 'Import review',
      url: () => '/imports',
      act: async (page, estate) => {
        await page.goto(`/imports/${await ensureDeviceImport(page, estate)}`);
        await chooseSegmentStarting('Where the rows stand', 'All')(page);
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'imported-device',
      caption:
        'A device an import made: until someone verifies it, its page names the import it came from.',
      page: 'Device',
      url: () => '/imports',
      act: async (page, estate) => {
        await ensureDeviceImport(page, estate);
        const { items } = await frontOffice(page, estate);
        const printer = items.find((entry) => entry.name === 'PRN-FRONT');
        if (printer === undefined) {
          throw new Error('The docs import made no PRN-FRONT');
        }
        await page.goto(`/items/${printer.id}`);
        await expect(page.getByRole('region', { name: 'Imported' })).toBeVisible();
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'vault-imported',
      caption: 'Imported vault entries, each marked until its import is reviewed.',
      page: 'Client',
      url: () => '/imports',
      act: async (page, estate) => {
        await ensureImports(page, estate);
        await page.goto(`/clients/${estate.clients.dental}/credentials`);
        await expect(page.getByRole('region', { name: /^Vault/u })).toBeVisible();
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'import-passwords',
      caption:
        'A password export read in the browser: every login listed, its password and one-time code never shown.',
      page: 'Import passwords',
      url: () => '/imports',
      act: readPasswordExport,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'backups',
      caption:
        'Backups: each destination in your own bucket, with its hour, how many it keeps, and how its newest run went.',
      page: 'Backups',
      url: () => '/backups',
      act: async (page) => {
        await ensureBackupDestinations(page);
        await page.reload();
        await expect(page.getByText('Offsite R2', { exact: true })).toBeVisible();
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'backups-add',
      caption: 'Adding a backup destination: the bucket, its key, the passphrase, and the hour.',
      page: 'Backups',
      url: () => '/backups',
      act: async (page) => {
        await page.getByRole('main').getByRole('button', { name: 'Add destination' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'template-gallery',
      caption:
        'The template gallery: the sample client, property templates, device sets, checklists, and work orders.',
      page: 'Template gallery',
      url: () => '/templates',
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'property-from-template',
      caption: 'A new property from a template: the line under it says what it makes.',
      page: 'Client',
      url: (estate) => `/clients/${estate.clients.studio}`,
      act: async (page) => {
        await page
          .getByRole('region', { name: /^Properties/u })
          .getByRole('button', { name: 'New from template' })
          .click();
        await expect(page.getByRole('dialog')).toBeVisible();
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'digest',
      caption: 'The expiry digest on your profile: weekly or monthly, read from recorded dates.',
      page: 'Profile',
      url: () => '/profile',
      act: async (page) => {
        await scrollTo('Expiry digest')(page);
        const weekly = page
          .getByRole('group', { name: 'Send me the digest', exact: true })
          .getByRole('button', { name: 'Weekly', exact: true });
        if ((await weekly.getAttribute('aria-pressed')) !== 'true') {
          await weekly.click();
          await expect(weekly).toHaveAttribute('aria-pressed', 'true');
          // Reloaded, so the saved toast is not in the picture.
          await page.reload();
          await scrollTo('Expiry digest')(page);
        }
      },
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'connect-ai-client',
      caption:
        'Connect an AI client: the MCP server’s address and the setup for Claude, Claude Code, and other clients.',
      page: 'API tokens',
      url: () => '/api-tokens',
      act: async (page) => {
        await chooseSegment('AI client', 'Claude Code')(page);
        await scrollTo('Connect an AI client')(page);
      },
    },
    DESKTOP,
    'dark',
  ),
  docsShot(
    {
      name: 'checklist',
      caption: 'A commissioning checklist: who checked each step and when.',
      page: 'Checklist',
      url: (estate) => `/checklists/${estate.checklist}`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'work-order',
      caption: 'A work order: its tasks, the materials to bring, and the customer’s sign-off.',
      page: 'Work order',
      url: (estate) => `/work-orders/${estate.workOrder}`,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'audit-walk',
      caption: 'An audit walk under way: what is still to be seen, room by room.',
      page: 'Audit walk',
      url: (estate) => `/properties/${estate.properties.library}/audit`,
      act: walkAudit,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'power',
      caption: 'What a UPS feeds: its load, and the device on each outlet.',
      page: 'Device — connections',
      url: (estate) => `/racks/${estate.racks.clinicMdf}`,
      act: openUps,
    },
    DESKTOP,
    'light',
  ),
  docsShot(
    {
      name: 'portal',
      caption: 'The client portal: what a client sees of its own sites.',
      page: 'Client portal',
      url: () => '/',
      viewer: 'portal',
    },
    DESKTOP,
    'light',
  ),
  docsShot({ ...DASHBOARD, name: 'phone-dashboard' }, PHONE, 'light'),
  docsShot(
    {
      name: 'phone-property',
      caption: 'A property on a phone.',
      page: 'Property',
      url: (estate) => `/properties/${estate.properties.clinic}`,
    },
    PHONE,
    'light',
  ),
  docsShot(
    {
      ...RACK,
      name: 'phone-rack',
      caption: 'The rack elevation on a phone.',
      act: scrollTo('Rack contents'),
    },
    PHONE,
    'dark',
  ),
  docsShot(
    {
      name: 'phone-device',
      caption: 'A device on a phone, as a technician reads it on site.',
      page: 'Device',
      url: (estate) => `/items/${estate.items.receptionAp}`,
    },
    PHONE,
    'light',
  ),
  docsShot(
    {
      name: 'phone-cable-run',
      caption: 'A cable run and its readings on a phone.',
      page: 'Cable run',
      url: (estate) => `/drops/${estate.drops.failing}`,
    },
    PHONE,
    'dark',
  ),
];

/** Every route of the app, for the QC sweep (AuthenticatedApp, AppRoutes, portal, share, report). */
function qcShots(): Shot[] {
  const staff = (name: string, url: (estate: DemoEstate) => string): Shot => ({
    name,
    caption: '',
    page: name,
    url,
  });
  // Every part of a record's page but its overview, which is listed by name below.
  const parts = (type: NodeType, id: (estate: DemoEstate) => string): Shot[] =>
    RECORD_SECTIONS[type].map((section) =>
      staff(`${type}-${section}`, (estate) => sectionHref(type, id(estate), section)),
    );
  return [
    staff('dashboard', () => '/'),
    staff('settings', () => '/settings'),
    staff('settings-appearance', () => '/settings/appearance'),
    staff('checklist-templates', () => '/checklist-templates'),
    staff('api-reference', () => '/api-reference'),
    staff('users', () => '/users'),
    staff('organization', () => '/organization'),
    staff('audit-log', () => '/audit-log'),
    staff('profile', () => '/profile'),
    staff('security', () => '/security'),
    staff('api-tokens', () => '/api-tokens'),
    staff('webhooks', () => '/webhooks'),
    staff('naming', () => '/naming'),
    staff('presets', () => '/presets'),
    staff('preset-layout', (estate) => `/presets/${estate.preset}/layout`),
    staff('report-settings', () => '/report-settings'),
    staff('recycle-bin', () => '/recycle-bin'),
    // A fresh browser keeps nothing, so keep the clinic first: an empty list
    // hides the rows the page is for.
    {
      ...staff('offline', (estate) => `/properties/${estate.properties.clinic}`),
      act: async (page) => {
        await page.getByRole('button', { name: 'Keep offline' }).click();
        await expect(page.getByText(/^Kept offline /u)).toBeVisible();
        await page.goto('/offline');
      },
    },
    staff('search', () => '/search?q=AP'),
    staff('resources', () => '/resources'),
    ...[
      'clients',
      'properties',
      'rooms',
      'racks',
      'devices',
      'ports',
      'runs',
      'links',
      'contacts',
      'vlans',
      'wlans',
      'checklists',
      'files',
    ].map((type) => staff(`resources-${type}`, () => `/resources/${type}`)),
    staff('racks', () => '/racks'),
    staff('stock', () => '/stock'),
    staff('attention', () => '/attention'),
    staff('map', () => '/map'),
    staff('topology', (estate) => `/clients/${estate.clients.dental}/topology`),
    // A saved view over a property with floors: the rooms' FLOOR badges and a filtered map.
    { ...TOPOLOGY, name: 'topology-studio', caption: '', page: 'topology-studio' },
    staff('client', (estate) => `/clients/${estate.clients.dental}`),
    staff('client-studio', (estate) => `/clients/${estate.clients.studio}`),
    staff('property', (estate) => `/properties/${estate.properties.clinic}`),
    staff('property-studio', (estate) => `/properties/${estate.properties.studio}`),
    staff('property-labels', (estate) => `/properties/${estate.properties.clinic}/labels`),
    staff('property-pathways', (estate) => `/properties/${estate.properties.clinic}/pathways`),
    staff('property-import', (estate) => `/properties/${estate.properties.clinic}/import`),
    staff('property-photos', (estate) => `/properties/${estate.properties.clinic}/photos`),
    staff('room', (estate) => `/rooms/${estate.rooms.serverRoom}`),
    staff('room-import', (estate) => `/rooms/${estate.rooms.reception}/import`),
    staff('rack', (estate) => `/racks/${estate.racks.clinicMdf}`),
    // The back face, where the full-depth devices must sit at their front units.
    {
      ...staff('rack-back', (estate) => `/racks/${estate.racks.clinicMdf}`),
      act: chooseSegment('Rack face', 'Back'),
    },
    staff('rack-labels', (estate) => `/racks/${estate.racks.clinicMdf}/labels`),
    // An open frame with AV gear: the receiver's and the amplifier's faces.
    staff('rack-studio', (estate) => `/racks/${estate.racks.studioIdf}`),
    // Every device picture at the heights it is made for.
    staff('rack-studio-b', (estate) => `/racks/${estate.racks.studioIdfB}`),
    staff('item', (estate) => `/items/${estate.items.firewall}`),
    staff('item-ap', (estate) => `/items/${estate.items.receptionAp}`),
    staff('item-ports', (estate) => `/items/${estate.items.coreSwitch}/ports`),
    staff('drop', (estate) => `/drops/${estate.drops.failing}`),
    staff('checklist', (estate) => `/checklists/${estate.checklist}`),
    staff('vlan', (estate) => `/vlans/${estate.vlan}`),
    staff('work-order', (estate) => `/work-orders/${estate.workOrder}`),
    staff('article', (estate) => `/articles/${estate.article}`),
    ...parts('client', (estate) => estate.clients.dental),
    ...parts('property', (estate) => estate.properties.clinic),
    ...parts('room', (estate) => estate.rooms.serverRoom),
    ...parts('rack', (estate) => estate.racks.clinicMdf),
    ...parts('item', (estate) => estate.items.coreSwitch),
    ...parts('drop', (estate) => estate.drops.failing),
    staff('not-found', () => '/no-such-page'),
    staff('report-property', (estate) => `/api/properties/${estate.properties.clinic}/report`),
    staff('report-client', (estate) => `/api/clients/${estate.clients.dental}/report`),
    { name: 'login', caption: '', page: 'Login', url: () => '/login', viewer: 'anonymous' },
    { name: 'forgot', caption: '', page: 'Forgot', url: () => '/forgot', viewer: 'anonymous' },
    { name: 'reset', caption: '', page: 'Reset', url: () => '/reset', viewer: 'anonymous' },
    { name: 'share', caption: '', page: 'Share', url: (e) => e.sharePath, viewer: 'anonymous' },
    { name: 'portal-home', caption: '', page: 'Portal', url: () => '/', viewer: 'portal' },
    {
      name: 'portal-profile',
      caption: '',
      page: 'Portal',
      url: () => '/profile',
      viewer: 'portal',
    },
    {
      name: 'portal-property',
      caption: '',
      page: 'Portal',
      url: (estate) => `/properties/${estate.properties.clinic}`,
      viewer: 'portal',
    },
    {
      name: 'portal-checklist',
      caption: '',
      page: 'Portal',
      url: (estate) => `/checklists/${estate.checklist}`,
      viewer: 'portal',
    },
    // The main sheets and dialogs, opened.
    {
      name: 'dialog-command-palette',
      caption: '',
      page: 'Command palette',
      url: () => '/',
      act: openPalette,
    },
    {
      name: 'dialog-account-menu',
      caption: '',
      page: 'Account menu',
      url: () => '/',
      act: async (page) => {
        await page
          .getByRole('banner')
          .getByRole('button', { name: /^Account: /u })
          .click();
        await expect(page.getByRole('group', { name: 'Account' })).toBeVisible();
      },
    },
    {
      name: 'dialog-views-menu',
      caption: '',
      page: 'Views menu',
      url: () => '/',
      phoneOnly: true,
      act: async (page) => {
        await page.getByRole('banner').getByRole('button', { name: 'Views' }).click();
        await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
      },
    },
    {
      name: 'dialog-add-device',
      caption: '',
      page: 'Add device',
      url: (estate) => `/rooms/${estate.rooms.reception}`,
      act: async (page) => {
        await page.getByRole('button', { name: 'Add device' }).first().click();
        await expect(page.getByRole('form', { name: 'Add device' })).toBeVisible();
      },
    },
    {
      name: 'dialog-edit-link',
      caption: '',
      page: 'Edit link',
      url: (estate) => `/items/${estate.items.receptionAp}/connections`,
      act: async (page) => {
        await page
          .getByRole('button', { name: /^Edit link to / })
          .first()
          .click();
        await expect(page.getByRole('dialog', { name: 'Edit link' })).toBeVisible();
      },
    },
    {
      name: 'dialog-more-actions',
      caption: '',
      page: 'More actions',
      url: (estate) => `/properties/${estate.properties.clinic}`,
      act: async (page) => {
        const main = page.getByRole('main');
        await main.getByRole('button', { name: 'More actions' }).click();
        await expect(main.getByRole('group', { name: 'More actions' })).toBeVisible();
      },
    },
    {
      name: 'dialog-header-search',
      caption: '',
      page: 'Header search',
      url: () => '/',
      // The search opens over the bar only on a phone; wider, the box is there all along.
      phoneOnly: true,
      act: async (page) => {
        const header = page.getByRole('banner');
        await header.getByRole('button', { name: 'Search', exact: true }).click();
        await header.getByRole('searchbox', { name: 'Search' }).fill('cam');
      },
    },
    {
      name: 'dialog-scan',
      caption: '',
      page: 'Scan sheet',
      url: () => '/search',
      // Scanning is offered where there is a camera to point: on a phone.
      phoneOnly: true,
      act: async (page) => {
        await page.getByRole('button', { name: 'Scan a code' }).first().click();
        await expect(page.getByRole('dialog')).toBeVisible();
      },
    },
    // The demo estate seeds no webhook and gives the firewall no note or
    // file, so these add one the first time (the run's own database keeps
    // it) and reload, so no toast is in the picture. The webhook is switched
    // off: the note and file are map changes, and a QC run sends nothing out.
    ...((): Shot[] => {
      const hookUrl = 'https://hooks.example.com/project-map';
      const withWebhook = async (page: Page): Promise<void> => {
        const main = page.getByRole('main');
        if ((await main.getByText(hookUrl).count()) === 0) {
          await main.getByRole('button', { name: 'Add webhook' }).click();
          const form = page.getByRole('form', { name: 'Add webhook' });
          await form.getByLabel('URL').fill(hookUrl);
          await form.getByRole('button', { name: 'Add webhook' }).click();
          await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
          await expect(main.getByText(hookUrl)).toBeVisible();
        }
        const enabled = main.getByRole('switch', { name: `Enabled: ${hookUrl}` });
        if ((await enabled.getAttribute('aria-checked')) === 'true') {
          await enabled.click();
          await expect(enabled).toHaveAttribute('aria-checked', 'false');
          await page.reload();
          await expect(main.getByText(hookUrl)).toBeVisible();
        }
      };
      const note = 'Firmware 9.2.3 staged; the reboot window is Sunday 06:00.';
      const fileTitle = 'Running config';
      return [
        { ...staff('webhooks-endpoints', () => '/webhooks'), act: withWebhook },
        {
          ...staff('dialog-webhook-more', () => '/webhooks'),
          act: async (page) => {
            await withWebhook(page);
            await page.getByRole('button', { name: `More actions: ${hookUrl}` }).click();
            await expect(
              page.getByRole('group', { name: `More actions: ${hookUrl}` }),
            ).toBeVisible();
          },
        },
        {
          ...staff('dialog-add-webhook', () => '/webhooks'),
          act: async (page) => {
            await page.getByRole('main').getByRole('button', { name: 'Add webhook' }).click();
            await expect(page.getByRole('form', { name: 'Add webhook' })).toBeVisible();
          },
        },
        {
          ...staff('item-notes', (estate) => `/items/${estate.items.firewall}`),
          act: async (page) => {
            const notes = page.getByRole('region', { name: 'Notes', exact: true });
            await expect(notes.getByRole('button', { name: 'Write a note' })).toBeVisible();
            if ((await notes.getByText(note).count()) === 0) {
              await notes.getByRole('button', { name: 'Write a note' }).click();
              const form = notes.getByRole('form', { name: 'Add note' });
              await form.getByLabel('New note').fill(note);
              await form.getByRole('button', { name: 'Add note' }).click();
              await expect(notes.getByText(note)).toBeVisible();
              await page.reload();
            }
          },
        },
        {
          ...staff('item-one-file', (estate) => `/items/${estate.items.firewall}/files`),
          act: async (page) => {
            const files = page.getByRole('region', { name: 'Files', exact: true });
            await expect(files.getByRole('button', { name: 'Add file' })).toBeVisible();
            if ((await files.getByRole('link', { name: fileTitle }).count()) === 0) {
              await files.getByLabel('Choose file').setInputFiles({
                name: 'fw-edge-running.cfg',
                mimeType: 'text/plain',
                buffer: Buffer.from('config system global\n  set hostname FW-EDGE\nend\n'),
              });
              const form = page.getByRole('form', { name: 'Add file' });
              await form.getByLabel('Kind').selectOption('config');
              await form.getByLabel('Title').fill(fileTitle);
              await form.getByRole('button', { name: 'Upload file' }).click();
              await expect(files.getByRole('link', { name: fileTitle })).toBeVisible();
              await page.reload();
            }
          },
        },
      ];
    })(),
  ];
}

// --- The runs -------------------------------------------------------------------

const indexEntrySchema = z.object({
  file: z.string(),
  page: z.string(),
  theme: z.enum(['light', 'dark']),
  width: z.number(),
  caption: z.string(),
});
const observationSchema = z.object({
  shot: z.string(),
  url: z.string(),
  problems: z.array(z.string()),
});
/** What one QC capture logged, for temp/qc/<date>/report.json. */
type Observation = z.infer<typeof observationSchema>;

/**
 * Add or replace one entry of a JSON list on disk, keyed by `key`, and keep
 * the list in `order`. Each shot records itself as it finishes, so the list
 * survives a failed shot restarting the worker, and a single shot re-taken
 * with --grep updates its own row without dropping the others.
 */
function record<T extends object>(
  file: string,
  listName: string,
  schema: z.ZodMiniType<T>,
  entry: T,
  key: (value: T) => string,
  order: (value: T) => number | string,
): void {
  const stored = existsSync(file)
    ? z.parse(z.record(z.string(), z.array(schema)), JSON.parse(readFileSync(file, 'utf8')))
    : {};
  const rest = (stored[listName] ?? []).filter((other) => key(other) !== key(entry));
  const list = [...rest, entry].toSorted((a, b) => {
    const [left, right] = [order(a), order(b)];
    return left < right ? -1 : left > right ? 1 : 0;
  });
  writeFileSync(file, `${JSON.stringify({ [listName]: list }, null, 2)}\n`);
}

// --- The public website's set ------------------------------------------------------

const SITE_DIR = path.resolve('site', 'public');
/** WebP quality for the site's screenshots: text stays crisp, files stay small. */
const WEBP_QUALITY = 0.86;

function docsShotNamed(name: string): Shot {
  const shot = DOCS_SHOTS.find((each) => each.name === name);
  if (shot === undefined) {
    throw new Error(`No docs shot "${name}"`);
  }
  return shot;
}

/** Each picture the site shows: a shot the docs set already takes, or one of the site's own. */
const SITE_SHOTS: Readonly<Record<ScreenName, Shot>> = {
  dashboard: DASHBOARD,
  rack: RACK,
  ports: PORTS,
  'cable-run': docsShotNamed('cable-run'),
  'floor-plan': docsShotNamed('floor-plan'),
  topology: TOPOLOGY,
  'topology-wiring': docsShotNamed('topology-wiring'),
  labels: docsShotNamed('labels'),
  report: docsShotNamed('report'),
  checklist: docsShotNamed('checklist'),
  portal: docsShotNamed('portal'),
  'api-reference': {
    name: 'api-reference',
    caption: '',
    page: 'API reference',
    url: () => '/api-reference',
  },
  security: docsShotNamed('security'),
  offline: docsShotNamed('offline'),
  'phone-property': docsShotNamed('phone-property'),
  'phone-rack': docsShotNamed('phone-rack'),
  'phone-cable-run': docsShotNamed('phone-cable-run'),
};

/** A PNG as WebP at each width, encoded by the browser itself so no image library is needed. */
async function webpAtWidths(
  context: BrowserContext,
  png: Buffer,
  widths: readonly number[],
): Promise<string[]> {
  const encoder = await context.newPage();
  try {
    return await encoder.evaluate(
      async ({ source, sizes, quality }) => {
        const picture = await fetch(source);
        const bitmap = await createImageBitmap(await picture.blob());
        return sizes.map((width) => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = Math.round((bitmap.height * width) / bitmap.width);
          const drawing = canvas.getContext('2d');
          if (drawing === null) {
            throw new Error('No 2D canvas');
          }
          drawing.imageSmoothingQuality = 'high';
          drawing.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/webp', quality).split(',', 2)[1] ?? '';
        });
      },
      {
        source: `data:image/png;base64,${png.toString('base64')}`,
        sizes: [...widths],
        quality: WEBP_QUALITY,
      },
    );
  } finally {
    await encoder.close();
  }
}

if (MODE === 'site') {
  test.describe('site screenshots', () => {
    test.beforeAll(() => {
      mkdirSync(path.join(SITE_DIR, 'screens'), { recursive: true });
    });

    for (const screen of Object.values(SCREENS)) {
      for (const theme of SCREEN_THEMES) {
        test(`${screen.name} ${theme}`, async ({ browser }) => {
          test.setTimeout(SHOT_TIMEOUT_MS);
          const estate = readEstate();
          const shot = SITE_SHOTS[screen.name];
          const frame = screen.frame === 'phone' ? PHONE : DESKTOP;
          const context = await open(browser, estate, shot.viewer ?? 'staff', frame, theme);
          try {
            const page = await context.newPage();
            const file = path.resolve('temp', 'site-shots', `${screen.name}-${theme}.png`);
            mkdirSync(path.dirname(file), { recursive: true });
            const { fatal } = await capture(page, shot, estate, file, false);
            expect(fatal, `${screen.name} shows a failure`).toEqual([]);
            const widths = SCREEN_WIDTHS[screen.frame];
            const encoded = await webpAtWidths(context, readFileSync(file), widths);
            for (const [index, width] of widths.entries()) {
              writeFileSync(
                path.join(SITE_DIR, screenFile(screen.name, theme, width)),
                Buffer.from(encoded[index] ?? '', 'base64'),
              );
            }
          } finally {
            await context.close();
          }
        });
      }
    }
  });
} else if (MODE === 'docs') {
  test.describe('docs screenshots', () => {
    const indexFile = path.join(DOCS_DIR, 'index.json');

    test.beforeAll(() => {
      mkdirSync(DOCS_DIR, { recursive: true });
    });

    for (const shot of DOCS_SHOTS) {
      test(shot.name, async ({ browser }, testInfo) => {
        test.setTimeout(SHOT_TIMEOUT_MS);
        const estate = readEstate();
        const context = await open(browser, estate, shot.viewer ?? 'staff', shot.frame, shot.theme);
        try {
          const page = await context.newPage();
          const file = `${shot.name}.png`;
          const { fatal, noted } = await capture(
            page,
            shot,
            estate,
            path.join(DOCS_DIR, file),
            false,
          );
          // A docs picture must not show a failure; what the page only
          // logged is kept on the result for the QC record.
          for (const complaint of noted) {
            testInfo.annotations.push({ type: 'logged', description: complaint });
            console.warn(`${shot.name}: ${complaint}`);
          }
          expect(fatal, `${shot.name} shows a failure`).toEqual([]);
          record(
            indexFile,
            'shots',
            indexEntrySchema,
            {
              file,
              page: shot.page,
              theme: shot.theme,
              width: shot.frame.width,
              caption: shot.caption,
            },
            (entry) => entry.file,
            (entry) => DOCS_SHOTS.findIndex((other) => `${other.name}.png` === entry.file),
          );
        } finally {
          await context.close();
        }
      });
    }
  });
} else {
  test.describe('qc screenshots', () => {
    const reportFile = path.join(QC_DIR, 'report.json');

    test.beforeAll(() => {
      mkdirSync(QC_DIR, { recursive: true });
    });

    for (const shot of qcShots()) {
      test(shot.name, async ({ browser }) => {
        test.setTimeout(SHOT_TIMEOUT_MS);
        const estate = readEstate();
        // Every size and theme is tried even when one fails, so one bad page
        // does not hide the other seven; the route fails at the end if any did.
        const failed: string[] = [];
        const frames = QC_FRAMES.filter((frame) => shot.phoneOnly !== true || frame.phone);
        for (const frame of frames) {
          for (const theme of THEMES) {
            const name = `${shot.name}--${String(frame.width)}-${theme}`;
            const context = await open(browser, estate, shot.viewer ?? 'staff', frame, theme);
            const page = await context.newPage();
            let problems: string[];
            try {
              const { fatal, noted } = await capture(
                page,
                shot,
                estate,
                path.join(QC_DIR, `${name}.png`),
                true,
              );
              problems = [...fatal, ...noted];
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              const [reason = ''] = message.split('\n', 1);
              failed.push(`${name}: ${reason}`);
              problems = [`capture failed: ${reason}`];
            } finally {
              await context.close();
            }
            const observation: Observation = { shot: name, url: page.url(), problems };
            record(
              reportFile,
              'observations',
              observationSchema,
              observation,
              (entry) => entry.shot,
              (entry) => entry.shot,
            );
          }
        }
        expect(failed, `${shot.name} could not be captured`).toEqual([]);
      });
    }
  });
}
