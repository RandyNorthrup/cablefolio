// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import {
  DEFAULT_ORGANIZATION_ID,
  IDEMPOTENCY_RESPONSE_MAX_BYTES,
  NOTE_MAX_LENGTH,
  OUTLET_MAX,
  SHARE_LABEL_MAX_LENGTH,
  VLAN_NOTES_MAX_LENGTH,
} from '../shared/constants.ts';
import { NAMING_TYPES } from '../shared/naming.ts';
import { idSchema } from '../shared/schemas/common.ts';

// The migrations run against a populated database, not only the empty one
// the Worker tests start from: rows that exist before a migration must
// survive it in the shape the code now expects. Node's SQLite is the same
// engine D1 runs, so a rebuild that drops rows here would drop them there.
// This lives with the scripts because it needs Node's own modules.

const MIGRATIONS_DIR = path.join(import.meta.dirname, '..', 'migrations');
const NOW = '2026-09-04T00:00:00.000Z';

// Each test replays the migrations from the first, a hundred and more table
// rebuilds: two to four seconds on an idle machine, and past the default five
// beside the client suite under coverage (migration 0032's test was seen at
// over five). The ceiling is not a delay; a passing test stays as fast.
vi.setConfig({ testTimeout: 30_000 });

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .toSorted();
}

function apply(db: DatabaseSync, file: string): void {
  db.exec(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
}

/** A database migrated up to (not including) `stop`, foreign keys enforced as D1 does. */
function migratedBefore(stop: string): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const file of migrationFiles()) {
    if (file === stop) {
      break;
    }
    apply(db, file);
  }
  return db;
}

/** Whether the database is past 0107, where a client must name its organization. */
function hasOrganizations(db: DatabaseSync): boolean {
  return (
    db.prepare("SELECT name FROM pragma_table_info('clients')").all() as { name: string }[]
  ).some((column) => column.name === 'organization_id');
}

function seedSite(db: DatabaseSync): void {
  db.exec(
    hasOrganizations(db)
      ? `INSERT INTO clients (id, name, organization_id, created_at, updated_at) VALUES ('c', 'Client', '${DEFAULT_ORGANIZATION_ID}', '${NOW}', '${NOW}')`
      : `INSERT INTO clients (id, name, created_at, updated_at) VALUES ('c', 'Client', '${NOW}', '${NOW}')`,
  );
  db.exec(`
    INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p', 'c', 'Property', '${NOW}', '${NOW}');
    INSERT INTO rooms (id, property_id, name, created_at, updated_at) VALUES ('r', 'p', 'Room', '${NOW}', '${NOW}');
    INSERT INTO racks (id, room_id, name, created_at, updated_at) VALUES ('k', 'r', 'Rack', '${NOW}', '${NOW}');
  `);
}

function count(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get() as { n: number };
  return row.n;
}

/** The named (`idx_`) indexes on a table, sorted: what a rebuild must put back. */
function indexNames(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`PRAGMA index_list(${table})`).all() as { name: string }[])
    .map((row) => row.name)
    .filter((name) => name.startsWith('idx_'))
    .toSorted();
}

/** Every index on `connections` since 0049 rebuilt the per-leg uniqueness. */
const CONNECTION_INDEXES = [
  'idx_connections_a',
  'idx_connections_a_port',
  'idx_connections_b',
  'idx_connections_b_port',
  'idx_connections_client',
  'idx_connections_drop',
];

describe('migration 0016 (items without a type list)', () => {
  it('keeps every item, its links, and its photos through the rebuild', () => {
    const db = migratedBefore('0016_item_types_open.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
        VALUES ('ap', 'p', 'r', 'access_point', 'AP', '${NOW}', '${NOW}');
      INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium, termination, created_at, updated_at)
        VALUES ('l', 'c', 'sw', 1, 'ap', NULL, 'cable', 'rj45', '${NOW}', '${NOW}');
      INSERT INTO photos (id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, created_at)
        VALUES ('ph', 'item', 'sw', 'k1', 't1', 'image/jpeg', 10, 4, 4, '${NOW}');
    `);
    apply(db, '0016_item_types_open.sql');
    expect(count(db, 'SELECT count(*) AS n FROM items')).toBe(2);
    expect(count(db, 'SELECT count(*) AS n FROM connections')).toBe(1);
    expect(count(db, 'SELECT count(*) AS n FROM photos')).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // A type the old CHECK did not list is now accepted; the rack-only rule still holds.
    db.exec(
      `INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at) VALUES ('wp', 'p', 'r', 'wall_patch_panel', 'Wall', '${NOW}', '${NOW}')`,
    );
    expect(() => {
      db.exec(
        `INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at) VALUES ('pp', 'p', 'r', 'patch_panel', 'Racked', '${NOW}', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    // Deleting the client still cascades through the rebuilt table.
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM items')).toBe(0);
    expect(count(db, 'SELECT count(*) AS n FROM connections')).toBe(0);
  });
});

describe('migration 0018 (credentials, open change actions)', () => {
  it('keeps every change row and accepts the credential actions afterwards', () => {
    const db = migratedBefore('0018_item_credentials.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO changes (id, at, user_id, username, action, node_type, node_id, node_name, summary, path_ids)
        VALUES ('ch', '${NOW}', 'u', 'randy', 'created', 'room', 'r', 'Room', 'Room added', '/c/p/r/');
      INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
        VALUES ('rt', 'p', 'r', 'router', 'Edge', '${NOW}', '${NOW}');
    `);
    expect(() => {
      db.exec(
        `INSERT INTO changes (id, at, user_id, username, action, node_type, node_id, node_name, summary, path_ids) VALUES ('x', '${NOW}', 'u', 'randy', 'credentials_set', 'item', 'rt', 'Edge', '', '/c/p/r/rt/')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    apply(db, '0018_item_credentials.sql');
    expect(count(db, 'SELECT count(*) AS n FROM changes')).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.exec(
      `INSERT INTO changes (id, at, user_id, username, action, node_type, node_id, node_name, summary, path_ids) VALUES ('x', '${NOW}', 'u', 'randy', 'credentials_set', 'item', 'rt', 'Edge', '', '/c/p/r/rt/')`,
    );
    db.exec(
      `INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by) VALUES ('rt', 'v1.a.b', '${NOW}', 'u')`,
    );
    // A user's removal leaves the change row, credentials go with their item.
    db.exec("DELETE FROM users WHERE id = 'u'");
    expect(count(db, 'SELECT count(*) AS n FROM changes WHERE user_id IS NULL')).toBe(2);
    db.exec("DELETE FROM items WHERE id = 'rt'");
    expect(count(db, 'SELECT count(*) AS n FROM item_credentials')).toBe(0);
  });
});

describe('migration 0027 (photo archive)', () => {
  it('fills in the client above every existing photo and leaves them current', () => {
    const db = migratedBefore('0027_photo_archive.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO clients (id, name, created_at, updated_at) VALUES ('c2', 'Other', '${NOW}', '${NOW}');
      INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p2', 'c2', 'Elsewhere', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, type, name, created_at, updated_at)
        VALUES ('spare', 'p2', 'switch', 'Spare', '${NOW}', '${NOW}');
    `);
    const insert = db.prepare(
      `INSERT INTO photos (id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, created_at)
       VALUES (?, ?, ?, ?, ?, 'image/jpeg', 10, 4, 4, '${NOW}')`,
    );
    insert.run('ph-p', 'property', 'p', 'k1', 't1');
    insert.run('ph-r', 'room', 'r', 'k2', 't2');
    insert.run('ph-k', 'rack', 'k', 'k3', 't3');
    insert.run('ph-i', 'item', 'sw', 'k4', 't4');
    insert.run('ph-spare', 'item', 'spare', 'k5', 't5');
    apply(db, '0027_photo_archive.sql');
    const rows = db
      .prepare(
        'SELECT id, client_id, archived_at, archived_by_username, archive_reason, node_name, path FROM photos ORDER BY id',
      )
      .all() as {
      id: string;
      client_id: string | null;
      archived_at: string | null;
      archived_by_username: string;
      archive_reason: string;
      node_name: string;
      path: string;
    }[];
    expect(rows.map((row) => [row.id, row.client_id])).toEqual([
      ['ph-i', 'c'],
      ['ph-k', 'c'],
      ['ph-p', 'c'],
      ['ph-r', 'c'],
      ['ph-spare', 'c2'],
    ]);
    expect(rows.every((row) => row.archived_at === null)).toBe(true);
    expect(
      rows.every(
        (row) =>
          row.archived_by_username === '' && row.archive_reason === '' && row.node_name === '',
      ),
    ).toBe(true);
    expect(rows.every((row) => row.path === '[]')).toBe(true);
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_photos_client_archived'",
      ),
    ).toBe(1);
  });
});

describe('migration 0039 (photo taken-at and tags)', () => {
  it('leaves every existing photo dateless and untagged, and refuses a malformed tag list', () => {
    const db = migratedBefore('0039_photo_taken_at_tags.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO photos (id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, created_at)
        VALUES ('ph', 'item', 'sw', 'k1', 't1', 'image/jpeg', 10, 4, 4, 'Front', '${NOW}');
    `);
    apply(db, '0039_photo_taken_at_tags.sql');
    expect(count(db, 'SELECT count(*) AS n FROM photos')).toBe(1);
    expect(db.prepare("SELECT taken_at, tags, caption FROM photos WHERE id = 'ph'").get()).toEqual({
      taken_at: null,
      tags: '[]',
      caption: 'Front',
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // A photo taken and tagged is stored as it comes; an unset date is null.
    db.exec(
      `INSERT INTO photos (id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, taken_at, tags, created_at)
         VALUES ('ph2', 'item', 'sw', 'k2', 't2', 'image/jpeg', 10, 4, 4, '', '2026-09-03T14:12:07.000Z', '["before","damage"]', '${NOW}')`,
    );
    expect(db.prepare("SELECT taken_at, tags FROM photos WHERE id = 'ph2'").get()).toEqual({
      taken_at: '2026-09-03T14:12:07.000Z',
      tags: '["before","damage"]',
    });
    // The column holds a JSON array or nothing at all: not an object, and
    // not text that never parsed.
    for (const tags of ['{"a":1}', 'before', '']) {
      expect(() => {
        db.exec(
          `INSERT INTO photos (id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, tags, created_at)
             VALUES ('bad', 'item', 'sw', 'k3', 't3', 'image/jpeg', 10, 4, 4, '', '${tags}', '${NOW}')`,
        );
      }).toThrow(/CHECK constraint failed/u);
    }
  });
});

describe('migration 0017 (WAN links)', () => {
  it('turns the old WAN text into the first WAN link and leaves other details alone', () => {
    const db = migratedBefore('0017_wan_links.sql');
    seedSite(db);
    const insert = db.prepare(
      `INSERT INTO items (id, property_id, room_id, type, name, details, created_at, updated_at) VALUES (?, 'p', 'r', ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insert.run('rt', 'router', 'Edge', JSON.stringify({ wan: 'Spectrum 1G', vlans: '10, 20' }));
    insert.run('fw', 'firewall', 'FW', JSON.stringify({ wan: '', vpn: 'WireGuard' }));
    insert.run('bare', 'router', 'Bare', '{}');
    insert.run('sw', 'switch', 'Core', JSON.stringify({ portCount: 8 }));
    apply(db, '0017_wan_links.sql');
    const details = (id: string): Record<string, unknown> => {
      const row = db.prepare('SELECT details FROM items WHERE id = ?').get(id) as {
        details: string;
      };
      return JSON.parse(row.details) as Record<string, unknown>;
    };
    expect(details('rt')).toEqual({
      vlans: '10, 20',
      wans: [
        {
          label: 'Spectrum 1G',
          isp: '',
          mode: '',
          ipAddress: '',
          gateway: '',
          vlan: '',
          interfaceName: '',
        },
      ],
    });
    expect(details('fw')).toEqual({ vpn: 'WireGuard' });
    expect(details('bare')).toEqual({});
    expect(details('sw')).toEqual({ portCount: 8 });
  });
});

describe('migrations 0019–0025 (sessions, audit, login protection, second factor, kinds, profiles, property photos)', () => {
  it('keep every photo through the 0025 rebuild and take the new columns with their defaults', () => {
    const db = migratedBefore('0019_sessions.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'r', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO photos (id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, created_at)
        VALUES ('ph', 'item', 'sw', 'photos/item/sw/ph.jpg', 'photos/item/sw/ph.thumb.jpg', 'image/jpeg', 10, 4, 3, 'Front', '${NOW}');
      INSERT INTO login_attempts (id, ip, attempted_at, success) VALUES ('la', '1.2.3.4', '${NOW}', 0);
    `);
    for (const file of migrationFiles().filter((name) => name >= '0019' && name < '0026')) {
      apply(db, file);
    }
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(count(db, 'SELECT count(*) AS n FROM photos')).toBe(1);
    // A photo may now hang off a property; the old CHECK would have refused it.
    db.exec(
      `INSERT INTO photos (id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, created_at)
         VALUES ('pp', 'property', 'p', 'photos/property/p/pp.jpg', 'photos/property/p/pp.thumb.jpg', 'image/jpeg', 10, 4, 3, '', '${NOW}')`,
    );
    expect(count(db, "SELECT count(*) AS n FROM photos WHERE node_type = 'property'")).toBe(1);
    const user = db
      .prepare(
        'SELECT must_change_password, display_name, avatar_key, mfa FROM users, (SELECT count(*) AS mfa FROM user_mfa) WHERE id = ?',
      )
      .get('u') as {
      must_change_password: number;
      display_name: string;
      avatar_key: null;
      mfa: number;
    };
    expect(user).toEqual({ must_change_password: 0, display_name: '', avatar_key: null, mfa: 0 });
    const attempt = db
      .prepare('SELECT kind, subject FROM login_attempts WHERE id = ?')
      .get('la') as {
      kind: string;
      subject: string;
    };
    expect(attempt).toEqual({ kind: 'login', subject: '' });
    const property = db
      .prepare('SELECT kind, latitude, longitude FROM properties WHERE id = ?')
      .get('p') as {
      kind: string;
      latitude: null;
      longitude: null;
    };
    expect(property).toEqual({ kind: 'business', latitude: null, longitude: null });
    expect(() => {
      db.exec("UPDATE properties SET kind = 'castle' WHERE id = 'p'");
    }).toThrow(/CHECK constraint failed/u);
    for (const table of ['sessions', 'audit_events', 'user_mfa', 'mfa_recovery_codes']) {
      expect(count(db, `SELECT count(*) AS n FROM ${table}`)).toBe(0);
    }
  });
});

describe('migration 0026 (notes log)', () => {
  it('turns every non-empty notes field into an unauthored note row, then drops the columns', () => {
    const db = migratedBefore('0026_notes.sql');
    seedSite(db);
    db.exec(`
      UPDATE clients SET notes = 'Gate code 1234', updated_at = '2026-09-01T08:00:00.000Z' WHERE id = 'c';
      UPDATE rooms SET notes = 'Key in "lockbox"' || char(10) || 'second line' WHERE id = 'r';
      INSERT INTO items (id, property_id, rack_id, type, name, notes, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', 'Uplink on port 24', '${NOW}', '${NOW}');
      INSERT INTO cable_drops (id, room_id, label, notes, created_at, updated_at)
        VALUES ('d', 'r', 'D-01', 'Runs above the ceiling', '${NOW}', '${NOW}');
    `);
    apply(db, '0026_notes.sql');
    const notes = db
      .prepare(
        'SELECT node_type, node_id, user_id, username, display_name, body, created_at, id FROM notes ORDER BY node_type',
      )
      .all() as {
      node_type: string;
      node_id: string;
      user_id: string | null;
      username: string;
      display_name: string;
      body: string;
      created_at: string;
      id: string;
    }[];
    const unauthored = { user_id: null, username: '', display_name: '' };
    expect(notes.map(({ id: _id, ...rest }) => rest)).toEqual([
      {
        ...unauthored,
        node_type: 'client',
        node_id: 'c',
        body: 'Gate code 1234',
        created_at: '2026-09-01T08:00:00.000Z',
      },
      {
        ...unauthored,
        node_type: 'drop',
        node_id: 'd',
        body: 'Runs above the ceiling',
        created_at: NOW,
      },
      {
        ...unauthored,
        node_type: 'item',
        node_id: 'sw',
        body: 'Uplink on port 24',
        created_at: NOW,
      },
      {
        ...unauthored,
        node_type: 'room',
        node_id: 'r',
        body: 'Key in "lockbox"\nsecond line',
        created_at: NOW,
      },
    ]);
    // Every id is a UUID the API's schema accepts, and no two collide.
    expect(notes.filter((note) => !z.safeParse(idSchema, note.id).success)).toEqual([]);
    expect(new Set(notes.map((note) => note.id)).size).toBe(notes.length);
    // The empty property and rack notes produced nothing; the columns are gone everywhere.
    const tables = ['clients', 'properties', 'rooms', 'racks', 'items', 'cable_drops'];
    const withNotes = tables.filter((table) => {
      const columns = db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as {
        name: string;
      }[];
      return columns.some((column) => column.name === 'notes');
    });
    expect(withNotes).toEqual([]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // The log enforces its own shape: a body must be present and bounded.
    expect(() => {
      db.exec(
        `INSERT INTO notes (id, node_type, node_id, body, created_at) VALUES ('x', 'room', 'r', '', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec(
        `INSERT INTO notes (id, node_type, node_id, body, created_at) VALUES ('x', 'room', 'r', '${'a'.repeat(NOTE_MAX_LENGTH + 1)}', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    // A removed author leaves the note behind, unattributed but still readable.
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO notes (id, node_type, node_id, user_id, username, display_name, body, created_at)
        VALUES ('n', 'room', 'r', 'u', 'randy', 'Randy', 'Checked the closet', '${NOW}');
      DELETE FROM users WHERE id = 'u';
    `);
    expect(db.prepare("SELECT user_id, username, body FROM notes WHERE id = 'n'").get()).toEqual({
      user_id: null,
      username: 'randy',
      body: 'Checked the closet',
    });
  });
});

describe('migration 0029 (item lifecycle, radios)', () => {
  it('installs every existing item, and moves a recorded channel into the first radio', () => {
    const db = migratedBefore('0029_item_lifecycle.sql');
    seedSite(db);
    const insert = db.prepare(
      `INSERT INTO items (id, property_id, room_id, type, name, details, created_at, updated_at) VALUES (?, 'p', 'r', ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insert.run('ap', 'access_point', 'Lobby AP', JSON.stringify({ ssids: 'Acme', channel: '36' }));
    insert.run('ap2', 'access_point', 'Bare AP', JSON.stringify({ ssids: 'Guest', channel: '' }));
    insert.run(
      'rt',
      'router',
      'Edge',
      JSON.stringify({ wifi: true, channel: '6', lanSubnets: '10.0.0.0/24' }),
    );
    insert.run('rt2', 'router', 'Wired', JSON.stringify({ lanSubnets: '10.0.1.0/24' }));
    insert.run('sw', 'switch', 'Core', JSON.stringify({ portCount: 8 }));
    apply(db, '0029_item_lifecycle.sql');
    const details = (id: string): Record<string, unknown> => {
      const row = db.prepare('SELECT details FROM items WHERE id = ?').get(id) as {
        details: string;
      };
      return JSON.parse(row.details) as Record<string, unknown>;
    };
    // The channel becomes the first radio's channel, band unknown; the old key is gone.
    expect(details('ap')).toEqual({
      ssids: 'Acme',
      radios: [{ band: '', channel: '36', width: '', txPower: '' }],
    });
    expect(details('rt')).toEqual({
      wifi: true,
      lanSubnets: '10.0.0.0/24',
      radios: [{ band: '', channel: '6', width: '', txPower: '' }],
    });
    // A blank channel makes no radio; anything without one is untouched.
    expect(details('ap2')).toEqual({ ssids: 'Guest' });
    expect(details('rt2')).toEqual({ lanSubnets: '10.0.1.0/24' });
    expect(details('sw')).toEqual({ portCount: 8 });
    // Every existing item is installed with nothing known of its lifecycle.
    const lifecycle = db
      .prepare(
        'SELECT status, purchased_on, installed_on, warranty_ends, support_ends, supplier, order_ref FROM items WHERE id = ?',
      )
      .get('sw');
    expect(lifecycle).toEqual({
      status: 'installed',
      purchased_on: null,
      installed_on: null,
      warranty_ends: null,
      support_ends: null,
      supplier: '',
      order_ref: '',
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // The database holds the status list itself.
    db.exec("UPDATE items SET status = 'retired' WHERE id = 'sw'");
    expect(() => {
      db.exec("UPDATE items SET status = 'lost' WHERE id = 'sw'");
    }).toThrow(/CHECK constraint failed/u);
  });
});

describe('migration 0032 (checklists)', () => {
  it('hangs lists off properties and steps off lists, keeps a ticker’s name past their account, and bounds the text', () => {
    const db = migratedBefore('0033');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO checklists (id, property_id, name, template, user_id, username, display_name, created_at, updated_at)
        VALUES ('cl', 'p', 'Commissioning', 'commissioning', 'u', 'randy', 'Randy', '${NOW}', '${NOW}');
      INSERT INTO checklist_items (id, checklist_id, position, text, done, done_by, done_by_username, done_by_display_name, done_at, note, created_at)
        VALUES ('s1', 'cl', 0, 'Label every run', 1, 'u', 'randy', 'Randy', '${NOW}', 'Both ends', '${NOW}');
      INSERT INTO checklist_items (id, checklist_id, position, text, created_at)
        VALUES ('s2', 'cl', 1, 'Test every run', '${NOW}');
    `);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // Defaults: an untouched step is open, unattributed, and without a note.
    expect(
      db
        .prepare(
          "SELECT done, done_by, done_by_username, done_at, note FROM checklist_items WHERE id = 's2'",
        )
        .get(),
    ).toEqual({
      done: 0,
      done_by: null,
      done_by_username: '',
      done_at: null,
      note: '',
    });
    // The shape is enforced: a blank name or step, an over-long note, a done flag that is not 0/1.
    for (const sql of [
      `INSERT INTO checklists (id, property_id, name, created_at, updated_at) VALUES ('x', 'p', '', '${NOW}', '${NOW}')`,
      `INSERT INTO checklist_items (id, checklist_id, position, text, created_at) VALUES ('x', 'cl', 2, '', '${NOW}')`,
      `INSERT INTO checklist_items (id, checklist_id, position, text, note, created_at) VALUES ('x', 'cl', 2, 'Step', '${'n'.repeat(1001)}', '${NOW}')`,
      `INSERT INTO checklist_items (id, checklist_id, position, text, done, created_at) VALUES ('x', 'cl', 2, 'Step', 2, '${NOW}')`,
    ]) {
      expect(() => {
        db.exec(sql);
      }).toThrow(/CHECK constraint failed/u);
    }
    // A step must belong to a list that exists.
    expect(() => {
      db.exec(
        `INSERT INTO checklist_items (id, checklist_id, position, text, created_at) VALUES ('x', 'nope', 0, 'Step', '${NOW}')`,
      );
    }).toThrow(/FOREIGN KEY constraint failed/u);
    // The account can go; the names stay on the list and the step.
    db.exec("DELETE FROM users WHERE id = 'u'");
    expect(
      db.prepare("SELECT user_id, username, display_name FROM checklists WHERE id = 'cl'").get(),
    ).toEqual({
      user_id: null,
      username: 'randy',
      display_name: 'Randy',
    });
    expect(
      db.prepare("SELECT done_by, done_by_username FROM checklist_items WHERE id = 's1'").get(),
    ).toEqual({
      done_by: null,
      done_by_username: 'randy',
    });
    // The property can go, and the list and its steps go with it.
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, 'SELECT count(*) AS n FROM checklists')).toBe(0);
    expect(count(db, 'SELECT count(*) AS n FROM checklist_items')).toBe(0);
    for (const index of ['idx_checklists_property', 'idx_checklist_items_position']) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
  });
});

describe('migration 0030 (contacts, site access)', () => {
  it('gives existing properties blank access facts and binds contacts and codes by their checks', () => {
    const db = migratedBefore('0030_contacts_and_access.sql');
    seedSite(db);
    apply(db, '0030_contacts_and_access.sql');
    expect(
      db.prepare('SELECT parking, entry, hours FROM properties WHERE id = ?').get('p'),
    ).toEqual({ parking: '', entry: '', hours: '' });
    const insert = db.prepare(
      `INSERT INTO contacts (id, node_type, node_id, name, preferred, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insert.run('ct', 'property', 'p', 'Ana', 1);
    // Only a client or a property has contacts; preferred is a flag, not a rank.
    expect(() => insert.run('x', 'room', 'r', 'Ana', 0)).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('x', 'client', 'c', '', 0)).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('x', 'client', 'c', 'Ana', 2)).toThrow(/CHECK constraint failed/u);
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_contacts_node'",
      ),
    ).toBe(1);
    // Access codes go with their property; a blank sealed value is refused.
    db.exec(
      `INSERT INTO property_access (property_id, sealed, updated_at) VALUES ('p', 'v1.a.b', '${NOW}')`,
    );
    expect(() => {
      db.exec(
        `INSERT INTO property_access (property_id, sealed, updated_at) VALUES ('p2', '', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, 'SELECT count(*) AS n FROM property_access')).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});

describe('migration 0031 (attachments, cable tests)', () => {
  it('leaves existing runs untested, keeps a file’s record past its uploader, and enforces the vocabularies', () => {
    const db = migratedBefore('0031_attachments_and_cable_tests.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO cable_drops (id, room_id, label, created_at, updated_at)
        VALUES ('d', 'r', 'D-01', '${NOW}', '${NOW}');
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
    `);
    apply(db, '0031_attachments_and_cable_tests.sql');
    expect(
      db
        .prepare('SELECT tested_on, test_result, measured_length FROM cable_drops WHERE id = ?')
        .get('d'),
    ).toEqual({ tested_on: null, test_result: '', measured_length: null });
    expect(() => {
      db.exec("UPDATE cable_drops SET test_result = 'ok' WHERE id = 'd'");
    }).toThrow(/CHECK constraint failed/u);
    db.exec(
      "UPDATE cable_drops SET tested_on = '2026-09-01', test_result = 'pass', measured_length = 42.5 WHERE id = 'd'",
    );
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    const insert = db.prepare(
      `INSERT INTO attachments (id, node_type, node_id, kind, title, filename, r2_key, content_type, size_bytes, user_id, username, display_name, created_at)
       VALUES (?, ?, 'd', ?, '', ?, ?, 'application/pdf', 10, 'u', 'randy', 'Randy', '${NOW}')`,
    );
    insert.run('a', 'drop', 'test', 'D-01.flw', 'k1');
    expect(() => {
      insert.run('b', 'link', 'test', 'x.pdf', 'k2');
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      insert.run('c', 'drop', 'photo', 'x.pdf', 'k3');
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      insert.run('e', 'drop', 'test', '', 'k4');
    }).toThrow(/CHECK constraint failed/u);
    // A removed uploader leaves the row, still named; the archive block starts empty.
    db.exec("DELETE FROM users WHERE id = 'u'");
    expect(
      db
        .prepare(
          'SELECT user_id, username, archived_at, archive_reason, node_name, path FROM attachments WHERE id = ?',
        )
        .get('a'),
    ).toEqual({
      user_id: null,
      username: 'randy',
      archived_at: null,
      archive_reason: '',
      node_name: '',
      path: '[]',
    });
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_attachments_node'",
      ),
    ).toBe(1);
  });
});

describe('migration 0037 (VLANs and subnets)', () => {
  it('keeps a tag unique inside its property, bounds the tag and the name, and goes with the property', () => {
    const db = migratedBefore('0037_vlans.sql');
    seedSite(db);
    db.exec(
      `INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p2', 'c', 'Second', '${NOW}', '${NOW}')`,
    );
    apply(db, '0037_vlans.sql');
    const insert = db.prepare(
      `INSERT INTO vlans (id, property_id, tag, name, created_at, updated_at) VALUES (?, ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insert.run('v1', 'p', 20, 'Cameras');
    // Blank cells rather than NULL, so every read treats them as "not recorded".
    expect(db.prepare('SELECT subnet, gateway, purpose FROM vlans WHERE id = ?').get('v1')).toEqual(
      {
        subnet: '',
        gateway: '',
        purpose: '',
      },
    );
    // The same tag on another property is another VLAN; twice on one is not.
    insert.run('v2', 'p2', 20, 'Cameras');
    expect(() => insert.run('v3', 'p', 20, 'Again')).toThrow(/UNIQUE constraint failed/u);
    // 1–4094 (802.1Q), and a name that is neither empty nor a paragraph.
    expect(() => insert.run('v4', 'p', 0, 'Untagged')).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('v5', 'p', 4095, 'Reserved')).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('v6', 'p', 30, '')).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('v7', 'p', 30, 'x'.repeat(61))).toThrow(/CHECK constraint failed/u);
    // A row cannot name a property that is not there, and goes when it goes.
    expect(() => insert.run('v8', 'nowhere', 40, 'Guest')).toThrow(
      /FOREIGN KEY constraint failed/u,
    );
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, 'SELECT count(*) AS n FROM vlans')).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});

describe('migration 0035 (power feeds)', () => {
  it('takes one feed per outlet and per device, and goes with the rows it names', () => {
    const db = migratedBefore('0035_power_feeds.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('ups', 'p', 'k', 'ups', 'UPS 1', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
        VALUES ('ap', 'p', 'r', 'access_point', 'AP', '${NOW}', '${NOW}');
    `);
    apply(db, '0035_power_feeds.sql');
    const insert = db.prepare(
      `INSERT INTO power_feeds (id, client_id, source_item_id, outlet, fed_item_id, created_at)
       VALUES (?, 'c', ?, ?, ?, '${NOW}')`,
    );
    insert.run('f-sw', 'ups', 1, 'sw');
    insert.run('f-ap', 'ups', 2, 'ap');
    // One cord per outlet, one cord per device, and never into itself.
    expect(() => {
      insert.run('f-again', 'ups', 1, 'ap');
    }).toThrow(/UNIQUE constraint failed/u);
    expect(() => {
      insert.run('f-twice', 'ups', 3, 'sw');
    }).toThrow(/UNIQUE constraint failed/u);
    expect(() => {
      insert.run('f-self', 'ups', 3, 'ups');
    }).toThrow(/CHECK constraint failed/u);
    // The outlet number is bounded by OUTLET_MAX, the ceiling the rules use.
    expect(() => {
      insert.run('f-zero', 'ups', 0, 'ap');
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      insert.run('f-huge', 'ups', OUTLET_MAX + 1, 'ap');
    }).toThrow(/CHECK constraint failed/u);
    expect(count(db, 'SELECT count(*) AS n FROM power_feeds')).toBe(2);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // A fed device that goes takes its feed; the client takes the rest.
    db.exec("DELETE FROM items WHERE id = 'ap'");
    expect(count(db, 'SELECT count(*) AS n FROM power_feeds')).toBe(1);
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM power_feeds')).toBe(0);
  });
});

describe('migration 0034 (device model presets)', () => {
  it('keeps a preset past its maker, bounds its fields, and refuses a name twice in any case', () => {
    const db = migratedBefore('0034_item_presets.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
    `);
    apply(db, '0034_item_presets.sql');
    db.exec(
      `INSERT INTO item_presets (id, name, type, created_by, username, created_at, updated_at)
       VALUES ('pr', 'UniFi USW-24', 'switch', 'u', 'randy', '${NOW}', '${NOW}')`,
    );
    // Defaults: nothing typed yet, and no height for a device that is not mounted.
    expect(
      db
        .prepare("SELECT make, model, units, details, extras FROM item_presets WHERE id = 'pr'")
        .get(),
    ).toEqual({ make: '', model: '', units: null, details: '{}', extras: '[]' });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // The shape is enforced: a blank name, a height out of range, and details that are not JSON.
    for (const sql of [
      `INSERT INTO item_presets (id, name, type, created_at, updated_at) VALUES ('x', '', 'switch', '${NOW}', '${NOW}')`,
      `INSERT INTO item_presets (id, name, type, created_at, updated_at) VALUES ('x', '${'n'.repeat(121)}', 'switch', '${NOW}', '${NOW}')`,
      `INSERT INTO item_presets (id, name, type, created_at, updated_at) VALUES ('x', 'Tall', '${'t'.repeat(41)}', '${NOW}', '${NOW}')`,
      `INSERT INTO item_presets (id, name, type, units, created_at, updated_at) VALUES ('x', 'Zero', 'switch', 0, '${NOW}', '${NOW}')`,
      `INSERT INTO item_presets (id, name, type, units, created_at, updated_at) VALUES ('x', 'Huge', 'switch', 51, '${NOW}', '${NOW}')`,
      `INSERT INTO item_presets (id, name, type, details, created_at, updated_at) VALUES ('x', 'Bad', 'switch', 'not json', '${NOW}', '${NOW}')`,
    ]) {
      expect(() => {
        db.exec(sql);
      }).toThrow(/CHECK constraint failed/u);
    }
    // A type the registry has but no CHECK lists is accepted, the way items are since 0016.
    db.exec(
      `INSERT INTO item_presets (id, name, type, units, created_at, updated_at) VALUES ('pr2', 'Blank 1U', 'blank_panel', 1, '${NOW}', '${NOW}')`,
    );

    // One name, whatever the case it is typed in.
    expect(() => {
      db.exec(
        `INSERT INTO item_presets (id, name, type, created_at, updated_at) VALUES ('x', 'unifi usw-24', 'switch', '${NOW}', '${NOW}')`,
      );
    }).toThrow(/UNIQUE constraint failed/u);

    // The account can go; the preset and the name on it stay.
    db.exec("DELETE FROM users WHERE id = 'u'");
    expect(
      db.prepare("SELECT created_by, username FROM item_presets WHERE id = 'pr'").get(),
    ).toEqual({ created_by: null, username: 'randy' });
    expect(count(db, 'SELECT count(*) AS n FROM item_presets')).toBe(2);
    for (const index of ['idx_item_presets_name', 'idx_item_presets_type']) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
  });
});

/** A site with a plan image on its room and a device to pin on it (migration 0038). */
function seedPlan(db: DatabaseSync): void {
  seedSite(db);
  db.exec(`
    INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
      VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
    INSERT INTO attachments (id, node_type, node_id, kind, filename, r2_key, content_type, size_bytes, created_at)
      VALUES ('plan', 'room', 'r', 'plan', 'floor.png', 'k1', 'image/png', 10, '${NOW}');
  `);
}

describe('migration 0038 (floor-plan pins)', () => {
  it('pins one node once per plan, only inside the image, and only at a pinnable node', () => {
    const db = migratedBefore('0038_plan_pins.sql');
    seedPlan(db);
    apply(db, '0038_plan_pins.sql');
    const insert = db.prepare(
      `INSERT INTO plan_pins (id, attachment_id, node_type, node_id, x, y, created_at, updated_at)
       VALUES (?, 'plan', ?, ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insert.run('p1', 'item', 'sw', 0.25, 0.75);
    expect(db.prepare('SELECT x, y FROM plan_pins WHERE id = ?').get('p1')).toEqual({
      x: 0.25,
      y: 0.75,
    });
    // The edges are inside the picture; anything past them is not.
    insert.run('p2', 'rack', 'k', 0, 1);
    for (const [x, y] of [
      [-0.01, 0.5],
      [0.5, 1.01],
    ] as const) {
      expect(() => {
        insert.run(`bad-${String(x)}-${String(y)}`, 'item', 'sw', x, y);
      }).toThrow(/CHECK constraint failed/u);
    }
    // A room is what a plan is of, not something pinned on it.
    expect(() => {
      insert.run('p3', 'room', 'r', 0.5, 0.5);
    }).toThrow(/CHECK constraint failed/u);
    // One node, one pin per plan: placing it again is a move, not a second pin.
    expect(() => {
      insert.run('p4', 'item', 'sw', 0.1, 0.1);
    }).toThrow(/UNIQUE constraint failed/u);
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_plan_pins_node'",
      ),
    ).toBe(1);
  });

  it('takes a plan’s pins with the plan, and leaves the rest of the map alone', () => {
    const db = migratedBefore('0038_plan_pins.sql');
    seedPlan(db);
    apply(db, '0038_plan_pins.sql');
    db.exec(
      `INSERT INTO plan_pins (id, attachment_id, node_type, node_id, x, y, created_at, updated_at)
       VALUES ('p1', 'plan', 'item', 'sw', 0.25, 0.75, '${NOW}', '${NOW}')`,
    );
    db.exec("DELETE FROM attachments WHERE id = 'plan'");
    expect(count(db, 'SELECT count(*) AS n FROM plan_pins')).toBe(0);
    expect(count(db, 'SELECT count(*) AS n FROM items')).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});

describe('migration 0036 (share links)', () => {
  it('adds the table, keeps a link when its author goes, and takes it with its property', () => {
    const db = migratedBefore('0036_share_links.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
    `);
    apply(db, '0036_share_links.sql');
    const insert = db.prepare(
      `INSERT INTO share_links (id, property_id, token_hash, prefix, label, created_by, created_by_username, created_at, expires_at)
       VALUES (?, 'p', ?, 'abcd1234', ?, 'u', 'randy', '${NOW}', '2026-10-04T00:00:00.000Z')`,
    );
    insert.run('s1', 'hash-one', 'For the landlord');
    insert.run('s2', 'hash-two', '');
    // A view starts at zero and never goes below it; two links cannot share a secret.
    expect(count(db, 'SELECT count(*) AS n FROM share_links WHERE view_count = 0')).toBe(2);
    expect(() => {
      insert.run('s3', 'hash-one', 'Same secret');
    }).toThrow(/UNIQUE constraint failed/u);
    expect(() => {
      db.exec("UPDATE share_links SET view_count = -1 WHERE id = 's1'");
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec(
        `UPDATE share_links SET label = '${'a'.repeat(SHARE_LABEL_MAX_LENGTH + 1)}' WHERE id = 's1'`,
      );
    }).toThrow(/CHECK constraint failed/u);
    // A link to a property that does not exist is refused outright.
    expect(() => {
      db.exec(
        `INSERT INTO share_links (id, property_id, token_hash, prefix, created_at, expires_at)
         VALUES ('s4', 'nowhere', 'hash-four', 'aaaa1111', '${NOW}', '${NOW}')`,
      );
    }).toThrow(/FOREIGN KEY constraint failed/u);

    // Removing the account that made a link must not remove the link: the
    // client's page would stop working with no record of why.
    db.exec("DELETE FROM users WHERE id = 'u'");
    const orphaned = db
      .prepare("SELECT created_by, created_by_username FROM share_links WHERE id = 's1'")
      .get() as { created_by: string | null; created_by_username: string };
    expect(orphaned).toEqual({ created_by: null, created_by_username: 'randy' });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // The property is what the link points at, so the link goes with it.
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, 'SELECT count(*) AS n FROM share_links')).toBe(0);
  });
});

describe('migration 0040 (idempotency keys)', () => {
  it('keeps one reply per key per account, bounds it, and goes with the account', () => {
    const db = migratedBefore('0040_idempotency_keys.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u2', 'sam', 'pbkdf2-sha256$1$AA$AA', 'user', 1, '${NOW}', '${NOW}');
    `);
    apply(db, '0040_idempotency_keys.sql');
    const insert = db.prepare(
      `INSERT INTO idempotency_keys (key, user_id, method, path, status, response, created_at, expires_at)
       VALUES (?, ?, ?, '/api/items/x/duplicate', ?, ?, '${NOW}', '2026-09-06T00:00:00.000Z')`,
    );
    const key = '11111111-1111-4111-8111-111111111111';
    insert.run(key, 'u', 'POST', 201, '{"item":{"id":"x"}}');
    expect(
      db.prepare('SELECT user_id, status, response FROM idempotency_keys WHERE key = ?').get(key),
    ).toEqual({ user_id: 'u', status: 201, response: '{"item":{"id":"x"}}' });
    // A 204 stores the empty string rather than nothing at all.
    const empty = '22222222-2222-4222-8222-222222222222';
    insert.run(empty, 'u', 'DELETE', 204, '');

    // One row per key across the whole table, whoever owns it: a second
    // account cannot claim a key that is already answering for the first.
    expect(() => insert.run(key, 'u2', 'POST', 201, '{}')).toThrow(/UNIQUE constraint failed/u);

    // The shape is enforced: the key is a UUID, the status is a status, the
    // method and path are bounded, and the reply cannot be a whole export.
    for (const [badKey, user, method, status, response] of [
      ['short', 'u', 'POST', 201, '{}'],
      [`${key}-x`, 'u', 'POST', 201, '{}'],
      ['33333333-3333-4333-8333-333333333333', 'u', '', 201, '{}'],
      ['33333333-3333-4333-8333-333333333333', 'u', 'POST', 99, '{}'],
      ['33333333-3333-4333-8333-333333333333', 'u', 'POST', 600, '{}'],
      [
        '33333333-3333-4333-8333-333333333333',
        'u',
        'POST',
        201,
        `"${'r'.repeat(IDEMPOTENCY_RESPONSE_MAX_BYTES)}"`,
      ],
    ] as const) {
      expect(() => insert.run(badKey, user, method, status, response)).toThrow(
        /CHECK constraint failed/u,
      );
    }
    // A reply exactly at the ceiling is kept; the refusal above is the size, not the shape.
    insert.run(
      '44444444-4444-4444-8444-444444444444',
      'u',
      'POST',
      201,
      'r'.repeat(IDEMPOTENCY_RESPONSE_MAX_BYTES),
    );

    // A key must belong to an account that exists, and goes when it goes.
    expect(() =>
      insert.run('55555555-5555-4555-8555-555555555555', 'nobody', 'POST', 201, '{}'),
    ).toThrow(/FOREIGN KEY constraint failed/u);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.exec("DELETE FROM users WHERE id = 'u'");
    expect(count(db, 'SELECT count(*) AS n FROM idempotency_keys')).toBe(0);

    for (const index of ['idx_idempotency_keys_user', 'idx_idempotency_keys_expiry']) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
    // Nothing else was touched: the map is where it was.
    expect(count(db, 'SELECT count(*) AS n FROM rooms')).toBe(1);
  });
});

describe('migration 0043 (client vault, per-user client scope)', () => {
  it('binds vault entries by their checks, cascades them with the client, and unscopes an account when its client goes', () => {
    const db = migratedBefore('0043_client_vault_and_scope.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO clients (id, name, created_at, updated_at) VALUES ('c2', 'Other', '${NOW}', '${NOW}');
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
    `);
    apply(db, '0043_client_vault_and_scope.sql');
    // Existing accounts are unscoped by default.
    expect(db.prepare("SELECT client_scope FROM users WHERE id = 'u'").get()).toEqual({
      client_scope: null,
    });
    const insert = db.prepare(
      `INSERT INTO client_credentials (id, client_id, label, category, username, sealed, updated_at)
       VALUES (?, ?, ?, ?, '', 'v1.a.b', '${NOW}')`,
    );
    insert.run('v1', 'c', 'ISP portal', 'isp');
    // The vocabulary is enforced: a blank label, an unknown category, a blank sealed value.
    expect(() => insert.run('x', 'c', '', 'isp')).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('x', 'c', 'Bank', 'bank')).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec(
        `INSERT INTO client_credentials (id, client_id, label, category, sealed, updated_at) VALUES ('x', 'c', 'Blank', 'other', '', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    // A row must name a client that exists.
    expect(() => insert.run('x', 'nowhere', 'Ghost', 'other')).toThrow(
      /FOREIGN KEY constraint failed/u,
    );
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_client_credentials_client'",
      ),
    ).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // A scope points at a client; when that client goes the entries go with it
    // and the account is simply unscoped again.
    db.exec("UPDATE users SET client_scope = 'c' WHERE id = 'u'");
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM client_credentials')).toBe(0);
    expect(db.prepare("SELECT client_scope FROM users WHERE id = 'u'").get()).toEqual({
      client_scope: null,
    });
  });
});

describe('migration 0041 (templates and faces)', () => {
  it('adds a nullable preset layout and a front-face, shallow default to items, with the checks', () => {
    const db = migratedBefore('0041_templates_and_faces.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO item_presets (id, name, type, created_by, username, created_at, updated_at)
        VALUES ('pr', 'UniFi USW-24', 'switch', 'u', 'randy', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
    `);
    apply(db, '0041_templates_and_faces.sql');
    // Existing rows take the new columns at their defaults: no layout, front, shallow.
    expect(db.prepare("SELECT layout FROM item_presets WHERE id = 'pr'").get()).toEqual({
      layout: null,
    });
    expect(db.prepare("SELECT face, full_depth FROM items WHERE id = 'sw'").get()).toEqual({
      face: 'front',
      full_depth: 0,
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // A layout is JSON or nothing; a face is front or back; depth is a flag.
    db.exec(`UPDATE item_presets SET layout = '{"heightU":1}' WHERE id = 'pr'`);
    expect(() => {
      db.exec("UPDATE item_presets SET layout = 'not json' WHERE id = 'pr'");
    }).toThrow(/CHECK constraint failed/u);
    db.exec("UPDATE items SET face = 'back', full_depth = 1 WHERE id = 'sw'");
    expect(() => {
      db.exec("UPDATE items SET face = 'side' WHERE id = 'sw'");
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE items SET full_depth = 2 WHERE id = 'sw'");
    }).toThrow(/CHECK constraint failed/u);
  });
});

describe('migration 0042 (articles and records)', () => {
  it('files articles by client or property, records by client, enforces the vocabularies, and cascades', () => {
    const db = migratedBefore('0042_articles_and_records.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
    `);
    apply(db, '0042_articles_and_records.sql');

    const insertArticle = db.prepare(
      `INSERT INTO articles (id, client_id, property_id, title, user_id, username, created_at, updated_at)
       VALUES (?, 'c', ?, ?, 'u', 'randy', '${NOW}', '${NOW}')`,
    );
    insertArticle.run('a1', null, 'Client note');
    insertArticle.run('a2', 'p', 'Property note');
    // Defaults: an empty body, no template, no display name.
    expect(
      db.prepare("SELECT body, template, display_name FROM articles WHERE id = 'a1'").get(),
    ).toEqual({ body: '', template: '', display_name: '' });
    // A blank or over-long title is refused.
    expect(() => insertArticle.run('bad', null, '')).toThrow(/CHECK constraint failed/u);
    expect(() => insertArticle.run('bad', null, 'x'.repeat(201))).toThrow(
      /CHECK constraint failed/u,
    );
    // An article must name a client that exists.
    expect(() => {
      db.exec(
        `INSERT INTO articles (id, client_id, title, created_at, updated_at) VALUES ('x', 'nope', 'T', '${NOW}', '${NOW}')`,
      );
    }).toThrow(/FOREIGN KEY constraint failed/u);

    const insertRecord = db.prepare(
      `INSERT INTO records (id, client_id, kind, name, expires_on, created_at, updated_at)
       VALUES (?, 'c', ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insertRecord.run('r1', 'domain', 'acme.example', '2027-01-01');
    expect(
      db.prepare("SELECT identifier, renewal_notes FROM records WHERE id = 'r1'").get(),
    ).toEqual({
      identifier: '',
      renewal_notes: '',
    });
    // The kind vocabulary, a non-empty name, and a ten-character date are enforced.
    expect(() => insertRecord.run('rbad', 'castle', 'x', '2027-01-01')).toThrow(
      /CHECK constraint failed/u,
    );
    expect(() => insertRecord.run('rbad', 'domain', '', '2027-01-01')).toThrow(
      /CHECK constraint failed/u,
    );
    expect(() => insertRecord.run('rbad', 'domain', 'x', '2027')).toThrow(
      /CHECK constraint failed/u,
    );

    // A removed author leaves the article, unattributed but still readable.
    db.exec("DELETE FROM users WHERE id = 'u'");
    expect(db.prepare("SELECT user_id, username FROM articles WHERE id = 'a1'").get()).toEqual({
      user_id: null,
      username: 'randy',
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // Deleting the property takes its article; deleting the client takes the rest and the records.
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, "SELECT count(*) AS n FROM articles WHERE id = 'a2'")).toBe(0);
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM articles')).toBe(0);
    expect(count(db, 'SELECT count(*) AS n FROM records')).toBe(0);
    for (const index of ['idx_articles_client', 'idx_records_client', 'idx_records_expiry']) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
  });
});

describe('migration 0044 (floors and plan shapes)', () => {
  it('adds floors under a property and shapes on a floor, enforces the checks, and cascades', () => {
    const db = migratedBefore('0044_floors_and_plan_shapes.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO attachments (id, node_type, node_id, kind, filename, r2_key, content_type, size_bytes, created_at)
        VALUES ('plan', 'property', 'p', 'plan', 'ground.png', 'k1', 'image/png', 10, '${NOW}');
    `);
    apply(db, '0044_floors_and_plan_shapes.sql');

    const insertFloor = db.prepare(
      `INSERT INTO floors (id, property_id, name, width, height, created_at, updated_at)
       VALUES (?, 'p', ?, 1600, 1200, '${NOW}', '${NOW}')`,
    );
    insertFloor.run('f1', 'Ground');
    // Defaults: level and order zero, no underlay, and an unset scale as '' and NULL together.
    expect(
      db
        .prepare(
          'SELECT level, sort_order, underlay_attachment_id, scale_unit, scale_factor FROM floors WHERE id = ?',
        )
        .get('f1'),
    ).toEqual({
      level: 0,
      sort_order: 0,
      underlay_attachment_id: null,
      scale_unit: '',
      scale_factor: null,
    });
    // A scale is a unit and a factor together, never one without the other.
    db.exec("UPDATE floors SET scale_unit = 'ft', scale_factor = 0.025 WHERE id = 'f1'");
    expect(() => {
      db.exec("UPDATE floors SET scale_unit = 'ft', scale_factor = NULL WHERE id = 'f1'");
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE floors SET scale_unit = '', scale_factor = 0.5 WHERE id = 'f1'");
    }).toThrow(/CHECK constraint failed/u);
    // A blank or over-long name, a bad unit, and a zero dimension are refused.
    expect(() => insertFloor.run('bad', '')).toThrow(/CHECK constraint failed/u);
    expect(() => insertFloor.run('bad', 'x'.repeat(61))).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec(
        `INSERT INTO floors (id, property_id, name, width, height, scale_unit, created_at, updated_at) VALUES ('bad', 'p', 'Bad', 1600, 1200, 'km', '${NOW}', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec(
        `INSERT INTO floors (id, property_id, name, width, height, created_at, updated_at) VALUES ('bad', 'p', 'Zero', 0, 1200, '${NOW}', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    // A floor must name a property that exists.
    expect(() => {
      db.exec(
        `INSERT INTO floors (id, property_id, name, width, height, created_at, updated_at) VALUES ('bad', 'nope', 'Ghost', 1600, 1200, '${NOW}', '${NOW}')`,
      );
    }).toThrow(/FOREIGN KEY constraint failed/u);

    const insertShape = db.prepare(
      `INSERT INTO plan_shapes (id, floor_id, kind, geometry, node_type, node_id, marker_kind, created_at, updated_at)
       VALUES (?, 'f1', ?, ?, ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insertShape.run(
      's-room',
      'room',
      '[{"x":0,"y":0},{"x":100,"y":0},{"x":100,"y":80}]',
      'room',
      'r',
      null,
    );
    insertShape.run('s-mark', 'marker', '[{"x":40,"y":40}]', 'item', 'sw', 'outlet');
    insertShape.run('s-wall', 'wall', '[{"x":0,"y":0},{"x":200,"y":0}]', null, null, null);
    // Defaults: an empty label and zero draw order.
    expect(db.prepare("SELECT label, z FROM plan_shapes WHERE id = 's-wall'").get()).toEqual({
      label: '',
      z: 0,
    });
    // The vocabularies, valid JSON geometry, whole links, and a marker kind's list are enforced.
    expect(() => insertShape.run('bad', 'blob', '[{"x":0,"y":0}]', null, null, null)).toThrow(
      /CHECK constraint failed/u,
    );
    expect(() => insertShape.run('bad', 'wall', 'not json', null, null, null)).toThrow(
      /CHECK constraint failed/u,
    );
    expect(() =>
      insertShape.run('bad', 'marker', '[{"x":0,"y":0}]', 'item', null, 'outlet'),
    ).toThrow(/CHECK constraint failed/u);
    expect(() => insertShape.run('bad', 'marker', '[{"x":0,"y":0}]', null, 'sw', 'outlet')).toThrow(
      /CHECK constraint failed/u,
    );
    expect(() =>
      insertShape.run('bad', 'marker', '[{"x":0,"y":0}]', 'item', 'sw', 'antenna'),
    ).toThrow(/CHECK constraint failed/u);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // Deleting the underlay image clears the reference but keeps the floor.
    db.exec("UPDATE floors SET underlay_attachment_id = 'plan' WHERE id = 'f1'");
    db.exec("DELETE FROM attachments WHERE id = 'plan'");
    expect(db.prepare("SELECT underlay_attachment_id FROM floors WHERE id = 'f1'").get()).toEqual({
      underlay_attachment_id: null,
    });
    expect(count(db, "SELECT count(*) AS n FROM floors WHERE id = 'f1'")).toBe(1);

    // Deleting the property takes its floors, and the shapes go with the floors.
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, 'SELECT count(*) AS n FROM floors')).toBe(0);
    expect(count(db, 'SELECT count(*) AS n FROM plan_shapes')).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    for (const index of ['idx_floors_property', 'idx_plan_shapes_floor', 'idx_plan_shapes_node']) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
  });
});

describe('migration 0045 (link details)', () => {
  it('gives every existing link the new columns at their blanks and enforces the vocabularies', () => {
    const db = migratedBefore('0045_link_details.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
        VALUES ('ap', 'p', 'r', 'access_point', 'AP', '${NOW}', '${NOW}');
      INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium, termination, created_at, updated_at)
        VALUES ('l', 'c', 'sw', 1, 'ap', NULL, 'cable', 'rj45', '${NOW}', '${NOW}');
    `);
    apply(db, '0045_link_details.sql');
    // The link kept its row and took the deepening columns at their blanks:
    // no label, no cable of its own, connected, and untested.
    expect(
      db
        .prepare(
          'SELECT label, cable_type, color, length_value, length_unit, link_status, tested_on, test_result FROM connections WHERE id = ?',
        )
        .get('l'),
    ).toEqual({
      label: '',
      cable_type: null,
      color: null,
      length_value: null,
      length_unit: 'ft',
      link_status: 'connected',
      tested_on: null,
      test_result: '',
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // A direct link records its own cable, color, length, status, and verdict.
    db.exec(
      "UPDATE connections SET label = 'PP1-1', cable_type = 'cat6', color = 'blue', length_value = 25, length_unit = 'm', link_status = 'planned', tested_on = '2026-09-01', test_result = 'pass' WHERE id = 'l'",
    );
    // Each finite vocabulary is enforced, and a length cannot be negative.
    for (const sql of [
      "UPDATE connections SET cable_type = 'cat9' WHERE id = 'l'",
      "UPDATE connections SET color = 'teal' WHERE id = 'l'",
      "UPDATE connections SET length_unit = 'yd' WHERE id = 'l'",
      "UPDATE connections SET link_status = 'dead' WHERE id = 'l'",
      "UPDATE connections SET test_result = 'ok' WHERE id = 'l'",
      "UPDATE connections SET length_value = -1 WHERE id = 'l'",
    ]) {
      expect(() => {
        db.exec(sql);
      }).toThrow(/CHECK constraint failed/u);
    }
    // The client still owns the link, and its removal still cascades.
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM connections')).toBe(0);
  });
});

describe('migration 0046 (rack reservations, rack type and role)', () => {
  it('gives every rack a blank type and role, reserves a range on it, enforces the checks, and cascades', () => {
    const db = migratedBefore('0046_rack_reservations_and_type.sql');
    seedSite(db);
    db.exec(
      `INSERT INTO racks (id, room_id, name, units, created_at, updated_at) VALUES ('k2', 'r', 'Rack 2', 24, '${NOW}', '${NOW}')`,
    );
    apply(db, '0046_rack_reservations_and_type.sql');
    // Existing racks take the new columns at their blanks: no type, no role.
    expect(db.prepare("SELECT kind, role FROM racks WHERE id = 'k'").get()).toEqual({
      kind: '',
      role: '',
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // The type vocabulary is enforced; role is free text.
    db.exec("UPDATE racks SET kind = 'cabinet', role = 'MDF' WHERE id = 'k'");
    expect(() => {
      db.exec("UPDATE racks SET kind = 'server' WHERE id = 'k'");
    }).toThrow(/CHECK constraint failed/u);

    const insert = db.prepare(
      `INSERT INTO rack_reservations (id, rack_id, start_unit, end_unit, label, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insert.run('rv1', 'k2', 5, 7, 'Future switch');
    // Defaults: no owner, order zero.
    expect(
      db.prepare("SELECT owner, sort_order FROM rack_reservations WHERE id = 'rv1'").get(),
    ).toEqual({ owner: '', sort_order: 0 });
    // The range is ordered and within real units; the label is present and bounded.
    expect(() => insert.run('bad', 'k2', 7, 5, 'Backwards')).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('bad', 'k2', 0, 3, 'Zero')).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('bad', 'k2', 1, 101, 'Too tall')).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('bad', 'k2', 1, 2, '')).toThrow(/CHECK constraint failed/u);
    expect(() => insert.run('bad', 'k2', 1, 2, 'x'.repeat(81))).toThrow(/CHECK constraint failed/u);
    // A reservation must name a rack that exists.
    expect(() => insert.run('bad', 'nowhere', 1, 2, 'Ghost')).toThrow(
      /FOREIGN KEY constraint failed/u,
    );
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // Deleting the rack takes its reservations; deleting the client takes the rest.
    db.exec("DELETE FROM racks WHERE id = 'k2'");
    expect(count(db, 'SELECT count(*) AS n FROM rack_reservations')).toBe(0);
    insert.run('rv2', 'k', 1, 1, 'AV gear');
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM rack_reservations')).toBe(0);
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_rack_reservations_rack'",
      ),
    ).toBe(1);
  });
});

describe('migration 0047 (half-unit rack heights)', () => {
  it('keeps every device, its links, and its presets, then accepts half-U heights', () => {
    const db = migratedBefore('0047_half_unit_heights.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, rack_id, type, name, units, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', 2, '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, room_id, type, name, units, created_at, updated_at)
        VALUES ('ap', 'p', 'r', 'access_point', 'AP', NULL, '${NOW}', '${NOW}');
      INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium, termination, created_at, updated_at)
        VALUES ('l', 'c', 'sw', 1, 'ap', NULL, 'cable', 'rj45', '${NOW}', '${NOW}');
      INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by)
        VALUES ('sw', 'v1.a.b', '${NOW}', 'u');
      INSERT INTO item_presets (id, name, type, units, created_by, username, created_at, updated_at)
        VALUES ('pr', 'UniFi USW-24', 'switch', 1, 'u', 'randy', '${NOW}', '${NOW}');
    `);
    apply(db, '0047_half_unit_heights.sql');

    // Nothing the migration touched is dropped: the devices, the link that
    // references one, its sealed credentials, and the preset all survive, with
    // their whole-U heights intact and foreign keys still whole.
    expect(count(db, 'SELECT count(*) AS n FROM items')).toBe(2);
    expect(count(db, 'SELECT count(*) AS n FROM connections')).toBe(1);
    expect(count(db, 'SELECT count(*) AS n FROM item_credentials')).toBe(1);
    expect(db.prepare("SELECT units FROM items WHERE id = 'sw'").get()).toEqual({ units: 2 });
    expect(db.prepare("SELECT units FROM items WHERE id = 'ap'").get()).toEqual({ units: null });
    expect(db.prepare("SELECT units FROM item_presets WHERE id = 'pr'").get()).toEqual({
      units: 1,
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // A half-U height is now accepted, on a device and on a preset.
    db.exec(
      `INSERT INTO items (id, property_id, rack_id, type, name, units, created_at, updated_at)
         VALUES ('half', 'p', 'k', 'patch_panel', 'Half panel', 0.5, '${NOW}', '${NOW}')`,
    );
    db.exec("UPDATE items SET units = 1.5 WHERE id = 'sw'");
    db.exec("UPDATE item_presets SET units = 2.5 WHERE id = 'pr'");
    expect(
      db.prepare("SELECT units FROM items WHERE id IN ('half', 'sw') ORDER BY id").all(),
    ).toEqual([{ units: 0.5 }, { units: 1.5 }]);

    // A quarter unit, nothing at all, and a height past the ceiling are refused,
    // on both tables.
    for (const sql of [
      `INSERT INTO items (id, property_id, rack_id, type, name, units, created_at, updated_at) VALUES ('q', 'p', 'k', 'switch', 'Quarter', 0.25, '${NOW}', '${NOW}')`,
      `UPDATE items SET units = 0 WHERE id = 'sw'`,
      `UPDATE items SET units = 50.5 WHERE id = 'sw'`,
      `UPDATE item_presets SET units = 0.25 WHERE id = 'pr'`,
    ]) {
      expect(() => {
        db.exec(sql);
      }).toThrow(/CHECK constraint failed/u);
    }

    // The link still cascades with its device, and the preset outlives its author.
    db.exec("DELETE FROM users WHERE id = 'u'");
    expect(
      db.prepare("SELECT created_by, username FROM item_presets WHERE id = 'pr'").get(),
    ).toEqual({ created_by: null, username: 'randy' });
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM items')).toBe(0);
    expect(count(db, 'SELECT count(*) AS n FROM connections')).toBe(0);
    expect(count(db, 'SELECT count(*) AS n FROM item_credentials')).toBe(0);
    for (const index of ['idx_items_rack', 'idx_items_parent', 'idx_item_presets_name']) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
  });
});

describe('migration 0048 (link groups and a child off a port)', () => {
  it('adds the port-parent columns and the port_groups table, enforces the checks, and cascades', () => {
    const db = migratedBefore('0048_link_groups_and_port_parent.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
        VALUES ('ph', 'p', 'r', 'phone', 'Reception phone', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
        VALUES ('pc', 'p', 'r', 'computer', 'Reception PC', '${NOW}', '${NOW}');
    `);
    apply(db, '0048_link_groups_and_port_parent.sql');

    // Existing items take the new columns null: they hang off nothing.
    expect(
      db.prepare("SELECT port_parent_item_id, port_parent_port FROM items WHERE id = 'sw'").get(),
    ).toEqual({ port_parent_item_id: null, port_parent_port: null });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // A child hangs off a device's port; a PC hangs off the phone behind it.
    db.exec("UPDATE items SET port_parent_item_id = 'sw', port_parent_port = 5 WHERE id = 'ph'");
    db.exec("UPDATE items SET port_parent_item_id = 'ph', port_parent_port = 2 WHERE id = 'pc'");
    // A zero or negative port is refused.
    expect(() => {
      db.exec("UPDATE items SET port_parent_port = 0 WHERE id = 'ph'");
    }).toThrow(/CHECK constraint failed/u);
    // Removing the parent detaches the child (SET NULL) rather than deleting it.
    db.exec("DELETE FROM items WHERE id = 'sw'");
    expect(
      db.prepare("SELECT port_parent_item_id, port_parent_port FROM items WHERE id = 'ph'").get(),
    ).toEqual({ port_parent_item_id: null, port_parent_port: 5 });
    expect(count(db, "SELECT count(*) AS n FROM items WHERE id = 'ph'")).toBe(1);

    // A LAG and a mirror on a device.
    const insertGroup = db.prepare(
      `INSERT INTO port_groups (id, client_id, item_id, kind, label, member_ports, monitor_port, created_at, updated_at)
       VALUES (?, 'c', ?, ?, ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insertGroup.run('g-lag', 'ph', 'lag', 'ag0', '[1,2]', null);
    insertGroup.run('g-mir', 'ph', 'mirror', 'Span', '[1]', 3);
    // A group with only its required columns takes the blanks.
    db.exec(
      `INSERT INTO port_groups (id, client_id, item_id, kind, created_at, updated_at) VALUES ('g-bare', 'c', 'pc', 'lag', '${NOW}', '${NOW}')`,
    );
    expect(
      db
        .prepare(
          "SELECT label, member_ports, monitor_port, notes, sort_order FROM port_groups WHERE id = 'g-bare'",
        )
        .get(),
    ).toEqual({ label: '', member_ports: '[]', monitor_port: null, notes: '', sort_order: 0 });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // The kind vocabulary, the monitor-port rule, and valid JSON members are enforced.
    expect(() => insertGroup.run('bad', 'ph', 'trunk', '', '[1]', null)).toThrow(
      /CHECK constraint failed/u,
    );
    // A LAG cannot carry a monitor port; a mirror must.
    expect(() => insertGroup.run('bad', 'ph', 'lag', '', '[1]', 3)).toThrow(
      /CHECK constraint failed/u,
    );
    expect(() => insertGroup.run('bad', 'ph', 'mirror', '', '[1]', null)).toThrow(
      /CHECK constraint failed/u,
    );
    expect(() => {
      db.exec(
        `INSERT INTO port_groups (id, client_id, item_id, kind, member_ports, created_at, updated_at) VALUES ('bad', 'c', 'ph', 'lag', 'not json', '${NOW}', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    // A group must name a device that exists.
    expect(() => insertGroup.run('bad', 'nowhere', 'lag', '', '[1,2]', null)).toThrow(
      /FOREIGN KEY constraint failed/u,
    );

    // Deleting the device takes its groups and detaches what hung off it; the
    // client takes the rest.
    db.exec("DELETE FROM items WHERE id = 'ph'");
    expect(count(db, "SELECT count(*) AS n FROM port_groups WHERE item_id = 'ph'")).toBe(0);
    expect(db.prepare("SELECT port_parent_item_id FROM items WHERE id = 'pc'").get()).toEqual({
      port_parent_item_id: null,
    });
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM port_groups')).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    for (const index of [
      'idx_items_port_parent',
      'idx_port_groups_item',
      'idx_port_groups_client',
    ]) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
  });
});

describe('migration 0049 (breakout positions)', () => {
  it('takes the new columns null, keeps the plain per-port rule, and slots one link per position', () => {
    const db = migratedBefore('0049_breakout_positions.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('pp', 'p', 'k', 'patch_panel', 'Panel', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium, termination, created_at, updated_at)
        VALUES ('l', 'c', 'pp', 1, 'sw', 1, 'cable', 'rj45', '${NOW}', '${NOW}');
    `);
    apply(db, '0049_breakout_positions.sql');
    // The existing link survives with no position: it lands on the whole port.
    expect(
      db.prepare("SELECT a_position, b_position FROM connections WHERE id = 'l'").get(),
    ).toEqual({ a_position: null, b_position: null });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // A negative position is refused by the CHECK.
    expect(() => {
      db.exec("UPDATE connections SET a_position = 0 WHERE id = 'l'");
    }).toThrow(/CHECK constraint failed/u);
    // The plain per-port rule still holds: a second null-position link on the
    // same port of the same side is refused (COALESCE folds null to 0).
    const insert = db.prepare(
      `INSERT INTO connections (id, client_id, a_item_id, a_port, a_position, b_item_id, b_port, medium, termination, created_at, updated_at)
       VALUES (?, 'c', 'pp', ?, ?, 'sw', ?, 'cable', 'rj45', '${NOW}', '${NOW}')`,
    );
    expect(() => insert.run('dup', 1, null, 2)).toThrow(/UNIQUE constraint failed/u);
    // But each numbered position of one port is its own slot: two legs of the
    // rear MPO port 3 coexist, and a third link on the same leg is refused.
    insert.run('leg1', 3, 1, 3);
    insert.run('leg2', 3, 2, 4);
    expect(() => insert.run('leg-again', 3, 1, 5)).toThrow(/UNIQUE constraint failed/u);
    expect(
      count(db, "SELECT count(*) AS n FROM connections WHERE a_item_id = 'pp' AND a_port = 3"),
    ).toBe(2);
    for (const index of ['idx_connections_a_port', 'idx_connections_b_port']) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
  });
});

describe('migration 0050 (cable IDs, tester readings, pathways)', () => {
  it('numbers existing runs per property, and enforces the new tables and their checks', () => {
    const db = migratedBefore('0050_cable_ids_readings_pathways.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p2', 'c', 'Second', '${NOW}', '${NOW}');
      INSERT INTO rooms (id, property_id, name, created_at, updated_at) VALUES ('r2', 'p2', 'Room 2', '${NOW}', '${NOW}');
      INSERT INTO cable_drops (id, room_id, label, created_at, updated_at) VALUES ('d1', 'r', 'D-01', '2026-09-01T00:00:00.000Z', '${NOW}');
      INSERT INTO cable_drops (id, room_id, label, created_at, updated_at) VALUES ('d2', 'r', 'D-02', '2026-09-02T00:00:00.000Z', '${NOW}');
      INSERT INTO cable_drops (id, room_id, label, created_at, updated_at) VALUES ('d3', 'r2', 'D-01', '2026-09-01T00:00:00.000Z', '${NOW}');
    `);
    apply(db, '0050_cable_ids_readings_pathways.sql');

    // Every run took its property and a generated ID, numbered per property in
    // creation order, so the two "D-01"s in different properties do not clash.
    const runs = db
      .prepare('SELECT id, property_id, cable_id FROM cable_drops ORDER BY id')
      .all() as { id: string; property_id: string; cable_id: string }[];
    expect(runs).toEqual([
      { id: 'd1', property_id: 'p', cable_id: 'CBL-0001' },
      { id: 'd2', property_id: 'p', cable_id: 'CBL-0002' },
      { id: 'd3', property_id: 'p2', cable_id: 'CBL-0001' },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // One cable ID per property: a second run cannot claim an ID already in use.
    expect(() => {
      db.exec("UPDATE cable_drops SET cable_id = 'CBL-0001' WHERE id = 'd2'");
    }).toThrow(/UNIQUE constraint failed/u);
    // The same ID in another property is fine (the index is per property).
    db.exec("UPDATE cable_drops SET cable_id = 'CBL-0002' WHERE id = 'd3'");

    // A reading records a verdict from the vocabulary, with the tester and day.
    const insertReading = db.prepare(
      `INSERT INTO cable_readings (id, drop_id, tested_on, result, wiremap, tester, created_at)
       VALUES (?, 'd1', '2026-09-03', ?, ?, 'Fluke DSX', '${NOW}')`,
    );
    insertReading.run('rd1', 'pass', 'pass');
    expect(() => insertReading.run('bad', 'ok', '')).toThrow(/CHECK constraint failed/u);
    expect(() => insertReading.run('bad', 'pass', 'maybe')).toThrow(/CHECK constraint failed/u);
    // A reading must name a run that exists, and goes when the run goes.
    expect(() => {
      db.exec(
        `INSERT INTO cable_readings (id, drop_id, result, created_at) VALUES ('x', 'nope', 'pass', '${NOW}')`,
      );
    }).toThrow(/FOREIGN KEY constraint failed/u);

    // A pathway belongs to a property; its kind and capacity are bounded.
    const insertPathway = db.prepare(
      `INSERT INTO pathways (id, property_id, name, kind, capacity, created_at, updated_at)
       VALUES (?, 'p', ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insertPathway.run('pw1', 'Main conduit', 'conduit', 2);
    expect(
      db.prepare("SELECT trade_size, notes, sort_order FROM pathways WHERE id = 'pw1'").get(),
    ).toEqual({ trade_size: '', notes: '', sort_order: 0 });
    expect(() => insertPathway.run('bad', '', 'conduit', 1)).toThrow(/CHECK constraint failed/u);
    expect(() => insertPathway.run('bad', 'Bad', 'ladder', 1)).toThrow(/CHECK constraint failed/u);
    expect(() => insertPathway.run('bad', 'Bad', 'conduit', -1)).toThrow(
      /CHECK constraint failed/u,
    );

    // A run threads a pathway once; the pair is the key, and each side cascades.
    const insertMember = db.prepare(
      `INSERT INTO pathway_runs (pathway_id, drop_id, created_at) VALUES ('pw1', ?, '${NOW}')`,
    );
    insertMember.run('d1');
    insertMember.run('d2');
    expect(() => insertMember.run('d1')).toThrow(/UNIQUE constraint failed/u);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // Removing a run takes its readings and its pathway memberships.
    db.exec("DELETE FROM cable_drops WHERE id = 'd1'");
    expect(count(db, 'SELECT count(*) AS n FROM cable_readings')).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM pathway_runs WHERE drop_id = 'd1'")).toBe(0);
    // Removing the property takes its runs and its pathways.
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, 'SELECT count(*) AS n FROM pathways')).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM cable_drops WHERE property_id = 'p'")).toBe(0);
    for (const index of [
      'idx_cable_drops_property_cable_id',
      'idx_cable_readings_drop',
      'idx_pathways_property',
      'idx_pathway_runs_drop',
    ]) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }
  });
});

describe('migration 0052 (property records and custom asset types)', () => {
  it('preserves old records exactly and permits non-expiring records with property cascades', () => {
    const file = '0052_custom_types_and_records.sql';
    const db = migratedBefore(file);
    seedSite(db);
    db.prepare(
      'INSERT INTO records (id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      'old-record',
      'c',
      'domain',
      'Old domain',
      'serial-1',
      '2028-09-08',
      'Renew this',
      NOW,
      NOW,
    );
    const before = db.prepare('SELECT * FROM records').get();
    apply(db, file);
    const after = db
      .prepare(
        'SELECT id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at FROM records',
      )
      .get();
    expect(after).toEqual(before);
    db.prepare(
      'INSERT INTO records (id, client_id, property_id, kind, name, expires_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('new-record', 'c', 'p', 'other', 'Site summary', '', NOW, NOW);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, "SELECT count(*) AS n FROM records WHERE id = 'new-record'")).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM records WHERE id = 'old-record'")).toBe(1);
    db.close();
  });
});

describe('migration 0053 (tags, relationships, a responsible person)', () => {
  it('keeps one tag per name per client and clears annotations with the node they hang off', () => {
    const file = '0053_tags_relationships_responsibility.sql';
    const db = migratedBefore(file);
    try {
      seedSite(db);
      db.prepare(
        'INSERT INTO contacts (id, node_type, node_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run('ct', 'property', 'p', 'Ana', NOW, NOW);
      apply(db, file);
      const tag = db.prepare(
        'INSERT INTO tags (id, client_id, name, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      );
      tag.run('t', 'c', 'Core gear', 'blue', NOW, NOW);
      // One tag under one name, whatever the case it is typed in.
      expect(() => {
        tag.run('t2', 'c', 'CORE GEAR', '', NOW, NOW);
      }).toThrow();
      db.prepare(
        'INSERT INTO node_tags (id, tag_id, node_type, node_id, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run('nt', 't', 'room', 'r', NOW);
      db.prepare(
        'INSERT INTO responsibilities (id, node_type, node_id, contact_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run('rp', 'room', 'r', 'ct', NOW, NOW);
      // Exactly one of the two references, never both and never neither.
      expect(() => {
        db.prepare(
          'INSERT INTO responsibilities (id, node_type, node_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        ).run('rp2', 'rack', 'k', NOW, NOW);
      }).toThrow();
      const link = db.prepare(
        'INSERT INTO relationships (id, kind, from_node_type, from_node_id, to_node_type, to_node_id, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      link.run('l', 'depends_on', 'rack', 'k', 'room', 'r', '', NOW, NOW);
      // A record never relates to itself, and a pair is linked once per kind.
      expect(() => {
        link.run('l2', 'depends_on', 'room', 'r', 'room', 'r', '', NOW, NOW);
      }).toThrow();
      expect(() => {
        link.run('l3', 'depends_on', 'rack', 'k', 'room', 'r', '', NOW, NOW);
      }).toThrow();
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      // The room takes its own annotations with it, both ends of the link included.
      db.exec("DELETE FROM rooms WHERE id = 'r'");
      expect(count(db, 'SELECT count(*) AS n FROM node_tags')).toBe(0);
      expect(count(db, 'SELECT count(*) AS n FROM responsibilities')).toBe(0);
      expect(count(db, 'SELECT count(*) AS n FROM relationships')).toBe(0);
      // The tag vocabulary itself belongs to the client.
      expect(count(db, 'SELECT count(*) AS n FROM tags')).toBe(1);
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, 'SELECT count(*) AS n FROM tags')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0058 (WLANs, broadcast by reference)', () => {
  const FILE = '0058_wlans.sql';

  it('turns every SSID typed on a device into a row of its client’s table', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO clients (id, name, created_at, updated_at) VALUES ('c2', 'Other', '${NOW}', '${NOW}');
        INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p2', 'c2', 'Elsewhere', '${NOW}', '${NOW}');
      `);
      const insert = db.prepare(
        `INSERT INTO items (id, property_id, room_id, type, name, details, created_at, updated_at)
         VALUES (?, ?, 'r', 'access_point', ?, ?, '${NOW}', '${NOW}')`,
      );
      insert.run('ap1', 'p', 'Lobby AP', JSON.stringify({ ssids: 'Acme, Acme-Guest', poe: true }));
      insert.run('ap2', 'p', 'Back AP', JSON.stringify({ ssids: ' ACME ' }));
      insert.run('ap3', 'p', 'Bare AP', JSON.stringify({ ssids: '', mountLocation: 'Ceiling' }));
      insert.run('ap4', 'p', 'Wired AP', JSON.stringify({ mountLocation: 'Wall' }));
      // A device of another client: the same name is another client's WLAN.
      db.exec(
        `INSERT INTO items (id, property_id, type, name, details, created_at, updated_at)
         VALUES ('ap5', 'p2', 'access_point', 'Other AP', '${JSON.stringify({ ssids: 'Acme' })}', '${NOW}', '${NOW}')`,
      );
      apply(db, FILE);

      const wlans = db
        .prepare('SELECT id, client_id, ssid FROM wlans ORDER BY client_id, ssid')
        .all() as {
        id: string;
        client_id: string;
        ssid: string;
      }[];
      // "Acme" and "ACME" are one WLAN of one client; the other client has its own.
      expect(wlans.map((wlan) => [wlan.client_id, wlan.ssid])).toEqual([
        ['c', 'Acme'],
        ['c', 'Acme-Guest'],
        ['c2', 'Acme'],
      ]);
      expect(wlans.filter((wlan) => !z.safeParse(idSchema, wlan.id).success)).toEqual([]);

      const details = (id: string): Record<string, unknown> => {
        const row = db.prepare('SELECT details FROM items WHERE id = ?').get(id) as {
          details: string;
        };
        return JSON.parse(row.details) as Record<string, unknown>;
      };
      const byName = new Map(wlans.map((wlan) => [`${wlan.client_id}:${wlan.ssid}`, wlan.id]));
      expect(details('ap1')).toEqual({
        poe: true,
        ssids: [byName.get('c:Acme'), byName.get('c:Acme-Guest')],
      });
      // The case a second device typed still points at the one row.
      expect(details('ap2')).toEqual({ ssids: [byName.get('c:Acme')] });
      // A blank cell loses the key outright; a device that never had one is untouched.
      expect(details('ap3')).toEqual({ mountLocation: 'Ceiling' });
      expect(details('ap4')).toEqual({ mountLocation: 'Wall' });
      expect(details('ap5')).toEqual({ ssids: [byName.get('c2:Acme')] });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      // The scratch table the split used is gone.
      expect(count(db, "SELECT count(*) AS n FROM sqlite_master WHERE name = 'ssid_names'")).toBe(
        0,
      );
    } finally {
      db.close();
    }
  });

  it('keeps one SSID per client, maps a VLAN loosely, and goes with its client', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      apply(db, FILE);
      db.exec(
        `INSERT INTO vlans (id, client_id, property_id, tag, name, created_at, updated_at)
         VALUES ('v', 'c', NULL, 40, 'Voice', '${NOW}', '${NOW}')`,
      );
      const insert = db.prepare(
        `INSERT INTO wlans (id, client_id, ssid, vlan_id, created_at, updated_at)
         VALUES (?, 'c', ?, ?, '${NOW}', '${NOW}')`,
      );
      insert.run('w1', 'Acme', 'v');
      // One SSID per client, whatever case it is typed in.
      expect(() => insert.run('w2', 'ACME', null)).toThrow(/UNIQUE constraint failed/u);
      // The name is present and bounded; the flag is a flag.
      expect(() => insert.run('w3', '', null)).toThrow(/CHECK constraint failed/u);
      expect(() => insert.run('w4', 'x'.repeat(33), null)).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec("UPDATE wlans SET hidden = 2 WHERE id = 'w1'");
      }).toThrow(/CHECK constraint failed/u);
      // The VLAN going leaves the WLAN without one rather than taking it.
      db.exec("DELETE FROM vlans WHERE id = 'v'");
      expect(db.prepare("SELECT vlan_id FROM wlans WHERE id = 'w1'").get()).toEqual({
        vlan_id: null,
      });
      expect(count(db, 'SELECT count(*) AS n FROM wlans')).toBe(1);
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, 'SELECT count(*) AS n FROM wlans')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0059 (reservations, circuits, the DHCP range off the router)', () => {
  const FILE = '0059_ip_space_and_circuits.sql';

  it('moves a gateway’s DHCP range onto the one subnet it can mean, keeping the words', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO vlans (id, client_id, property_id, tag, name, subnet, created_at, updated_at)
          VALUES ('v', 'c', 'p', 10, 'Staff', '10.0.10.0/24', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, room_id, type, name, details, created_at, updated_at)
          VALUES ('gw', 'p', 'r', 'router', 'Edge', '${JSON.stringify({ dhcpRange: '10.0.10.100 - 10.0.10.200', lanSubnets: '10.0.10.0/24' })}', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      expect(db.prepare("SELECT dhcp_start, dhcp_end FROM vlans WHERE id = 'v'").get()).toEqual({
        dhcp_start: '10.0.10.100',
        dhcp_end: '10.0.10.200',
      });
      // The field is gone from the device, and the words survive as a note.
      expect(db.prepare("SELECT details FROM items WHERE id = 'gw'").get()).toEqual({
        details: JSON.stringify({ lanSubnets: '10.0.10.0/24' }),
      });
      const note = db.prepare("SELECT body FROM notes WHERE node_id = 'gw'").get() as {
        body: string;
      };
      expect(note.body).toContain('10.0.10.100 - 10.0.10.200');
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('leaves the range unplaced when the property has more than one subnet', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO vlans (id, client_id, property_id, tag, name, subnet, created_at, updated_at)
          VALUES ('v1', 'c', 'p', 10, 'Staff', '10.0.10.0/24', '${NOW}', '${NOW}');
        INSERT INTO vlans (id, client_id, property_id, tag, name, subnet, created_at, updated_at)
          VALUES ('v2', 'c', 'p', 20, 'Cameras', '10.0.20.0/24', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, room_id, type, name, details, created_at, updated_at)
          VALUES ('gw', 'p', 'r', 'router', 'Edge', '${JSON.stringify({ dhcpRange: '10.0.10.100 - 10.0.10.200' })}', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      // Guessing which subnet a range belongs to would be inventing a fact.
      expect(count(db, "SELECT count(*) AS n FROM vlans WHERE dhcp_start <> ''")).toBe(0);
      expect(count(db, 'SELECT count(*) AS n FROM notes')).toBe(1);
    } finally {
      db.close();
    }
  });

  it('keeps one reservation per address per subnet and takes them with the VLAN', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO vlans (id, client_id, property_id, tag, name, subnet, created_at, updated_at)
          VALUES ('v', 'c', 'p', 10, 'Staff', '10.0.10.0/24', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
          VALUES ('cam', 'p', 'r', 'camera', 'Door camera', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      const insert = db.prepare(
        `INSERT INTO ip_reservations (id, vlan_id, address, item_id, created_at, updated_at)
         VALUES (?, 'v', ?, ?, '${NOW}', '${NOW}')`,
      );
      insert.run('r1', '10.0.10.50', 'cam');
      expect(() => insert.run('r2', '10.0.10.50', null)).toThrow(/UNIQUE constraint failed/u);
      expect(() => insert.run('r3', '', null)).toThrow(/CHECK constraint failed/u);
      // The device going leaves the reservation, which is the point of one.
      db.exec("DELETE FROM items WHERE id = 'cam'");
      expect(db.prepare("SELECT item_id FROM ip_reservations WHERE id = 'r1'").get()).toEqual({
        item_id: null,
      });
      db.exec("DELETE FROM vlans WHERE id = 'v'");
      expect(count(db, 'SELECT count(*) AS n FROM ip_reservations')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('bounds a circuit’s cells and takes it with its client', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      apply(db, FILE);
      const insert = db.prepare(
        `INSERT INTO circuits (id, client_id, provider, contract_end, bandwidth_down_mbps, created_at, updated_at)
         VALUES (?, 'c', ?, ?, ?, '${NOW}', '${NOW}')`,
      );
      insert.run('ct', 'Spectrum', '2027-01-31', 1000);
      expect(() => insert.run('bad-name', '', '', null)).toThrow(/CHECK constraint failed/u);
      expect(() => insert.run('bad-date', 'Spectrum', '2027-1-31', null)).toThrow(
        /CHECK constraint failed/u,
      );
      expect(() => insert.run('bad-speed', 'Spectrum', '', -1)).toThrow(/CHECK constraint failed/u);
      // A contract with no end is allowed: not every service has one.
      insert.run('rolling', 'Comcast', '', null);
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, 'SELECT count(*) AS n FROM circuits')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0060 (where a photo was taken)', () => {
  it('keeps every photo, leaves the old ones unplaced, and bounds a coordinate', () => {
    const db = migratedBefore('0060_photo_gps.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO photos (id, node_type, node_id, client_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, created_at)
        VALUES ('ph1', 'room', 'r', 'c', 'k1', 't1', 'image/jpeg', 10, 4, 4, 'Before', '${NOW}');
      INSERT INTO photos (id, node_type, node_id, client_id, r2_key, thumb_key, content_type, size_bytes, width, height, caption, created_at)
        VALUES ('ph2', 'rack', 'k', 'c', 'k2', 't2', 'image/jpeg', 10, 4, 4, 'After', '${NOW}');
    `);
    apply(db, '0060_photo_gps.sql');

    // Nothing was rebuilt, so every photo taken before this survives with no
    // position rather than a made-up one.
    expect(count(db, 'SELECT count(*) AS n FROM photos')).toBe(2);
    expect(
      count(db, 'SELECT count(*) AS n FROM photos WHERE latitude IS NULL AND longitude IS NULL'),
    ).toBe(2);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // A reading inside the range coordinates have is stored as given.
    db.exec(
      "UPDATE photos SET latitude = 37.77493, longitude = -122.41942, accuracy_m = 12.5 WHERE id = 'ph1'",
    );
    expect(
      db.prepare("SELECT latitude, longitude, accuracy_m FROM photos WHERE id = 'ph1'").get(),
    ).toEqual({ latitude: 37.77493, longitude: -122.41942, accuracy_m: 12.5 });

    // Each column refuses what is not a coordinate at all.
    expect(() => {
      db.exec("UPDATE photos SET latitude = 90.1 WHERE id = 'ph2'");
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE photos SET latitude = -90.1 WHERE id = 'ph2'");
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE photos SET longitude = 180.1 WHERE id = 'ph2'");
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE photos SET longitude = -180.1 WHERE id = 'ph2'");
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE photos SET accuracy_m = -1 WHERE id = 'ph2'");
    }).toThrow(/CHECK constraint failed/u);
    // The poles and the antimeridian are real places, so the bounds include them.
    db.exec("UPDATE photos SET latitude = -90, longitude = 180 WHERE id = 'ph2'");

    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_photos_taken_at'",
      ),
    ).toBe(1);
  });
});

describe('migration 0061 (video and audio memos)', () => {
  it('keeps every file and its kind, admits the memo kinds, and bounds a run time', () => {
    const db = migratedBefore('0061_media_memos.sql');
    seedSite(db);
    const insert = `INSERT INTO attachments (id, node_type, node_id, kind, title, filename, r2_key, content_type, size_bytes, created_at)`;
    db.exec(`
      ${insert} VALUES ('a1', 'room', 'r', 'manual', 'Switch manual', 'usw.pdf', 'k1', 'application/pdf', 10, '${NOW}');
      ${insert} VALUES ('a2', 'rack', 'k', 'plan', '', 'ground.png', 'k2', 'image/png', 20, '${NOW}');
      INSERT INTO plan_pins (id, attachment_id, node_type, node_id, x, y, created_at, updated_at)
        VALUES ('pin', 'a2', 'rack', 'k', 0.5, 0.5, '${NOW}', '${NOW}');
    `);
    apply(db, '0061_media_memos.sql');

    // The table was never dropped, so the pin that references it survived —
    // which is the whole reason the CHECK is replaced column-wise.
    expect(count(db, 'SELECT count(*) AS n FROM attachments')).toBe(2);
    expect(count(db, 'SELECT count(*) AS n FROM plan_pins')).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(
      db.prepare('SELECT id, kind, duration_seconds FROM attachments ORDER BY id').all(),
    ).toEqual([
      { id: 'a1', kind: 'manual', duration_seconds: null },
      { id: 'a2', kind: 'plan', duration_seconds: null },
    ]);

    // The two memo kinds are now accepted, with a run time beside them.
    const memo = db.prepare(
      `${insert.replace(', created_at)', ', duration_seconds, created_at)')}
       VALUES (?, 'item', 'k', ?, '', ?, ?, ?, 100, ?, '${NOW}')`,
    );
    memo.run('m1', 'video', 'riser.mp4', 'k3', 'video/mp4', 42);
    memo.run('m2', 'audio', 'note.m4a', 'k4', 'audio/mp4', null);
    expect(
      count(db, "SELECT count(*) AS n FROM attachments WHERE kind IN ('video', 'audio')"),
    ).toBe(2);

    // A kind outside the vocabulary is still refused, as is a negative length.
    expect(() => {
      memo.run('bad', 'photo', 'x.mp4', 'k5', 'video/mp4', 1);
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      memo.run('bad', 'video', 'x.mp4', 'k6', 'video/mp4', -1);
    }).toThrow(/CHECK constraint failed/u);
    // And the column is still NOT NULL: a row without a kind is refused.
    expect(() => {
      db.exec("UPDATE attachments SET kind = NULL WHERE id = 'a1'");
    }).toThrow(/NOT NULL constraint failed/u);
  });
});

describe('migration 0065 (a room sits on a floor)', () => {
  it('raises a floor per free-text label, links the rooms, and leaves the rest alone', () => {
    const db = migratedBefore('0065_rooms_on_floors.sql');
    seedSite(db);
    const insertRoom = db.prepare(
      `INSERT INTO rooms (id, property_id, name, floor, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    // Two spellings of one story, a story that already has a drawn floor, a
    // blank label, a label too long to be a floor name, and a second property
    // that uses the same words for a floor of its own.
    db.exec(
      `INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p2', 'c', 'Second', '${NOW}', '${NOW}')`,
    );
    insertRoom.run('r-g1', 'p', 'Lobby', 'Ground', '2026-01-01T00:00:00.000Z', NOW);
    insertRoom.run('r-g2', 'p', 'Store', ' ground ', '2026-02-01T00:00:00.000Z', NOW);
    insertRoom.run('r-first', 'p', 'Office', 'First', NOW, NOW);
    insertRoom.run('r-blank', 'p', 'Yard', '', NOW, NOW);
    insertRoom.run('r-long', 'p', 'Attic', 'x'.repeat(61), NOW, NOW);
    insertRoom.run('r-other', 'p2', 'Reception', 'Ground', NOW, NOW);
    // The seeded room 'r' carries a blank label, and one floor is already drawn
    // for "first" under a different case, which must be reused rather than doubled.
    db.exec(
      `INSERT INTO floors (id, property_id, name, width, height, created_at, updated_at)
       VALUES ('f-first', 'p', 'first', 1600, 1200, '${NOW}', '${NOW}')`,
    );
    apply(db, '0065_rooms_on_floors.sql');

    // One new floor for "Ground" on each property; "first" was already there.
    const floors = db
      .prepare(
        'SELECT id, property_id, name, level, sort_order FROM floors ORDER BY property_id, sort_order',
      )
      .all() as {
      id: string;
      property_id: string;
      name: string;
      level: number;
      sort_order: number;
    }[];
    expect(
      floors.map((floor) => `${floor.property_id}/${floor.name}/${String(floor.sort_order)}`),
    ).toEqual(['p/first/0', 'p/Ground/1', 'p2/Ground/0']);
    // A raised floor takes the room stamps rather than claiming to be new, is
    // a real UUID, has the standard drawing space, and carries no scale.
    const ground = db
      .prepare(
        "SELECT id, width, height, scale_unit, scale_factor, underlay_attachment_id, created_at, updated_at FROM floors WHERE property_id = 'p' AND name = 'Ground'",
      )
      .get() as {
      id: string;
      width: number;
      height: number;
      scale_unit: string;
      scale_factor: number | null;
      underlay_attachment_id: string | null;
      created_at: string;
      updated_at: string;
    };
    expect(z.safeParse(idSchema, ground.id).success).toBe(true);
    expect(ground).toMatchObject({
      width: 1600,
      height: 1200,
      scale_unit: '',
      scale_factor: null,
      underlay_attachment_id: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: NOW,
    });

    // Both spellings of "Ground" land on the one floor; "First" reuses the
    // floor drawn as "first"; a blank and an over-long label stay unfiled, and
    // every room keeps the text it had.
    const rooms = db.prepare('SELECT id, floor, floor_id FROM rooms ORDER BY id').all() as {
      id: string;
      floor: string;
      floor_id: string | null;
    }[];
    const byId = new Map(rooms.map((room) => [room.id, room]));
    expect(byId.get('r-g1')?.floor_id).toBe(ground.id);
    expect(byId.get('r-g2')?.floor_id).toBe(ground.id);
    expect(byId.get('r-first')?.floor_id).toBe('f-first');
    expect(byId.get('r-blank')?.floor_id).toBeNull();
    expect(byId.get('r-long')?.floor_id).toBeNull();
    expect(byId.get('r')?.floor_id).toBeNull();
    // The second property's room joins its own floor, never the first property's.
    expect(byId.get('r-other')?.floor_id).toBe(
      floors.find((floor) => floor.property_id === 'p2')?.id,
    );
    // The label column survives untouched, over-long text and all.
    expect(byId.get('r-g2')?.floor).toBe(' ground ');
    expect(byId.get('r-long')?.floor).toBe('x'.repeat(61));
    expect(count(db, 'SELECT count(*) AS n FROM rooms')).toBe(7);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // Deleting a floor unfiles its rooms; it never deletes them.
    db.exec(`DELETE FROM floors WHERE id = '${ground.id}'`);
    expect(count(db, "SELECT count(*) AS n FROM rooms WHERE id IN ('r-g1', 'r-g2')")).toBe(2);
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM rooms WHERE id IN ('r-g1', 'r-g2') AND floor_id IS NULL",
      ),
    ).toBe(2);
    // A room cannot point at a floor that does not exist.
    expect(() => {
      db.exec("UPDATE rooms SET floor_id = 'nope' WHERE id = 'r-blank'");
    }).toThrow(/FOREIGN KEY constraint failed/u);
    // Deleting the property still takes its rooms and its floors together.
    db.exec("DELETE FROM properties WHERE id = 'p'");
    expect(count(db, "SELECT count(*) AS n FROM rooms WHERE property_id = 'p'")).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM floors WHERE property_id = 'p'")).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_rooms_floor'",
      ),
    ).toBe(1);
  });
});

describe('migration 0066 (a floor can be the site itself)', () => {
  it('calls every drawn floor a floor, admits a site, and refuses anything else', () => {
    const db = migratedBefore('0066_site_floors.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO floors (id, property_id, name, width, height, created_at, updated_at)
        VALUES ('f1', 'p', 'Ground', 1600, 1200, '${NOW}', '${NOW}');
      INSERT INTO plan_shapes (id, floor_id, kind, geometry, created_at, updated_at)
        VALUES ('s1', 'f1', 'wall', '[{"x":0,"y":0},{"x":10,"y":0}]', '${NOW}', '${NOW}');
    `);
    apply(db, '0066_site_floors.sql');

    // Every floor already drawn is a floor, which is what each of them is, and
    // its shapes are untouched.
    expect(db.prepare("SELECT kind FROM floors WHERE id = 'f1'").get()).toEqual({ kind: 'floor' });
    expect(count(db, 'SELECT count(*) AS n FROM plan_shapes')).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // A site is now a floor of its own kind, and the vocabulary is closed.
    db.exec(
      `INSERT INTO floors (id, property_id, name, kind, width, height, created_at, updated_at)
       VALUES ('f2', 'p', 'Site', 'site', 1600, 1200, '${NOW}', '${NOW}')`,
    );
    expect(count(db, "SELECT count(*) AS n FROM floors WHERE kind = 'site'")).toBe(1);
    expect(() => {
      db.exec(
        `INSERT INTO floors (id, property_id, name, kind, width, height, created_at, updated_at)
         VALUES ('bad', 'p', 'Roof', 'campus', 1600, 1200, '${NOW}', '${NOW}')`,
      );
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE floors SET kind = NULL WHERE id = 'f1'");
    }).toThrow(/NOT NULL constraint failed/u);
  });
});

describe('migration 0067 (plan markups and punch pins)', () => {
  it('keeps every shape and its kind, admits the markups and the punch pin, and unties a deleted step', () => {
    const db = migratedBefore('0067_plan_markups_and_punch.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO floors (id, property_id, name, width, height, created_at, updated_at)
        VALUES ('f1', 'p', 'Ground', 1600, 1200, '${NOW}', '${NOW}');
      INSERT INTO plan_shapes (id, floor_id, kind, geometry, node_type, node_id, marker_kind, label, z, created_at, updated_at)
        VALUES ('s-room', 'f1', 'room', '[{"x":0,"y":0},{"x":10,"y":0},{"x":10,"y":10}]', 'room', 'r', NULL, 'Closet', 3, '${NOW}', '${NOW}');
      INSERT INTO plan_shapes (id, floor_id, kind, geometry, node_type, node_id, marker_kind, created_at, updated_at)
        VALUES ('s-mark', 'f1', 'marker', '[{"x":4,"y":4}]', 'item', 'sw', 'outlet', '${NOW}', '${NOW}');
      INSERT INTO plan_shapes (id, floor_id, kind, geometry, created_at, updated_at)
        VALUES ('s-note', 'f1', 'note', '[{"x":1,"y":1}]', '${NOW}', '${NOW}');
      INSERT INTO checklists (id, property_id, name, created_at, updated_at)
        VALUES ('cl', 'p', 'Commissioning', '${NOW}', '${NOW}');
      INSERT INTO checklist_items (id, checklist_id, position, text, created_at)
        VALUES ('step', 'cl', 0, 'Label every outlet', '${NOW}');
    `);
    apply(db, '0067_plan_markups_and_punch.sql');

    // Neither table was dropped, so every shape kept its kind, its link, its
    // label, and its draw order through the two column-wise CHECK swaps.
    expect(
      db
        .prepare(
          'SELECT id, kind, node_type, node_id, marker_kind, label, z, checklist_item_id FROM plan_shapes ORDER BY id',
        )
        .all(),
    ).toEqual([
      {
        id: 's-mark',
        kind: 'marker',
        node_type: 'item',
        node_id: 'sw',
        marker_kind: 'outlet',
        label: '',
        z: 0,
        checklist_item_id: null,
      },
      {
        id: 's-note',
        kind: 'note',
        node_type: null,
        node_id: null,
        marker_kind: null,
        label: '',
        z: 0,
        checklist_item_id: null,
      },
      {
        id: 's-room',
        kind: 'room',
        node_type: 'room',
        node_id: 'r',
        marker_kind: null,
        label: 'Closet',
        z: 3,
        checklist_item_id: null,
      },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // The floor and node indexes survived the column swaps.
    for (const index of [
      'idx_plan_shapes_floor',
      'idx_plan_shapes_node',
      'idx_plan_shapes_checklist_item',
    ]) {
      expect(
        count(
          db,
          `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = '${index}'`,
        ),
      ).toBe(1);
    }

    // The three markup kinds and the punch pin are now accepted; a punch pin
    // may name the checklist step it stands for.
    const insert = db.prepare(
      `INSERT INTO plan_shapes (id, floor_id, kind, geometry, marker_kind, label, checklist_item_id, created_at, updated_at)
       VALUES (?, 'f1', ?, ?, ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    insert.run('s-line', 'line', '[{"x":0,"y":0},{"x":9,"y":9}]', null, '', null);
    insert.run('s-arrow', 'arrow', '[{"x":0,"y":0},{"x":9,"y":0}]', null, '', null);
    insert.run('s-cloud', 'cloud', '[{"x":0,"y":0},{"x":9,"y":0},{"x":9,"y":9}]', null, '', null);
    insert.run('s-punch', 'marker', '[{"x":5,"y":5}]', 'punch', 'Faceplate cracked', 'step');
    expect(
      count(db, "SELECT count(*) AS n FROM plan_shapes WHERE kind IN ('line', 'arrow', 'cloud')"),
    ).toBe(3);

    // A kind or a marker outside the vocabulary is still refused, the column is
    // still NOT NULL, and a pin cannot name a step that does not exist.
    expect(() => {
      insert.run('bad', 'blob', '[{"x":0,"y":0}]', null, '', null);
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      insert.run('bad', 'marker', '[{"x":0,"y":0}]', 'antenna', '', null);
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE plan_shapes SET kind = NULL WHERE id = 's-note'");
    }).toThrow(/NOT NULL constraint failed/u);
    expect(() => {
      insert.run('bad', 'marker', '[{"x":0,"y":0}]', 'punch', '', 'nope');
    }).toThrow(/FOREIGN KEY constraint failed/u);

    // Deleting the checklist takes its steps and unties the pin; the pin stays,
    // because the deficiency is still on the wall.
    db.exec("DELETE FROM checklists WHERE id = 'cl'");
    expect(
      db.prepare("SELECT label, checklist_item_id FROM plan_shapes WHERE id = 's-punch'").get(),
    ).toEqual({ label: 'Faceplate cracked', checklist_item_id: null });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});

describe('migration 0068 (plan revisions)', () => {
  it('leaves every file superseding nothing, chains a revision, and shortens on a delete', () => {
    const db = migratedBefore('0068_plan_revisions.sql');
    seedSite(db);
    const insert = `INSERT INTO attachments (id, node_type, node_id, kind, title, filename, r2_key, content_type, size_bytes, created_at)`;
    db.exec(`
      ${insert} VALUES ('a', 'room', 'r', 'plan', 'Sheet A', 'a.png', 'k1', 'image/png', 10, '${NOW}');
      INSERT INTO plan_pins (id, attachment_id, node_type, node_id, x, y, created_at, updated_at)
        VALUES ('pin', 'a', 'rack', 'k', 0.5, 0.5, '${NOW}', '${NOW}');
    `);
    apply(db, '0068_plan_revisions.sql');

    // Every file already stored supersedes nothing, which is what each is.
    expect(db.prepare('SELECT id, supersedes_attachment_id FROM attachments').all()).toEqual([
      { id: 'a', supersedes_attachment_id: null },
    ]);
    expect(count(db, 'SELECT count(*) AS n FROM plan_pins')).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // Two more revisions chain back through it; the head is the row nothing
    // points at, which is the only one a node's file list shows.
    const revise = db.prepare(
      `${insert.replace(', created_at)', ', supersedes_attachment_id, created_at)')}
       VALUES (?, 'room', 'r', 'plan', ?, ?, ?, 'image/png', 10, ?, '${NOW}')`,
    );
    revise.run('b', 'Sheet B', 'b.png', 'k2', 'a');
    revise.run('c', 'Sheet C', 'c.png', 'k3', 'b');
    const heads = db
      .prepare(
        `SELECT id FROM attachments
         WHERE NOT EXISTS (SELECT 1 FROM attachments newer WHERE newer.supersedes_attachment_id = attachments.id)`,
      )
      .all();
    expect(heads).toEqual([{ id: 'c' }]);

    // A file cannot claim to replace one that does not exist.
    expect(() => {
      revise.run('bad', 'Ghost', 'x.png', 'k9', 'nope');
    }).toThrow(/FOREIGN KEY constraint failed/u);

    // Deleting an older revision shortens the chain rather than taking the
    // revisions that came after it; the current sheet is never at risk.
    db.exec("DELETE FROM attachments WHERE id = 'b'");
    expect(
      db.prepare("SELECT id, supersedes_attachment_id FROM attachments WHERE id = 'c'").get(),
    ).toEqual({ id: 'c', supersedes_attachment_id: null });
    expect(count(db, 'SELECT count(*) AS n FROM attachments')).toBe(2);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_attachments_supersedes'",
      ),
    ).toBe(1);
  });
});

describe('migration 0069 (a floor placed on the map)', () => {
  it('leaves every floor unaligned, takes a two-point alignment, and refuses text that is not JSON', () => {
    const db = migratedBefore('0069_floor_alignment.sql');
    seedSite(db);
    db.exec(
      `INSERT INTO floors (id, property_id, name, width, height, created_at, updated_at)
       VALUES ('f1', 'p', 'Ground', 1600, 1200, '${NOW}', '${NOW}')`,
    );
    apply(db, '0069_floor_alignment.sql');

    // Alignment is optional, and every floor drawn before this is unaligned.
    expect(db.prepare("SELECT alignment FROM floors WHERE id = 'f1'").get()).toEqual({
      alignment: null,
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    const alignment = JSON.stringify({
      a: { point: { x: 0, y: 1000 }, latitude: 40, longitude: -73 },
      b: { point: { x: 1000, y: 1000 }, latitude: 40, longitude: -72.999 },
    });
    db.prepare('UPDATE floors SET alignment = ? WHERE id = ?').run(alignment, 'f1');
    expect(db.prepare("SELECT alignment FROM floors WHERE id = 'f1'").get()).toEqual({ alignment });

    // The column holds JSON or nothing: a stray string is refused here, and the
    // Zod schema decides what shape that JSON has to be.
    expect(() => {
      db.exec("UPDATE floors SET alignment = 'somewhere near the door' WHERE id = 'f1'");
    }).toThrow(/CHECK constraint failed/u);
    // And it can be taken off again, which is what unaligning a floor means.
    db.exec("UPDATE floors SET alignment = NULL WHERE id = 'f1'");
    expect(count(db, 'SELECT count(*) AS n FROM floors WHERE alignment IS NULL')).toBe(1);
  });
});

describe('rebuild migrations on D1', () => {
  // D1 runs each migration file inside a transaction, where `PRAGMA
  // foreign_keys=OFF` has no effect: dropping a table that other tables
  // reference runs their ON DELETE actions. Migration 0016 rebuilt `items` that
  // way, and a database lost its `connections` rows. Every later migration must
  // not drop a referenced table; 0015 and 0016 are history and are listed here
  // so the rule is visible, not silent.
  const APPLIED_BEFORE_THE_RULE = new Set(['0015_item_inventory.sql', '0016_item_types_open.sql']);

  it('never drops a table that another table references by foreign key', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    const offenders: string[] = [];
    for (const file of migrationFiles()) {
      const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      const dropped = [...sql.matchAll(/DROP TABLE\s+(?<table>\w+)/giu)].map(
        (match) => match.groups?.['table'] ?? '',
      );
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
        name: string;
      }[];
      for (const table of dropped) {
        const referencedBy = tables.filter(({ name }) =>
          (db.prepare(`PRAGMA foreign_key_list(${name})`).all() as { table: string }[]).some(
            (reference) => reference.table === table,
          ),
        );
        if (referencedBy.length > 0 && !APPLIED_BEFORE_THE_RULE.has(file)) {
          offenders.push(
            `${file} drops ${table}, referenced by ${referencedBy.map((t) => t.name).join(', ')}`,
          );
        }
      }
      apply(db, file);
    }
    expect(offenders).toEqual([]);
  });
});

describe('migration 0051 (short IDs for every node)', () => {
  it('backfills six node kinds without changing imported names, UUIDs or cable IDs', () => {
    const db = migratedBefore('0051_item_identifiers_and_naming.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Old-system switch 77', '${NOW}', '${NOW}');
      INSERT INTO cable_drops (id, property_id, room_id, cable_id, label, created_at, updated_at)
        VALUES ('d', 'p', 'r', 'CBL-1234', 'Legacy drop 9', '${NOW}', '${NOW}');
    `);
    apply(db, '0051_item_identifiers_and_naming.sql');
    expect(
      db.prepare('SELECT node_type, identifier FROM node_identifiers ORDER BY node_type').all(),
    ).toEqual([
      { node_type: 'client', identifier: 'CL01' },
      { node_type: 'drop', identifier: 'DR01' },
      { node_type: 'item', identifier: 'SW01' },
      { node_type: 'property', identifier: 'PR01' },
      { node_type: 'rack', identifier: 'RK01' },
      { node_type: 'room', identifier: 'RM01' },
    ]);
    expect(db.prepare('SELECT id, name FROM items').get()).toEqual({
      id: 'sw',
      name: 'Old-system switch 77',
    });
    expect(db.prepare('SELECT id, cable_id, label FROM cable_drops').get()).toEqual({
      id: 'd',
      cable_id: 'CBL-1234',
      label: 'Legacy drop 9',
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(() => {
      db.exec("UPDATE items SET identifier = 'bad id' WHERE id = 'sw'");
    }).toThrow('PM_IDENTIFIER_FORMAT');
    expect(db.prepare('SELECT identifier FROM items').get()).toEqual({ identifier: 'SW01' });
    db.close();
  });

  it('refuses cross-kind sibling collisions in direct SQL and preserves the row on a failed move', () => {
    const db = migratedBefore('0051_item_identifiers_and_naming.sql');
    seedSite(db);
    apply(db, '0051_item_identifiers_and_naming.sql');
    db.exec(`INSERT INTO items (id, property_id, rack_id, type, name, identifier, created_at, updated_at)
      VALUES ('sw', 'p', 'k', 'switch', 'Core', 'RK01', '${NOW}', '${NOW}');`);
    expect(() => {
      db.exec("UPDATE items SET rack_id = NULL, room_id = 'r' WHERE id = 'sw'");
    }).toThrow('PM_IDENTIFIER_TAKEN');
    expect(db.prepare('SELECT rack_id, identifier FROM items').get()).toEqual({
      rack_id: 'k',
      identifier: 'RK01',
    });
    expect(() => {
      db.exec("UPDATE racks SET identifier = 'lower' WHERE id = 'k'");
    }).toThrow('PM_IDENTIFIER_FORMAT');
    db.exec("UPDATE naming_schemes SET enforced = 0 WHERE id = 'account'");
    db.exec("UPDATE racks SET identifier = 'lower' WHERE id = 'k'");
    expect(db.prepare('SELECT identifier FROM racks').get()).toEqual({ identifier: 'lower' });
    db.close();
  });
});

describe('migration 0054 (private replay cleanup)', () => {
  it('removes secret-bearing replay records and preserves ordinary map replies', () => {
    const db = migratedBefore('0054_private_replay_cleanup.sql');
    try {
      db.exec(`INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'replay-owner', 'test-hash', 'owner', 1, '${NOW}', '${NOW}')`);
      const insert = db.prepare(
        `INSERT INTO idempotency_keys (key, user_id, method, path, status, response, created_at, expires_at)
         VALUES (?, 'u', 'POST', ?, 200, ?, '${NOW}', '${NOW}')`,
      );
      const privatePaths = [
        '/api/users/me/tokens',
        '/api/users/me/mfa/setup',
        '/api/users/me/mfa/enable',
        '/api/users/me/mfa/recovery-codes',
        '/api/webhooks',
        '/api/webhooks/h/secret',
        '/api/properties/p/shares',
        '/api/items/i/credentials',
        '/api/properties/p/access',
        '/api/vault/v',
        '/api/clients/c/vault',
      ];
      for (const path of privatePaths) {
        insert.run(crypto.randomUUID(), path, '{"secret":"synthetic-legacy-secret"}');
      }
      const mapPaths = ['/api/clients', '/api/rooms/r/items', '/api/items/i/duplicate'];
      for (const path of mapPaths) {
        insert.run(crypto.randomUUID(), path, '{"id":"kept-map-result"}');
      }
      expect(count(db, 'SELECT count(*) AS n FROM idempotency_keys')).toBe(
        privatePaths.length + mapPaths.length,
      );
      apply(db, '0054_private_replay_cleanup.sql');
      expect(db.prepare('SELECT path, response FROM idempotency_keys ORDER BY path').all()).toEqual(
        mapPaths.toSorted().map((path) => ({ path, response: '{"id":"kept-map-result"}' })),
      );
    } finally {
      db.close();
    }
  });
});

describe('migration 0055 (replay claims)', () => {
  it('preserves legacy replies, permits the same key per account, and retains account deletion boundaries', () => {
    const db = migratedBefore('0055_replay_claims.sql');
    try {
      db.exec(`INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'claim-owner', 'test-hash', 'owner', 1, '${NOW}', '${NOW}'),
               ('v', 'claim-other', 'test-hash', 'user', 1, '${NOW}', '${NOW}')`);
      const key = crypto.randomUUID();
      db.prepare(
        `INSERT INTO idempotency_keys
        (key, user_id, method, path, status, response, created_at, expires_at)
        VALUES (?, 'u', 'POST', '/api/clients', 201, '{"client":"kept"}', '${NOW}', '${NOW}')`,
      ).run(key);
      apply(db, '0055_replay_claims.sql');
      expect(
        db
          .prepare(
            'SELECT state, status, response, request_hash, auth_context FROM idempotency_keys',
          )
          .get(),
      ).toEqual({
        state: 'complete',
        status: 201,
        response: '{"client":"kept"}',
        request_hash: null,
        auth_context: null,
      });
      db.prepare(
        `INSERT INTO idempotency_keys
        (key, user_id, method, path, state, request_hash, auth_context, created_at, expires_at)
        VALUES (?, 'v', 'POST', '/api/clients', 'pending', ?, 'user', '${NOW}', '${NOW}')`,
      ).run(key, 'a'.repeat(64));
      expect(count(db, 'SELECT COUNT(*) AS n FROM idempotency_keys')).toBe(2);
      expect(() =>
        db.prepare("UPDATE idempotency_keys SET state = 'complete' WHERE user_id = 'v'").run(),
      ).toThrow();
      db.exec("DELETE FROM users WHERE id = 'u'");
      expect(db.prepare('SELECT user_id, state FROM idempotency_keys').all()).toEqual([
        { user_id: 'v', state: 'pending' },
      ]);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0056 (a scoped account keeps its client)', () => {
  it('refuses to delete a client that is some account’s scope, and allows it once reassigned', () => {
    const db = migratedBefore('0056_client_scope_guard.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO clients (id, name, created_at, updated_at) VALUES ('c2', 'Other', '${NOW}', '${NOW}');
        INSERT INTO users (id, username, password_hash, role, session_epoch, client_scope, created_at, updated_at)
          VALUES ('s', 'scoped', 'test-hash', 'admin', 1, 'c', '${NOW}', '${NOW}');
      `);
      // Before the guard, the delete succeeds and silently widens the account.
      const before = migratedBefore('0056_client_scope_guard.sql');
      try {
        seedSite(before);
        before.exec(`INSERT INTO users (id, username, password_hash, role, session_epoch, client_scope, created_at, updated_at)
          VALUES ('s', 'scoped', 'test-hash', 'admin', 1, 'c', '${NOW}', '${NOW}')`);
        before.exec("DELETE FROM clients WHERE id = 'c'");
        expect(before.prepare("SELECT client_scope FROM users WHERE id = 's'").get()).toEqual({
          client_scope: null,
        });
      } finally {
        before.close();
      }
      apply(db, '0056_client_scope_guard.sql');
      expect(() => {
        db.exec("DELETE FROM clients WHERE id = 'c'");
      }).toThrow(/client is the scope of an account/u);
      expect(count(db, 'SELECT COUNT(*) AS n FROM clients')).toBe(2);
      expect(db.prepare("SELECT client_scope FROM users WHERE id = 's'").get()).toEqual({
        client_scope: 'c',
      });
      // A client nobody is limited to still goes, and so does the scoped one once reassigned.
      db.exec("DELETE FROM clients WHERE id = 'c2'");
      db.exec("UPDATE users SET client_scope = NULL WHERE id = 's'");
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, 'SELECT COUNT(*) AS n FROM clients')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0057 (a VLAN shared by a client’s properties)', () => {
  const FILE = '0057_client_vlans.sql';

  it('keeps every existing row under its client and lets one be shared by them all', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO properties (id, client_id, name, created_at, updated_at)
          VALUES ('p2', 'c', 'Second', '${NOW}', '${NOW}');
        INSERT INTO clients (id, name, created_at, updated_at) VALUES ('c2', 'Other', '${NOW}', '${NOW}');
        INSERT INTO vlans (id, property_id, tag, name, subnet, gateway, purpose, sort_order, created_at, updated_at)
          VALUES ('v1', 'p', 20, 'Cameras', '10.0.20.0/24', '10.0.20.1', 'Doors', 3, '${NOW}', '${NOW}');
        INSERT INTO vlans (id, property_id, tag, name, created_at, updated_at)
          VALUES ('v2', 'p2', 20, 'Cameras', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      // Every column survives, and the client above the property is filled in.
      expect(db.prepare("SELECT * FROM vlans WHERE id = 'v1'").get()).toEqual({
        id: 'v1',
        client_id: 'c',
        property_id: 'p',
        tag: 20,
        name: 'Cameras',
        subnet: '10.0.20.0/24',
        gateway: '10.0.20.1',
        purpose: 'Doors',
        notes: '',
        subnet6: '',
        gateway6: '',
        dhcp_start: '',
        dhcp_end: '',
        sort_order: 3,
        created_at: NOW,
        updated_at: NOW,
      });
      expect(count(db, 'SELECT count(*) AS n FROM vlans')).toBe(2);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

      // A row with no property is the client's own, shared by its properties.
      const insert = db.prepare(
        `INSERT INTO vlans (id, client_id, property_id, tag, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '${NOW}', '${NOW}')`,
      );
      insert.run('v3', 'c', null, 40, 'Voice');
      // One tag per property, and one shared tag per client.
      expect(() => insert.run('v4', 'c', 'p', 20, 'Again')).toThrow(/UNIQUE constraint failed/u);
      expect(() => insert.run('v5', 'c', null, 40, 'Voice again')).toThrow(
        /UNIQUE constraint failed/u,
      );
      // The same tag at another client is another VLAN entirely.
      insert.run('v6', 'c2', null, 40, 'Voice');
      // The bounds the table has always had still hold.
      expect(() => insert.run('v7', 'c', 'p', 0, 'Untagged')).toThrow(/CHECK constraint failed/u);
      expect(() => insert.run('v8', 'c', 'p', 4095, 'Reserved')).toThrow(
        /CHECK constraint failed/u,
      );
      expect(() => insert.run('v9', 'c', 'p', 30, '')).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec(
          `UPDATE vlans SET notes = '${'n'.repeat(VLAN_NOTES_MAX_LENGTH + 1)}' WHERE id = 'v1'`,
        );
      }).toThrow(/CHECK constraint failed/u);
      // A row cannot name a client that is not there.
      expect(() => insert.run('v10', 'nowhere', null, 50, 'Guest')).toThrow(
        /FOREIGN KEY constraint failed/u,
      );
    } finally {
      db.close();
    }
  });

  it('takes a property’s rows with the property and the shared ones with the client', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      apply(db, FILE);
      db.exec(`
        INSERT INTO vlans (id, client_id, property_id, tag, name, created_at, updated_at)
          VALUES ('own', 'c', 'p', 20, 'Cameras', '${NOW}', '${NOW}');
        INSERT INTO vlans (id, client_id, property_id, tag, name, created_at, updated_at)
          VALUES ('shared', 'c', NULL, 40, 'Voice', '${NOW}', '${NOW}');
      `);
      db.exec("DELETE FROM properties WHERE id = 'p'");
      // The property's own row goes; the client's shared row stays.
      expect(count(db, 'SELECT count(*) AS n FROM vlans')).toBe(1);
      expect(db.prepare('SELECT id FROM vlans').get()).toEqual({ id: 'shared' });
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, 'SELECT count(*) AS n FROM vlans')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0062 (work orders)', () => {
  it('names exactly one subject per line, takes a line with its subject, and an order with its property', () => {
    const db = migratedBefore('0062_work_orders.sql');
    try {
      seedSite(db);
      apply(db, '0062_work_orders.sql');
      db.exec(`
        INSERT INTO items (id, property_id, room_id, type, name, status, details, extras, sort_order, created_at, updated_at)
          VALUES ('i', 'p', 'r', 'switch', 'Core', 'planned', '{}', '[]', 0, '${NOW}', '${NOW}');
        INSERT INTO checklists (id, property_id, name, created_at, updated_at)
          VALUES ('l', 'p', 'Handover', '${NOW}', '${NOW}');
        INSERT INTO work_orders (id, property_id, title, created_at, updated_at)
          VALUES ('w', 'p', 'Fit-out', '${NOW}', '${NOW}');
        INSERT INTO work_order_lines (id, work_order_id, position, item_id, created_at)
          VALUES ('wl1', 'w', 0, 'i', '${NOW}');
        INSERT INTO work_order_lines (id, work_order_id, position, checklist_id, created_at)
          VALUES ('wl2', 'w', 1, 'l', '${NOW}');
      `);
      expect(
        db.prepare("SELECT state, completed_at FROM work_orders WHERE id = 'w'").get(),
      ).toEqual({
        state: 'planned',
        completed_at: null,
      });
      // No subject, or two, is refused; so is the same subject twice.
      expect(() => {
        db.exec(`INSERT INTO work_order_lines (id, work_order_id, position, created_at)
          VALUES ('wl3', 'w', 2, '${NOW}')`);
      }).toThrow();
      expect(() => {
        db.exec(`INSERT INTO work_order_lines (id, work_order_id, position, item_id, checklist_id, created_at)
          VALUES ('wl4', 'w', 3, 'i', 'l', '${NOW}')`);
      }).toThrow();
      expect(() => {
        db.exec(`INSERT INTO work_order_lines (id, work_order_id, position, item_id, created_at)
          VALUES ('wl5', 'w', 4, 'i', '${NOW}')`);
      }).toThrow();
      expect(() => {
        db.exec("UPDATE work_orders SET state = 'finished' WHERE id = 'w'");
      }).toThrow();
      // The line goes with its device; the order and its lines go with the property.
      db.exec("DELETE FROM items WHERE id = 'i'");
      expect(
        count(db, "SELECT COUNT(*) AS n FROM work_order_lines WHERE work_order_id = 'w'"),
      ).toBe(1);
      db.exec("DELETE FROM properties WHERE id = 'p'");
      expect(count(db, 'SELECT COUNT(*) AS n FROM work_orders')).toBe(0);
      expect(count(db, 'SELECT COUNT(*) AS n FROM work_order_lines')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0085 (stock places and item movement)', () => {
  it('adds the places and one plain column, and loosens a device rather than losing it', () => {
    const db = migratedBefore('0085_stock_places.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('ap', 'p', 'k', 'access_point', 'AP 1', '${NOW}', '${NOW}');
      INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium, created_at, updated_at)
        VALUES ('l', 'c', 'sw', 1, 'ap', 1, 'cable', '${NOW}', '${NOW}');
    `);
    apply(db, '0085_stock_places.sql');

    // Every device came across whole, link and all, and takes the blank: a
    // plain ALTER, so nothing was rebuilt and no ON DELETE action ran.
    expect(db.prepare('SELECT id, name, stock_place_id FROM items ORDER BY id').all()).toEqual([
      { id: 'ap', name: 'AP 1', stock_place_id: null },
      { id: 'sw', name: 'Core', stock_place_id: null },
    ]);
    expect(count(db, 'SELECT count(*) AS n FROM connections')).toBe(1);

    const add = db.prepare(
      `INSERT INTO stock_places (id, name, kind, notes, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, '${NOW}', '${NOW}')`,
    );
    add.run('w', 'Main warehouse', 'warehouse', 'Bay 3');
    add.run('v', 'Van 2', 'van', '');
    // A kind outside the vocabulary is refused, and so is a place with no name.
    expect(() => {
      add.run('bad', 'Barn', 'barn', '');
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      add.run('bad', '', 'other', '');
    }).toThrow(/CHECK constraint failed/u);

    // The column is a reference: a place that is not there cannot be named.
    expect(() => {
      db.exec("UPDATE items SET stock_place_id = 'nowhere' WHERE id = 'sw'");
    }).toThrow(/FOREIGN KEY constraint failed/u);

    db.exec("UPDATE items SET stock_place_id = 'v' WHERE id = 'sw'");
    expect(count(db, "SELECT count(*) AS n FROM items WHERE stock_place_id = 'v'")).toBe(1);

    // Removing the van loosens the device rather than deleting it.
    db.exec("DELETE FROM stock_places WHERE id = 'v'");
    expect(db.prepare("SELECT id, stock_place_id FROM items WHERE id = 'sw'").get()).toEqual({
      id: 'sw',
      stock_place_id: null,
    });
    expect(count(db, 'SELECT count(*) AS n FROM stock_places')).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.close();
  });
});

describe('migration 0091 (a manual layout on a saved view)', () => {
  const FILE = '0091_topology_view_positions.sql';

  it('gives an existing view the automatic layout, keeps a written one, and refuses non-JSON', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO topology_views (id, client_id, name, property_id, room_ids, media, run_states, created_at, updated_at)
          VALUES ('v', 'c', 'Closet only', 'p', '["r"]', '["cable"]', '[]', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      // Every view recorded before H2 reads as the automatic layout.
      expect(db.prepare("SELECT positions FROM topology_views WHERE id = 'v'").get()).toEqual({
        positions: '{}',
      });
      db.exec(
        `UPDATE topology_views SET positions = '{"i-core":{"x":120,"y":400}}' WHERE id = 'v'`,
      );
      expect(
        db.prepare(`SELECT json_extract(positions, '$."i-core".x') AS x FROM topology_views`).get(),
      ).toEqual({ x: 120 });
      // The column holds JSON or nothing at all.
      expect(() => {
        db.exec("UPDATE topology_views SET positions = 'not json' WHERE id = 'v'");
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec("UPDATE topology_views SET positions = NULL WHERE id = 'v'");
      }).toThrow(/NOT NULL constraint failed/u);
      // The layout goes with the view, and the view with its client.
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, 'SELECT count(*) AS n FROM topology_views')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0093 (more than one MAC per device)', () => {
  const FILE = '0093_item_extra_macs.sql';

  it('gives every device an empty list of other MACs and refuses anything but a JSON list', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO items (id, property_id, rack_id, type, name, mac_address, created_at, updated_at)
          VALUES ('nas', 'p', 'k', 'server_nas', 'NAS', 'aa:bb:cc:00:00:01', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      // A device recorded before this keeps its main MAC and has no others.
      expect(
        db.prepare("SELECT mac_address, extra_macs FROM items WHERE id = 'nas'").get(),
      ).toEqual({ mac_address: 'aa:bb:cc:00:00:01', extra_macs: '[]' });
      db.exec(
        `UPDATE items SET extra_macs = '[{"mac":"aa:bb:cc:00:00:02","label":"NIC 2"}]' WHERE id = 'nas'`,
      );
      expect(() => {
        db.exec("UPDATE items SET extra_macs = 'aa:bb:cc:00:00:03' WHERE id = 'nas'");
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec(`UPDATE items SET extra_macs = '{"mac":"aa:bb:cc:00:00:03"}' WHERE id = 'nas'`);
      }).toThrow(/CHECK constraint failed/u);
      expect(count(db, 'SELECT count(*) AS n FROM items')).toBe(1);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0092 (a product picture on a preset)', () => {
  const FILE = '0092_preset_pictures.sql';

  it('leaves every preset without a picture, and keeps a key and its time together', () => {
    const db = migratedBefore(FILE);
    try {
      db.exec(`
        INSERT INTO item_presets (id, name, type, make, model, details, extras, created_by, username, created_at, updated_at)
          VALUES ('p1', 'USW-24', 'switch', 'Ubiquiti', 'USW-24', '{}', '[]', NULL, 'randy', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      // Every preset saved before H5 reads as having no picture.
      expect(
        db
          .prepare("SELECT picture_key, picture_updated_at FROM item_presets WHERE id = 'p1'")
          .get(),
      ).toEqual({ picture_key: null, picture_updated_at: null });
      db.exec(
        `UPDATE item_presets SET picture_key = 'presets/picture/a.png', picture_updated_at = '${NOW}' WHERE id = 'p1'`,
      );
      expect(
        count(db, 'SELECT count(*) AS n FROM item_presets WHERE picture_key IS NOT NULL'),
      ).toBe(1);
      // Half a picture is refused: bytes with no time could not be cached, a
      // time with no bytes would promise a picture there is not.
      expect(() => {
        db.exec("UPDATE item_presets SET picture_updated_at = NULL WHERE id = 'p1'");
      }).toThrow(/A preset picture needs both/u);
      expect(() => {
        db.exec("UPDATE item_presets SET picture_key = NULL WHERE id = 'p1'");
      }).toThrow(/A preset picture needs both/u);
      expect(() => {
        db.exec(
          `INSERT INTO item_presets (id, name, type, make, model, details, extras, created_by, username, created_at, updated_at, picture_updated_at)
             VALUES ('p2', 'Half', 'switch', 'M', 'D', '{}', '[]', NULL, 'randy', '${NOW}', '${NOW}', '${NOW}')`,
        );
      }).toThrow(/A preset picture needs both/u);
      // Both together go back to none in one write.
      db.exec(
        "UPDATE item_presets SET picture_key = NULL, picture_updated_at = NULL WHERE id = 'p1'",
      );
      expect(count(db, 'SELECT count(*) AS n FROM item_presets')).toBe(1);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0084 (service history per device)', () => {
  it('keeps an entry with its device, bounds its vocabulary, and takes it with the device', () => {
    const db = migratedBefore('0084_item_service_entries.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
    `);
    apply(db, '0084_item_service_entries.sql');

    const add = db.prepare(
      `INSERT INTO item_service_entries (id, item_id, kind, status, occurred_on, summary, created_at, updated_at)
       VALUES (?, 'sw', ?, ?, ?, ?, '${NOW}', '${NOW}')`,
    );
    add.run('s1', 'deficiency', 'open', '2026-09-01', 'Fan noisy under load');
    add.run('s2', 'service', 'closed', null, 'Annual visit');
    expect(
      count(
        db,
        "SELECT count(*) AS n FROM item_service_entries WHERE kind = 'deficiency' AND status = 'open'",
      ),
    ).toBe(1);

    // A kind or a state outside the vocabulary is refused, and so is an
    // entry with nothing said about it.
    expect(() => {
      add.run('bad', 'cleaning', 'open', null, 'Dusted');
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      add.run('bad', 'service', 'pending', null, 'Waiting');
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      add.run('bad', 'service', 'open', null, '');
    }).toThrow(/CHECK constraint failed/u);

    // The entry goes with its device; nothing else has to remove it.
    db.exec("DELETE FROM items WHERE id = 'sw'");
    expect(count(db, 'SELECT count(*) AS n FROM item_service_entries')).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});

describe('migration 0083 (what a device cost and how long it works)', () => {
  it('adds the purchase columns at their blanks and loosens a vendor contact rather than losing a device', () => {
    const db = migratedBefore('0083_item_purchase_details.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, supplier, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', 'Ingram', '${NOW}', '${NOW}');
      INSERT INTO contacts (id, node_type, node_id, name, role, phone, email, preferred, sort_order, created_at, updated_at)
        VALUES ('v', 'client', 'c', 'Ingram Micro', 'Vendor', '', '', 0, 0, '${NOW}', '${NOW}');
    `);
    apply(db, '0083_item_purchase_details.sql');

    // Every device already recorded keeps its row and takes the blanks.
    expect(
      db
        .prepare(
          'SELECT supplier, operation_start, decommissioned_on, cost_cents, po_number, supplier_contact_id FROM items',
        )
        .all(),
    ).toEqual([
      {
        supplier: 'Ingram',
        operation_start: null,
        decommissioned_on: null,
        cost_cents: null,
        po_number: '',
        supplier_contact_id: null,
      },
    ]);

    db.exec(`UPDATE items SET operation_start = '2026-02-01', decommissioned_on = '2031-02-01',
      cost_cents = 129900, po_number = 'PO-4471', supplier_contact_id = 'v' WHERE id = 'sw'`);
    // A cost is whole cents and never negative; a date is a whole date.
    expect(() => {
      db.exec("UPDATE items SET cost_cents = -1 WHERE id = 'sw'");
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec("UPDATE items SET operation_start = 'today' WHERE id = 'sw'");
    }).toThrow(/CHECK constraint failed/u);

    // Removing the contact loosens the reference; the device stays.
    db.exec("DELETE FROM contacts WHERE id = 'v'");
    expect(
      db.prepare("SELECT supplier, supplier_contact_id FROM items WHERE id = 'sw'").get(),
    ).toEqual({ supplier: 'Ingram', supplier_contact_id: null });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});

describe('migration 0082 (zones as a record kind, security device prefixes)', () => {
  it('keeps every record, admits a zone with no expiry, and still refuses a stray kind', () => {
    const db = migratedBefore('0082_zones_and_security_devices.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO records (id, client_id, kind, name, identifier, expires_on, renewal_notes, created_at, updated_at, property_id)
        VALUES ('r1', 'c', 'ssl_certificate', 'api.example', 'SHA-1', '2027-01-31', 'Auto', '${NOW}', '${NOW}', 'p');
    `);
    apply(db, '0082_zones_and_security_devices.sql');

    // The record came across whole, property and all.
    expect(db.prepare('SELECT id, kind, name, expires_on, property_id FROM records').all()).toEqual(
      [
        {
          id: 'r1',
          kind: 'ssl_certificate',
          name: 'api.example',
          expires_on: '2027-01-31',
          property_id: 'p',
        },
      ],
    );
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // A zone is a record with no expiry: it names an area, it does not lapse.
    db.exec(`INSERT INTO records (id, client_id, kind, name, expires_on, created_at, updated_at)
      VALUES ('z1', 'c', 'zone', 'Front of house', '', '${NOW}', '${NOW}')`);
    expect(count(db, "SELECT count(*) AS n FROM records WHERE kind = 'zone'")).toBe(1);
    expect(() => {
      db.exec(`INSERT INTO records (id, client_id, kind, name, expires_on, created_at, updated_at)
        VALUES ('bad', 'c', 'region', 'Nope', '', '${NOW}', '${NOW}')`);
    }).toThrow(/CHECK constraint failed/u);

    // And a record still goes with its client.
    db.exec("DELETE FROM clients WHERE id = 'c'");
    expect(count(db, 'SELECT count(*) AS n FROM records')).toBe(0);
  });
});

describe('migration 0081 (short-ID prefixes for the types added since 0051)', () => {
  it('gives every naming type a prefix and keeps an override someone typed', () => {
    const db = migratedBefore('0081_wave10_id_prefixes.sql');
    // Someone renamed the switch prefix on the naming page before the upgrade.
    db.exec(
      "UPDATE naming_schemes SET prefixes = json_set(prefixes, '$.switch', 'SWT') WHERE id = 'account'",
    );
    apply(db, '0081_wave10_id_prefixes.sql');
    const stored = JSON.parse(
      (
        db.prepare("SELECT prefixes FROM naming_schemes WHERE id = 'account'").get() as {
          prefixes: string;
        }
      ).prefixes,
    ) as Record<string, string>;
    expect(stored['switch']).toBe('SWT');
    expect(stored['laptop']).toBe('LT');
    expect(stored['sensor']).toBe('SEN');
  });

  it('leaves no naming type without a prefix once every migration has run', () => {
    // The allocator trigger from 0051 (per organization since 0107) reads the
    // prefix out of this map and `items.identifier` is NOT NULL, so a device
    // type with no prefix here cannot be saved at all. A new type must bring
    // its prefix with it.
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    for (const file of migrationFiles()) {
      apply(db, file);
    }
    const stored = JSON.parse(
      (
        db
          .prepare('SELECT prefixes FROM organization_naming WHERE organization_id = ?')
          .get(DEFAULT_ORGANIZATION_ID) as {
          prefixes: string;
        }
      ).prefixes,
    ) as Record<string, string>;
    expect(NAMING_TYPES.filter((type) => (stored[type] ?? '') === '')).toEqual([]);
  });
});

describe('migration 0080 (AV and control link media)', () => {
  it('keeps every link and index, admits the seven AV media, and still refuses a stray', () => {
    const db = migratedBefore('0080_av_link_media.sql');
    seedSite(db);
    db.exec(`
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
        VALUES ('pp', 'p', 'k', 'patch_panel', 'Panel', '${NOW}', '${NOW}');
      INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
        VALUES ('tv', 'p', 'r', 'other', 'Screen', '${NOW}', '${NOW}');
      INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium,
        termination, label, link_status, created_at, updated_at)
        VALUES ('c1', 'c', 'sw', 1, 'pp', 12, 'cable', 'rj45', 'PP1-12', 'planned', '${NOW}', '${NOW}');
    `);
    apply(db, '0080_av_link_media.sql');

    // The link came across whole, with the fields 0045 and 0049 added to it.
    expect(
      db
        .prepare('SELECT id, medium, termination, label, link_status, a_position FROM connections')
        .all(),
    ).toEqual([
      {
        id: 'c1',
        medium: 'cable',
        termination: 'rj45',
        label: 'PP1-12',
        link_status: 'planned',
        a_position: null,
      },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // Every index is back, the per-leg uniqueness 0049 rebuilt included.
    expect(indexNames(db, 'connections')).toEqual(CONNECTION_INDEXES);
    expect(() => {
      db.exec(`INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port,
        medium, created_at, updated_at)
        VALUES ('dup', 'c', 'sw', 1, 'tv', NULL, 'cable', '${NOW}', '${NOW}')`);
    }).toThrow(/UNIQUE constraint failed/u);

    // The seven AV and control media store, with no port on either end.
    const av = db.prepare(
      `INSERT INTO connections (id, client_id, a_item_id, b_item_id, medium, created_at, updated_at)
       VALUES (?, 'c', 'sw', 'tv', ?, '${NOW}', '${NOW}')`,
    );
    for (const [index, medium] of [
      'hdmi',
      'sdi',
      'audio',
      'speaker',
      'rs232',
      'ir',
      'relay',
    ].entries()) {
      av.run(`av${String(index)}`, medium);
    }
    expect(count(db, "SELECT count(*) AS n FROM connections WHERE medium <> 'cable'")).toBe(7);

    // A medium outside the vocabulary is still refused, so is a self-link,
    // and a link still goes with its device.
    expect(() => {
      av.run('bad', 'carrier-pigeon');
    }).toThrow(/CHECK constraint failed/u);
    expect(() => {
      db.exec(`INSERT INTO connections (id, client_id, a_item_id, b_item_id, medium, created_at, updated_at)
        VALUES ('self', 'c', 'sw', 'sw', 'hdmi', '${NOW}', '${NOW}')`);
    }).toThrow(/CHECK constraint failed/u);
    db.exec("DELETE FROM items WHERE id = 'tv'");
    expect(count(db, 'SELECT count(*) AS n FROM connections')).toBe(1);
  });
});

describe('migration 0090 (recycle bin)', () => {
  it('keeps an entry’s rows with it, refuses a half-named parent, and gives old edits an empty before', () => {
    const db = migratedBefore('0090_recycle_bin.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO changes (id, at, user_id, username, action, node_type, node_id, node_name, summary, fields, path, path_ids)
          VALUES ('ch', '${NOW}', NULL, 'randy', 'updated', 'room', 'r', 'Closet', 'Name', '[]', '[]', '/c/p/r/');
      `);
      apply(db, '0090_recycle_bin.sql');
      expect(db.prepare("SELECT before FROM changes WHERE id = 'ch'").get()).toEqual({
        before: '{}',
      });
      db.exec(`
        INSERT INTO recycle_bin (id, node_type, node_id, node_name, path, client_id, parent_type, parent_id, parent_name,
          deleted_at, deleted_by, deleted_by_username, expires_at, summary, row_count)
          VALUES ('b', 'room', 'r', 'Closet', '[]', 'c', 'property', 'p', 'Studio', '${NOW}', NULL, 'randy', '${NOW}', '', 2);
        INSERT INTO recycle_bin_rows (bin_id, position, table_name, kind, row) VALUES ('b', 0, 'rooms', 'row', '{"id":"r"}');
        INSERT INTO recycle_bin_rows (bin_id, position, table_name, kind, row) VALUES ('b', 1, 'photos', 'unarchive', '{"id":"ph"}');
      `);
      expect(db.prepare('SELECT count(*) AS n FROM recycle_bin_rows').get()).toEqual({ n: 2 });
      // A parent is named whole or not at all; a row kind is one of the two.
      expect(() => {
        db.exec(`INSERT INTO recycle_bin (id, node_type, node_id, node_name, path, client_id, parent_type, parent_id,
          deleted_at, expires_at) VALUES ('b2', 'room', 'r2', 'X', '[]', 'c', 'property', NULL, '${NOW}', '${NOW}')`);
      }).toThrow();
      expect(() => {
        db.exec(
          `INSERT INTO recycle_bin_rows (bin_id, position, table_name, kind, row) VALUES ('b', 2, 'rooms', 'copy', '{}')`,
        );
      }).toThrow();
      // Purging the entry takes its rows.
      db.exec("DELETE FROM recycle_bin WHERE id = 'b'");
      expect(db.prepare('SELECT count(*) AS n FROM recycle_bin_rows').get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });
});

describe('migration 0094 (checklist templates and step rules)', () => {
  const FILE = '0094_checklist_templates.sql';
  const SEEDED = {
    commissioning: 'c0ffee00-0094-4000-8000-000000000001',
    handover: 'c0ffee00-0094-4000-8000-000000000002',
    annual: 'c0ffee00-0094-4000-8000-000000000003',
  };

  it('seeds the three procedures, names every list’s template, and leaves every step open with no rules', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO checklists (id, property_id, name, template, created_at, updated_at)
          VALUES ('cl1', 'p', 'Day one', 'commissioning', '${NOW}', '${NOW}'),
                 ('cl2', 'p', 'Annual', 'annual_service', '${NOW}', '${NOW}'),
                 ('cl3', 'p', 'Punch', '', '${NOW}', '${NOW}'),
                 ('cl4', 'p', 'Old', 'retired_procedure', '${NOW}', '${NOW}');
        INSERT INTO checklist_items (id, checklist_id, position, text, done, done_by_username, done_at, note, created_at)
          VALUES ('s1', 'cl1', 0, 'Label every run', 1, 'randy', '${NOW}', 'Both ends', '${NOW}'),
                 ('s2', 'cl1', 1, 'Photograph the rack', 0, '', NULL, '', '${NOW}');
      `);
      apply(db, FILE);
      // The three procedures, in the order the code listed them, with their steps.
      const templates = db
        .prepare(
          'SELECT id, key, name, steps, sort_order FROM checklist_templates ORDER BY sort_order',
        )
        .all() as { id: string; key: string; name: string; steps: string; sort_order: number }[];
      expect(templates.map((row) => [row.id, row.key, row.name, row.sort_order])).toEqual([
        [SEEDED.commissioning, 'commissioning', 'Commissioning', 0],
        [SEEDED.handover, 'handover', 'Handover', 1],
        [SEEDED.annual, 'annual_service', 'Annual service', 2],
      ]);
      for (const row of templates) {
        expect(z.safeParse(idSchema, row.id).success).toBe(true);
      }
      const steps = templates.map(
        (row) =>
          JSON.parse(row.steps) as { text: string; requiresPhoto: boolean; answerKind: string }[],
      );
      expect(steps.map((list) => list.length)).toEqual([10, 4, 6]);
      expect(steps[0]?.[8]?.text).toBe("Confirm every access point's SSIDs and channels");
      expect(steps[0]?.[2]).toMatchObject({
        text: 'Photograph the rack front and rear',
        requiresPhoto: true,
      });
      expect(steps[2]?.[0]).toMatchObject({ answerKind: 'number' });
      // Each list names its template by id and keeps the name the app showed.
      expect(
        db.prepare('SELECT id, template, template_name FROM checklists ORDER BY id').all(),
      ).toEqual([
        { id: 'cl1', template: SEEDED.commissioning, template_name: 'Commissioning' },
        { id: 'cl2', template: SEEDED.annual, template_name: 'Annual service' },
        { id: 'cl3', template: '', template_name: '' },
        { id: 'cl4', template: 'retired_procedure', template_name: 'retired_procedure' },
      ]);
      // Every step is as it was: its check and note kept, no rules, no answer, no photo.
      expect(
        db
          .prepare(
            "SELECT done, note, na, requires_photo, allow_na, answer_kind, unit, hint, answer, photo_id FROM checklist_items WHERE id = 's1'",
          )
          .get(),
      ).toEqual({
        done: 1,
        note: 'Both ends',
        na: 0,
        requires_photo: 0,
        allow_na: 0,
        answer_kind: 'none',
        unit: '',
        hint: '',
        answer: '',
        photo_id: null,
      });
      // The vocabularies and the bounds hold, and an N/A step is a resolved one.
      for (const sql of [
        "UPDATE checklist_items SET answer_kind = 'date' WHERE id = 's2'",
        "UPDATE checklist_items SET na = 2 WHERE id = 's2'",
        `UPDATE checklist_items SET unit = '${'u'.repeat(21)}' WHERE id = 's2'`,
        `INSERT INTO checklist_templates (id, name, steps, created_at, updated_at) VALUES ('t', 'Bad', '{}', '${NOW}', '${NOW}')`,
        `INSERT INTO checklist_templates (id, name, steps, created_at, updated_at) VALUES ('t', '', '[]', '${NOW}', '${NOW}')`,
      ]) {
        expect(() => {
          db.exec(sql);
        }).toThrow(/CHECK constraint failed/u);
      }
      expect(() => {
        db.exec("UPDATE checklist_items SET na = 1 WHERE id = 's2'");
      }).toThrow(/A step marked N\/A is a resolved step/u);
      db.exec("UPDATE checklist_items SET na = 1, done = 1 WHERE id = 's2'");
      // Names and seeded keys are one each, a name in any case.
      for (const sql of [
        `INSERT INTO checklist_templates (id, name, created_at, updated_at) VALUES ('t', 'HANDOVER', '${NOW}', '${NOW}')`,
        `INSERT INTO checklist_templates (id, key, name, created_at, updated_at) VALUES ('t', 'handover', 'Other', '${NOW}', '${NOW}')`,
      ]) {
        expect(() => {
          db.exec(sql);
        }).toThrow(/UNIQUE constraint failed/u);
      }
      // A step's photo lets go of the step when the photo row goes.
      db.exec(`
        INSERT INTO photos (id, node_type, node_id, r2_key, thumb_key, content_type, size_bytes, width, height, created_at)
          VALUES ('ph', 'property', 'p', 'k', 'tk', 'image/jpeg', 1, 1, 1, '${NOW}');
        UPDATE checklist_items SET photo_id = 'ph' WHERE id = 's1';
        DELETE FROM photos WHERE id = 'ph';
      `);
      expect(db.prepare("SELECT photo_id FROM checklist_items WHERE id = 's1'").get()).toEqual({
        photo_id: null,
      });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0095 (customer sign-off)', () => {
  const FILE = '0095_signoffs.sql';

  it('signs one checklist or one work order, one standing sign-off each, and goes with what it signs', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
          VALUES ('u', 'randy', 'pbkdf2-sha256$1$AA$AA', 'owner', 1, '${NOW}', '${NOW}');
        INSERT INTO checklists (id, property_id, name, created_at, updated_at)
          VALUES ('cl', 'p', 'Handover', '${NOW}', '${NOW}');
        INSERT INTO work_orders (id, property_id, title, created_at, updated_at)
          VALUES ('wo', 'p', 'Fit-out', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      db.exec(`
        INSERT INTO signoffs (id, checklist_id, signer_name, method, image_key, content_type, size_bytes, width, height, signed_at, user_id, username)
          VALUES ('s1', 'cl', 'Ana Ruiz', 'drawn', 'signatures/checklist/cl/s1.png', 'image/png', 10, 900, 300, '${NOW}', 'u', 'randy');
        INSERT INTO signoffs (id, work_order_id, signer_name, method, signed_at)
          VALUES ('s2', 'wo', 'Ben', 'typed', '${NOW}');
      `);
      // Shape: one subject, a method that matches its image, bounds, and a reason to re-open.
      for (const sql of [
        `INSERT INTO signoffs (id, checklist_id, work_order_id, signer_name, method, signed_at) VALUES ('x', 'cl', 'wo', 'A', 'typed', '${NOW}')`,
        `INSERT INTO signoffs (id, signer_name, method, signed_at) VALUES ('x', 'A', 'typed', '${NOW}')`,
        `INSERT INTO signoffs (id, work_order_id, signer_name, method, signed_at) VALUES ('x', 'wo', 'A', 'drawn', '${NOW}')`,
        `INSERT INTO signoffs (id, work_order_id, signer_name, method, image_key, content_type, signed_at) VALUES ('x', 'wo', 'A', 'typed', 'k', 'image/png', '${NOW}')`,
        `INSERT INTO signoffs (id, work_order_id, signer_name, method, signed_at) VALUES ('x', 'wo', '', 'typed', '${NOW}')`,
        `INSERT INTO signoffs (id, work_order_id, signer_name, method, signed_at) VALUES ('x', 'wo', 'A', 'stamped', '${NOW}')`,
        `UPDATE signoffs SET reopened_at = '${NOW}' WHERE id = 's2'`,
      ]) {
        expect(() => {
          db.exec(sql);
        }).toThrow(/CHECK constraint failed/u);
      }
      // One standing sign-off per record; a re-opened one makes room for the next.
      expect(() => {
        db.exec(
          `INSERT INTO signoffs (id, checklist_id, signer_name, method, signed_at) VALUES ('s3', 'cl', 'Again', 'typed', '${NOW}')`,
        );
      }).toThrow(/UNIQUE constraint failed/u);
      db.exec(
        `UPDATE signoffs SET reopened_at = '${NOW}', reopened_by = 'u', reopened_by_username = 'randy', reopen_reason = 'More work' WHERE id = 's1'`,
      );
      db.exec(
        `INSERT INTO signoffs (id, checklist_id, signer_name, method, signed_at) VALUES ('s3', 'cl', 'Again', 'typed', '${NOW}')`,
      );
      expect(count(db, "SELECT count(*) AS n FROM signoffs WHERE checklist_id = 'cl'")).toBe(2);
      // The capturing account can go; its name stays on the sign-off.
      db.exec("DELETE FROM users WHERE id = 'u'");
      expect(
        db.prepare("SELECT user_id, username, reopened_by FROM signoffs WHERE id = 's1'").get(),
      ).toEqual({ user_id: null, username: 'randy', reopened_by: null });
      // Deleting what was signed takes its sign-offs, and the property takes them all.
      db.exec("DELETE FROM work_orders WHERE id = 'wo'");
      expect(count(db, 'SELECT count(*) AS n FROM signoffs')).toBe(2);
      db.exec("DELETE FROM properties WHERE id = 'p'");
      expect(count(db, 'SELECT count(*) AS n FROM signoffs')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0099 (top-down U numbering)', () => {
  it('gives every rack bottom-up numbering, keeps its rows, and holds the vocabulary', () => {
    const db = migratedBefore('0099_rack_numbering.sql');
    try {
      seedSite(db);
      db.exec(
        `INSERT INTO racks (id, room_id, name, units, created_at, updated_at) VALUES ('k2', 'r', 'Rack 2', 42, '${NOW}', '${NOW}')`,
      );
      apply(db, '0099_rack_numbering.sql');
      // Every existing rack keeps its row and reads as it always did: from the bottom.
      expect(db.prepare('SELECT id, units, numbering FROM racks ORDER BY id').all()).toEqual([
        { id: 'k', units: null, numbering: 'bottom' },
        { id: 'k2', units: 42, numbering: 'bottom' },
      ]);
      // The choice is one of the two ends, nothing else.
      db.exec("UPDATE racks SET numbering = 'top' WHERE id = 'k2'");
      expect(db.prepare("SELECT numbering FROM racks WHERE id = 'k2'").get()).toEqual({
        numbering: 'top',
      });
      expect(() => {
        db.exec("UPDATE racks SET numbering = 'middle' WHERE id = 'k'");
      }).toThrow(/CHECK constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0100 (switch stacks)', () => {
  it('holds a stack and its ordered members, refuses a switch twice, and cascades', () => {
    const db = migratedBefore('0100_switch_stacks.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
          VALUES ('s1', 'p', 'k', 'switch', 'SW1', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
          VALUES ('s2', 'p', 'k', 'switch', 'SW2', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
          VALUES ('s3', 'p', 'k', 'switch', 'SW3', '${NOW}', '${NOW}');
      `);
      apply(db, '0100_switch_stacks.sql');
      const stack = db.prepare(
        `INSERT INTO switch_stacks (id, client_id, name, created_at, updated_at) VALUES (?, 'c', ?, '${NOW}', '${NOW}')`,
      );
      const member = db.prepare(
        'INSERT INTO switch_stack_members (stack_id, item_id, position, is_master) VALUES (?, ?, ?, ?)',
      );
      stack.run('st', 'Core stack');
      member.run('st', 's1', 1, 1);
      member.run('st', 's2', 2, 0);
      // The name is present and bounded; a position is 1..16; the master flag is 0 or 1.
      expect(() => stack.run('bad', '')).toThrow(/CHECK constraint failed/u);
      expect(() => stack.run('bad', 'x'.repeat(81))).toThrow(/CHECK constraint failed/u);
      expect(() => member.run('st', 's3', 0, 0)).toThrow(/CHECK constraint failed/u);
      expect(() => member.run('st', 's3', 17, 0)).toThrow(/CHECK constraint failed/u);
      expect(() => member.run('st', 's3', 3, 2)).toThrow(/CHECK constraint failed/u);
      // A position is held once in a stack, and a switch is in one stack.
      expect(() => member.run('st', 's3', 2, 0)).toThrow(/UNIQUE constraint failed/u);
      stack.run('st2', 'Edge stack');
      expect(() => member.run('st2', 's1', 1, 1)).toThrow(/UNIQUE constraint failed/u);
      // A member must be a real stack and a real switch.
      expect(() => member.run('nowhere', 's3', 1, 1)).toThrow(/FOREIGN KEY constraint failed/u);
      expect(() => member.run('st2', 'ghost', 1, 1)).toThrow(/FOREIGN KEY constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      // Deleting a switch takes its membership; deleting the stack takes the rest.
      db.exec("DELETE FROM items WHERE id = 's2'");
      expect(
        count(db, "SELECT count(*) AS n FROM switch_stack_members WHERE stack_id = 'st'"),
      ).toBe(1);
      db.exec("DELETE FROM switch_stacks WHERE id = 'st'");
      expect(count(db, 'SELECT count(*) AS n FROM switch_stack_members')).toBe(0);
      // Deleting the client takes its stacks.
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, 'SELECT count(*) AS n FROM switch_stacks')).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe('migration 0103 (article review dates, folders, drafts)', () => {
  it('keeps every article published and unfiled, bounds the new columns, and logs reviews', () => {
    const db = migratedBefore('0103_article_review_folders_drafts.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO users (id, username, password_hash, role, created_at, updated_at)
          VALUES ('u', 'nora', 'x', 'user', '${NOW}', '${NOW}');
        INSERT INTO articles (id, client_id, property_id, title, user_id, username, created_at, updated_at)
          VALUES ('a', 'c', 'p', 'Reboot order', 'u', 'nora', '${NOW}', '${NOW}');
      `);
      apply(db, '0103_article_review_folders_drafts.sql');
      // The article written before is published, in no folder, with no review date.
      expect(db.prepare('SELECT id, title, folder, review_by, draft FROM articles').all()).toEqual([
        { id: 'a', title: 'Reboot order', folder: '', review_by: null, draft: 0 },
      ]);
      // A folder is bounded and a draft is a flag.
      expect(() => {
        db.exec(`UPDATE articles SET folder = '${'f'.repeat(81)}' WHERE id = 'a'`);
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec("UPDATE articles SET draft = 2 WHERE id = 'a'");
      }).toThrow(/CHECK constraint failed/u);
      db.exec("UPDATE articles SET folder = 'Runbooks', review_by = '2026-12-31', draft = 1");
      const review = db.prepare(
        `INSERT INTO article_reviews (id, article_id, user_id, username, reviewed_at, next_review_by, note)
         VALUES (?, ?, ?, 'nora', '${NOW}', ?, ?)`,
      );
      review.run('r1', 'a', 'u', '2027-06-30', 'Read on site');
      expect(() => review.run('r2', 'ghost', 'u', null, '')).toThrow(
        /FOREIGN KEY constraint failed/u,
      );
      expect(() => review.run('r3', 'a', 'u', null, 'n'.repeat(501))).toThrow(
        /CHECK constraint failed/u,
      );
      // The reviewer's account going keeps the review, by name.
      db.exec("DELETE FROM users WHERE id = 'u'");
      expect(db.prepare('SELECT user_id, username FROM article_reviews').get()).toEqual({
        user_id: null,
        username: 'nora',
      });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      // A review goes with its article.
      db.exec("DELETE FROM articles WHERE id = 'a'");
      expect(count(db, 'SELECT count(*) AS n FROM article_reviews')).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe('migration 0104 (end of sale, end of support on the model)', () => {
  it('keeps every preset, undated, and takes a model’s two vendor dates', () => {
    const db = migratedBefore('0104_preset_lifecycle.sql');
    try {
      db.exec(`
        INSERT INTO item_presets (id, name, type, make, model, units, created_at, updated_at)
          VALUES ('ps', 'USW-24', 'switch', 'Ubiquiti', 'USW-24', 1, '${NOW}', '${NOW}');
      `);
      apply(db, '0104_preset_lifecycle.sql');
      // The preset recorded before keeps its row and has no dates yet.
      expect(
        db.prepare('SELECT id, name, units, sale_ends, support_ends FROM item_presets').all(),
      ).toEqual([{ id: 'ps', name: 'USW-24', units: 1, sale_ends: null, support_ends: null }]);
      db.exec(
        "UPDATE item_presets SET sale_ends = '2023-06-30', support_ends = '2024-06-30' WHERE id = 'ps'",
      );
      expect(db.prepare('SELECT sale_ends, support_ends FROM item_presets').get()).toEqual({
        sale_ends: '2023-06-30',
        support_ends: '2024-06-30',
      });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0101 (tester times, reveal subjects)', () => {
  it('keeps every reading and audit row, takes a time only on the reading’s own day, and indexes the history', () => {
    const db = migratedBefore('0101_tester_times_and_reveal_subjects.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO cable_drops (id, property_id, room_id, cable_id, label, created_at, updated_at)
          VALUES ('d', 'p', 'r', 'CBL-0001', 'D-01', '${NOW}', '${NOW}');
        INSERT INTO cable_readings (id, drop_id, tested_on, result, created_at)
          VALUES ('old', 'd', '2026-09-03', 'pass', '${NOW}');
        INSERT INTO audit_events (id, at, action, actor_username, detail)
          VALUES ('a', '${NOW}', 'vault_revealed', 'randy', 'Router (Network device)');
      `);
      apply(db, '0101_tester_times_and_reveal_subjects.sql');
      // What was there before reads as it did, with no time and no subject.
      expect(db.prepare('SELECT id, tested_on, tested_at FROM cable_readings').all()).toEqual([
        { id: 'old', tested_on: '2026-09-03', tested_at: null },
      ]);
      expect(db.prepare('SELECT id, detail, subject_id FROM audit_events').all()).toEqual([
        { id: 'a', detail: 'Router (Network device)', subject_id: null },
      ]);
      // A time is a local date and time, to the minute or the second, of the reading's day.
      const reading = db.prepare(
        `INSERT INTO cable_readings (id, drop_id, tested_on, tested_at, result, created_at)
         VALUES (?, 'd', ?, ?, 'pass', '${NOW}')`,
      );
      reading.run('minute', '2026-10-01', '2026-10-01T14:03');
      reading.run('second', '2026-10-01', '2026-10-01T14:03:15');
      expect(() => reading.run('other-day', '2026-10-02', '2026-10-01T14:03')).toThrow(
        /CHECK constraint failed/u,
      );
      expect(() => reading.run('no-day', null, '2026-10-01T14:03')).toThrow(
        /CHECK constraint failed/u,
      );
      expect(() => reading.run('words', '2026-10-01', '2026-10-01 at 2pm')).toThrow(
        /CHECK constraint failed/u,
      );
      expect(() => reading.run('zoned', '2026-10-01', '2026-10-01T14:03:15.000Z')).toThrow(
        /CHECK constraint failed/u,
      );
      expect(
        count(
          db,
          "SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_changes_action_node'",
        ),
      ).toBe(1);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0105 (a link end is unique per side; a run takes its link)', () => {
  it('keeps every link, holds one link per port and side, and takes a run’s link with the run', () => {
    const db = migratedBefore('0105_side_aware_link_ports.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO rooms (id, property_id, name, created_at, updated_at)
          VALUES ('r2', 'p', 'Reception', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
          VALUES ('pp', 'p', 'k', 'patch_panel', 'Panel', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
          VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at)
          VALUES ('ap', 'p', 'r2', 'access_point', 'AP', '${NOW}', '${NOW}');
        INSERT INTO cable_drops (id, room_id, label, created_at, updated_at)
          VALUES ('d', 'r2', 'D-01', '${NOW}', '${NOW}');
        INSERT INTO cable_drops (id, room_id, label, created_at, updated_at)
          VALUES ('d2', 'r2', 'D-02', '${NOW}', '${NOW}');
        INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium,
          termination, drop_id, label, link_status, created_at, updated_at)
          VALUES ('run', 'c', 'pp', 3, 'ap', NULL, 'cable', 'keystone', 'd', 'PP-3', 'planned', '${NOW}', '${NOW}');
      `);
      // Before: the front of the landed port cannot be patched with the panel on `a`.
      const patch = db.prepare(
        `INSERT INTO connections (id, client_id, a_item_id, a_port, a_position, b_item_id, b_port, medium,
           termination, drop_id, created_at, updated_at)
         VALUES (?, 'c', 'pp', ?, ?, 'sw', ?, 'cable', 'rj45', ?, '${NOW}', '${NOW}')`,
      );
      expect(() => patch.run('early', 3, null, 1, null)).toThrow(/UNIQUE constraint failed/u);
      apply(db, '0105_side_aware_link_ports.sql');

      // The link came across whole, with every index back.
      expect(
        db.prepare('SELECT id, a_port, drop_id, label, link_status, medium FROM connections').all(),
      ).toEqual([
        {
          id: 'run',
          a_port: 3,
          drop_id: 'd',
          label: 'PP-3',
          link_status: 'planned',
          medium: 'cable',
        },
      ]);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(indexNames(db, 'connections')).toEqual(CONNECTION_INDEXES);

      // The front of the landed port takes one patch cord, and only one.
      patch.run('front', 3, null, 1, null);
      expect(() => patch.run('front-again', 3, null, 2, null)).toThrow(/UNIQUE constraint failed/u);
      // The rear takes one run, and only one: a second run on the same port is refused.
      expect(() => patch.run('rear-again', 3, null, 3, 'd2')).toThrow(/UNIQUE constraint failed/u);
      // The b end keeps the same rule: front and rear of a port, once each.
      const toPanel = db.prepare(
        `INSERT INTO connections (id, client_id, a_item_id, a_port, b_item_id, b_port, medium,
           termination, drop_id, created_at, updated_at)
         VALUES (?, 'c', 'sw', ?, 'pp', 7, 'cable', 'rj45', ?, '${NOW}', '${NOW}')`,
      );
      toPanel.run('b-front', 4, null);
      toPanel.run('b-rear', 5, 'd2');
      expect(() => toPanel.run('b-front-again', 6, null)).toThrow(/UNIQUE constraint failed/u);
      // A leg of a breakout keeps its own slot on each side, as 0049 made it.
      patch.run('leg-1', 9, 1, 8, null);
      expect(() => patch.run('leg-1-again', 9, 1, 8, null)).toThrow(/UNIQUE constraint failed/u);

      // The run's key now cascades: its link goes with it rather than staying
      // as a second "front" link on a patched port.
      const dropKey = (
        db.prepare('PRAGMA foreign_key_list(connections)').all() as {
          from: string;
          on_delete: string;
        }[]
      ).find((key) => key.from === 'drop_id');
      expect(dropKey?.on_delete).toBe('CASCADE');
      // Reception goes, and D-02 with it. Its link joins two devices in the
      // closet rack, outside Reception: under SET NULL it would have stayed as
      // a second front link on Panel port 7, which the side-aware index
      // refuses, and the room's delete would have failed.
      db.exec("DELETE FROM rooms WHERE id = 'r2'");
      expect(
        (db.prepare('SELECT id FROM connections ORDER BY id').all() as { id: string }[]).map(
          (row) => row.id,
        ),
      ).toEqual(['b-front', 'front', 'leg-1']);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0102 (credential exchange)', () => {
  it('keeps every vault entry as the vault’s own, and closes a link with its login', () => {
    const db = migratedBefore('0102_credential_exchange.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at)
          VALUES ('nvr', 'p', 'k', 'nvr', 'NVR', '${NOW}', '${NOW}');
        INSERT INTO item_credentials (item_id, sealed, updated_at, updated_by)
          VALUES ('nvr', 'v1.a.b', '${NOW}', 'u');
        INSERT INTO client_credentials (id, client_id, label, category, username, sealed, updated_at)
          VALUES ('v1', 'c', 'ISP portal', 'isp', 'ops', 'v1.a.b', '${NOW}');
      `);
      apply(db, '0102_credential_exchange.sql');
      // The entry that was there is the vault's own; a review is only ever one of two words.
      expect(db.prepare("SELECT review FROM client_credentials WHERE id = 'v1'").get()).toEqual({
        review: 'accepted',
      });
      expect(() => {
        db.exec("UPDATE client_credentials SET review = 'pending' WHERE id = 'v1'");
      }).toThrow(/CHECK constraint failed/u);
      const link = db.prepare(
        `INSERT INTO secret_links (id, client_id, source_type, source_id, token_hash, prefix, created_at, expires_at)
         VALUES (?, 'c', ?, ?, ?, 'abc', '${NOW}', '${NOW}')`,
      );
      link.run('l1', 'vault', 'v1', 'h1');
      link.run('l2', 'item', 'nvr', 'h2');
      // A link reveals a vault entry or a device's login, and one hash is one link.
      expect(() => link.run('l3', 'property', 'p', 'h3')).toThrow(/CHECK constraint failed/u);
      expect(() => link.run('l4', 'vault', 'v1', 'h1')).toThrow(/UNIQUE constraint failed/u);
      const ask = db.prepare(
        `INSERT INTO credential_requests (id, client_id, label, category, state, vault_entry_id, requested_at)
         VALUES (?, 'c', 'Router admin', 'other', ?, ?, '${NOW}')`,
      );
      ask.run('q1', 'submitted', 'v1');
      expect(() => ask.run('q2', 'lost', null)).toThrow(/CHECK constraint failed/u);
      // Deleting the entry takes its link and leaves the request, pointing at nothing.
      db.exec("DELETE FROM client_credentials WHERE id = 'v1'");
      expect(count(db, "SELECT count(*) AS n FROM secret_links WHERE id = 'l1'")).toBe(0);
      expect(
        db.prepare("SELECT vault_entry_id FROM credential_requests WHERE id = 'q1'").get(),
      ).toEqual({ vault_entry_id: null });
      // Deleting the device takes its stored login on the cascade, and the link with it.
      expect(count(db, "SELECT count(*) AS n FROM secret_links WHERE id = 'l2'")).toBe(1);
      db.exec("DELETE FROM items WHERE id = 'nvr'");
      expect(count(db, 'SELECT count(*) AS n FROM secret_links')).toBe(0);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      // Deleting the client takes its requests.
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, 'SELECT count(*) AS n FROM credential_requests')).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe('migration 0106 (organizations and their members)', () => {
  const FILE = '0106_organizations.sql';
  const OTHER = 'org-b';

  /** A database at 0106 with an owner, an admin, a limited user, a portal account, and a session. */
  function seeded(): DatabaseSync {
    const db = migratedBefore(FILE);
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('owner', 'randy', 'h', 'owner', 1, '${NOW}', '${NOW}'),
               ('admin', 'ada', 'h', 'admin', 1, '${NOW}', '${NOW}');
      INSERT INTO users (id, username, password_hash, role, session_epoch, client_scope, portal, created_at, updated_at)
        VALUES ('limited', 'lim', 'h', 'user', 1, 'c', 0, '${NOW}', '${NOW}'),
               ('portal', 'cust', 'h', 'user', 1, 'c', 1, '${NOW}', '${NOW}');
      INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at)
        VALUES ('s', 'admin', '${NOW}', '${NOW}', '${NOW}');
    `);
    apply(db, FILE);
    return db;
  }

  it('makes the default organization and every account a member with the role, scope, and flag it had', () => {
    const db = seeded();
    try {
      expect(db.prepare('SELECT id, slug FROM organizations').all()).toEqual([
        { id: DEFAULT_ORGANIZATION_ID, slug: 'default' },
      ]);
      expect(
        db
          .prepare(
            'SELECT organization_id, user_id, role, client_scope, portal FROM memberships ORDER BY user_id',
          )
          .all(),
      ).toEqual([
        {
          organization_id: DEFAULT_ORGANIZATION_ID,
          user_id: 'admin',
          role: 'admin',
          client_scope: null,
          portal: 0,
        },
        {
          organization_id: DEFAULT_ORGANIZATION_ID,
          user_id: 'limited',
          role: 'user',
          client_scope: 'c',
          portal: 0,
        },
        {
          organization_id: DEFAULT_ORGANIZATION_ID,
          user_id: 'owner',
          role: 'owner',
          client_scope: null,
          portal: 0,
        },
        {
          organization_id: DEFAULT_ORGANIZATION_ID,
          user_id: 'portal',
          role: 'user',
          client_scope: 'c',
          portal: 1,
        },
      ]);
      // The session opens into the default organization.
      expect(db.prepare('SELECT organization_id FROM sessions').get()).toEqual({
        organization_id: DEFAULT_ORGANIZATION_ID,
      });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('holds one owner per organization, a portal member to a client, and a scoped client in place', () => {
    const db = seeded();
    try {
      db.exec(
        `INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('${OTHER}', 'B', 'b', '${NOW}', '${NOW}')`,
      );
      const join = db.prepare(
        `INSERT INTO memberships (organization_id, user_id, role, client_scope, portal, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '${NOW}', '${NOW}')`,
      );
      // A second owner of the default organization is refused; another
      // organization has its own.
      expect(() => join.run(OTHER, 'admin', 'owner', null, 0)).not.toThrow();
      expect(() => {
        db.exec(
          `UPDATE memberships SET role = 'owner' WHERE user_id = 'admin' AND organization_id = '${DEFAULT_ORGANIZATION_ID}'`,
        );
      }).toThrow(/UNIQUE constraint failed/u);
      expect(() => join.run(OTHER, 'owner', 'owner', null, 0)).toThrow(/UNIQUE constraint failed/u);
      // A portal member must be limited to a client.
      expect(() => join.run(OTHER, 'limited', 'user', null, 1)).toThrow(/limited to a client/u);
      // A client some member is limited to cannot be deleted: the delete would widen the account.
      db.exec("UPDATE users SET client_scope = NULL, portal = 0 WHERE id IN ('limited', 'portal')");
      expect(() => {
        db.exec("DELETE FROM clients WHERE id = 'c'");
      }).toThrow(/client is the scope of an account/u);
      // The username stays global: one person, one sign-in, in two
      // organizations.
      expect(count(db, "SELECT count(*) AS n FROM memberships WHERE user_id = 'admin'")).toBe(2);
    } finally {
      db.close();
    }
  });

  it('mirrors the default organization’s membership onto the users columns, and no other', () => {
    const db = seeded();
    try {
      db.exec(`
        INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('${OTHER}', 'B', 'b', '${NOW}', '${NOW}');
        UPDATE memberships SET role = 'admin' WHERE user_id = 'limited';
        UPDATE memberships SET client_scope = NULL WHERE user_id = 'limited';
        INSERT INTO memberships (organization_id, user_id, role, client_scope, portal, created_at, updated_at)
          VALUES ('${OTHER}', 'portal', 'owner', NULL, 0, '${NOW}', '${NOW}');
      `);
      expect(
        db
          .prepare(
            "SELECT role, client_scope, portal FROM users WHERE id IN ('limited', 'portal') ORDER BY id",
          )
          .all(),
      ).toEqual([
        { role: 'admin', client_scope: null, portal: 0 },
        // Owning another organization leaves the default organization's portal
        // sign-in as it was.
        { role: 'user', client_scope: 'c', portal: 1 },
      ]);
    } finally {
      db.close();
    }
  });

  it('opens a session only into an organization its account belongs to', () => {
    const db = seeded();
    try {
      db.exec(
        `INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('${OTHER}', 'B', 'b', '${NOW}', '${NOW}')`,
      );
      const open = db.prepare(
        `INSERT INTO sessions (id, user_id, organization_id, created_at, last_seen_at, expires_at)
         VALUES (?, 'owner', ?, '${NOW}', '${NOW}', '${NOW}')`,
      );
      open.run('s1', DEFAULT_ORGANIZATION_ID);
      expect(() => open.run('s2', OTHER)).toThrow(/organization its account belongs to/u);
      expect(() => open.run('s3', null)).toThrow(/organization its account belongs to/u);
      expect(() => {
        db.exec(`UPDATE sessions SET organization_id = '${OTHER}' WHERE id = 's1'`);
      }).toThrow(/organization its account belongs to/u);
      // The organization can be left: its sessions go with the membership's
      // organization.
      db.exec(`DELETE FROM organizations WHERE id = '${OTHER}'`);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0107 (an organization on every root)', () => {
  const FILE = '0107_organization_roots.sql';
  const OTHER = 'org-b';
  /** The tables 0107 adds the column to and fills, every row of each. */
  const FILLED = [
    'clients',
    'item_presets',
    'custom_types',
    'checklist_templates',
    'stock_places',
    'webhooks',
    'audit_events',
    'api_tokens',
    'idempotency_keys',
    'changes',
    'recycle_bin',
  ];

  /** A database at 0107 with a row in every table the migration touches. */
  function seeded(): DatabaseSync {
    const db = migratedBefore(FILE);
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('u', 'randy', 'h', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
        VALUES ('${DEFAULT_ORGANIZATION_ID}', 'u', 'owner', '${NOW}', '${NOW}');
      UPDATE naming_schemes SET separator = '-' WHERE id = 'account';
      UPDATE report_settings SET company = 'Acme IT' WHERE id = 'account';
      INSERT INTO item_presets (id, name, type, created_at, updated_at) VALUES ('pr', 'USW-24', 'switch', '${NOW}', '${NOW}');
      INSERT INTO custom_types (id, name, target, fields, created_at, updated_at) VALUES ('ct', 'License', 'record', '[]', '${NOW}', '${NOW}');
      INSERT INTO stock_places (id, name, kind, created_at, updated_at) VALUES ('sp', 'Van 1', 'van', '${NOW}', '${NOW}');
      INSERT INTO webhooks (id, url, sealed_secret, created_at, updated_at) VALUES ('wh', 'https://hooks.test/a', 'v1.a.b', '${NOW}', '${NOW}');
      INSERT INTO audit_events (id, at, action) VALUES ('ae', '${NOW}', 'login_failed');
      INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, scope, created_at) VALUES ('tk', 'u', 'ci', 'hash', 'pm_abc', 'read', '${NOW}');
      INSERT INTO idempotency_keys (key, user_id, method, path, state, status, response, created_at, expires_at)
        VALUES ('11111111-1111-4111-8111-111111111111', 'u', 'POST', '/api/clients', 'complete', 201, '{}', '${NOW}', '${NOW}');
      INSERT INTO login_attempts (id, ip, attempted_at, success, kind, subject) VALUES ('la-login', '1.2.3.4', '${NOW}', 0, 'login', 'randy'),
        ('la-pdf', '1.2.3.4', '${NOW}', 1, 'pdf', 'u');
      INSERT INTO changes (id, at, user_id, username, action, node_type, node_id, node_name, path_ids)
        VALUES ('ch', '${NOW}', 'u', 'randy', 'created', 'client', 'c', 'Client', '/c/');
      INSERT INTO recycle_bin (id, node_type, node_id, node_name, path, client_id, deleted_at, expires_at)
        VALUES ('bin', 'room', 'gone', 'Old room', '[]', 'c', '${NOW}', '${NOW}');
    `);
    const before = Object.fromEntries(
      [...FILLED, 'checklist_templates', 'login_attempts'].map((table) => [
        table,
        count(db, `SELECT count(*) AS n FROM ${table}`),
      ]),
    );
    apply(db, FILE);
    const after = Object.fromEntries(
      Object.keys(before).map((table) => [table, count(db, `SELECT count(*) AS n FROM ${table}`)]),
    );
    expect(after).toEqual(before);
    return db;
  }

  /** A second organization, with its own naming scheme and a client of its own. */
  function addOther(db: DatabaseSync): void {
    db.exec(`
      INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('${OTHER}', 'B', 'b', '${NOW}', '${NOW}');
      INSERT INTO organization_naming (organization_id, prefixes, created_at, updated_at)
        SELECT '${OTHER}', prefixes, '${NOW}', '${NOW}' FROM organization_naming WHERE organization_id = '${DEFAULT_ORGANIZATION_ID}';
      INSERT INTO clients (id, name, organization_id, created_at, updated_at) VALUES ('cb', 'B client', '${OTHER}', '${NOW}', '${NOW}');
    `);
  }

  it('files every existing row under the default organization and keeps the settings', () => {
    const db = seeded();
    try {
      const unfiled = FILLED.filter(
        (table) =>
          count(
            db,
            `SELECT count(*) AS n FROM ${table} WHERE organization_id IS NOT '${DEFAULT_ORGANIZATION_ID}'`,
          ) > 0,
      );
      expect(unfiled).toEqual([]);
      // A quota row is the organization's; a sign-in attempt belongs to none.
      expect(
        db.prepare('SELECT id, organization_id FROM login_attempts ORDER BY id').all(),
      ).toEqual([
        { id: 'la-login', organization_id: null },
        { id: 'la-pdf', organization_id: DEFAULT_ORGANIZATION_ID },
      ]);
      expect(
        db.prepare('SELECT organization_id, separator FROM organization_naming').all(),
      ).toEqual([{ organization_id: DEFAULT_ORGANIZATION_ID, separator: '-' }]);
      expect(
        db.prepare('SELECT organization_id, company FROM organization_report_settings').all(),
      ).toEqual([{ organization_id: DEFAULT_ORGANIZATION_ID, company: 'Acme IT' }]);
      const tables = (
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
          name: string;
        }[]
      ).map((row) => row.name);
      expect(
        tables.filter((name) => name === 'naming_schemes' || name === 'report_settings'),
      ).toEqual([]);
      // The client keeps its short ID, and the next one follows the
      // organization's scheme.
      db.exec(
        `INSERT INTO clients (id, name, organization_id, created_at, updated_at) VALUES ('c2', 'Two', '${DEFAULT_ORGANIZATION_ID}', '${NOW}', '${NOW}')`,
      );
      expect(
        db.prepare("SELECT id, identifier FROM clients WHERE id IN ('c', 'c2') ORDER BY id").all(),
      ).toEqual([
        { id: 'c', identifier: 'CL01' },
        // CL01 is not in the new scheme's series (CL-…), so the series starts again.
        { id: 'c2', identifier: 'CL-01' },
      ]);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('refuses a root without its organization, and a row that moves to another', () => {
    const db = seeded();
    try {
      addOther(db);
      for (const sql of [
        `INSERT INTO clients (id, name, created_at, updated_at) VALUES ('x', 'X', '${NOW}', '${NOW}')`,
        `INSERT INTO item_presets (id, name, type, created_at, updated_at) VALUES ('x', 'X', 'switch', '${NOW}', '${NOW}')`,
        `INSERT INTO custom_types (id, name, target, fields, created_at, updated_at) VALUES ('x', 'X', 'item', '[]', '${NOW}', '${NOW}')`,
        `INSERT INTO checklist_templates (id, name, created_at, updated_at) VALUES ('x', 'X', '${NOW}', '${NOW}')`,
        `INSERT INTO stock_places (id, name, kind, created_at, updated_at) VALUES ('x', 'X', 'van', '${NOW}', '${NOW}')`,
        `INSERT INTO webhooks (id, url, sealed_secret, created_at, updated_at) VALUES ('x', 'https://x.test', 'v1.a.b', '${NOW}', '${NOW}')`,
        `INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, scope, created_at) VALUES ('x', 'u', 'x', 'h2', 'pm_x', 'read', '${NOW}')`,
        `INSERT INTO idempotency_keys (key, user_id, method, path, state, status, response, created_at, expires_at) VALUES ('22222222-2222-4222-8222-222222222222', 'u', 'POST', '/x', 'complete', 201, '{}', '${NOW}', '${NOW}')`,
        `INSERT INTO login_attempts (id, ip, attempted_at, success, kind, subject) VALUES ('x', '1.2.3.4', '${NOW}', 1, 'pdf', 'u')`,
        `INSERT INTO changes (id, at, username, action, node_type, node_id, node_name, path_ids) VALUES ('x', '${NOW}', 'r', 'created', 'client', 'c', 'C', '/c/')`,
        `INSERT INTO recycle_bin (id, node_type, node_id, node_name, path, client_id, deleted_at, expires_at) VALUES ('x', 'room', 'g', 'G', '[]', 'c', '${NOW}', '${NOW}')`,
        `UPDATE clients SET organization_id = '${OTHER}' WHERE id = 'c'`,
        `UPDATE item_presets SET organization_id = '${OTHER}'`,
        `UPDATE webhooks SET organization_id = NULL`,
        `UPDATE changes SET organization_id = '${OTHER}'`,
        `UPDATE audit_events SET organization_id = '${OTHER}'`,
      ]) {
        expect(() => {
          db.exec(sql);
        }).toThrow(/organization/u);
      }
      // A token acts only in an organization its account belongs to.
      expect(() => {
        db.exec(
          `INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, scope, organization_id, created_at) VALUES ('y', 'u', 'y', 'h3', 'pm_y', 'read', '${OTHER}', '${NOW}')`,
        );
      }).toThrow(/organization its account belongs to/u);
      // A sign-in attempt and a platform event need no organization.
      db.exec(`
        INSERT INTO login_attempts (id, ip, attempted_at, success, kind, subject) VALUES ('ok', '1.2.3.4', '${NOW}', 0, 'login', 'nobody');
        INSERT INTO audit_events (id, at, action) VALUES ('platform', '${NOW}', 'login_failed');
      `);
    } finally {
      db.close();
    }
  });

  it('keeps names and short IDs unique per organization, and type names across the installation (recorded limit)', () => {
    const db = seeded();
    try {
      addOther(db);
      // The second organization's first client is its CL01 too.
      expect(db.prepare("SELECT identifier FROM clients WHERE id = 'cb'").get()).toEqual({
        identifier: 'CL01',
      });
      expect(() => {
        db.exec("UPDATE clients SET identifier = 'CL01' WHERE id = 'cb'");
      }).not.toThrow();
      db.exec(
        `INSERT INTO clients (id, name, organization_id, created_at, updated_at) VALUES ('cb2', 'B two', '${OTHER}', '${NOW}', '${NOW}')`,
      );
      expect(() => {
        db.exec("UPDATE clients SET identifier = 'CL01' WHERE id = 'cb2'");
      }).toThrow('PM_IDENTIFIER_TAKEN');
      // The same preset, template key and name in two organizations; twice in
      // one is refused.
      const preset = db.prepare(
        `INSERT INTO item_presets (id, name, type, organization_id, created_at, updated_at) VALUES (?, ?, 'switch', ?, '${NOW}', '${NOW}')`,
      );
      preset.run('pb', 'usw-24', OTHER);
      expect(() => preset.run('pb2', 'USW-24', OTHER)).toThrow(/UNIQUE constraint failed/u);
      const template = db.prepare(
        `INSERT INTO checklist_templates (id, key, name, organization_id, created_at, updated_at) VALUES (?, ?, ?, ?, '${NOW}', '${NOW}')`,
      );
      template.run('t1', 'walkthrough', 'Walkthrough', DEFAULT_ORGANIZATION_ID);
      template.run('t2', 'walkthrough', 'Walkthrough', OTHER);
      expect(() => template.run('t3', 'walkthrough', 'Other name', OTHER)).toThrow(
        /UNIQUE constraint failed/u,
      );
      expect(() => template.run('t4', '', 'WALKTHROUGH', OTHER)).toThrow(
        /UNIQUE constraint failed/u,
      );
      // Custom type names: the inline UNIQUE of 0052 still holds across
      // organizations.
      expect(() => {
        db.exec(
          `INSERT INTO custom_types (id, name, target, fields, organization_id, created_at, updated_at) VALUES ('ctb', 'license', 'record', '[]', '${OTHER}', '${NOW}', '${NOW}')`,
        );
      }).toThrow(/UNIQUE constraint failed/u);
    } finally {
      db.close();
    }
  });

  it('keeps a property, a scope, a stock place, and a type inside their organization', () => {
    const db = seeded();
    try {
      addOther(db);
      db.exec(`
        INSERT INTO stock_places (id, name, kind, organization_id, created_at, updated_at) VALUES ('spb', 'B van', 'van', '${OTHER}', '${NOW}', '${NOW}');
        INSERT INTO custom_types (id, name, target, fields, organization_id, created_at, updated_at) VALUES ('ctb', 'B type', 'record', '[]', '${OTHER}', '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at) VALUES ('sw', 'p', 'k', 'switch', 'Core', '${NOW}', '${NOW}');
      `);
      for (const sql of [
        "UPDATE properties SET client_id = 'cb' WHERE id = 'p'",
        "UPDATE memberships SET client_scope = 'cb' WHERE user_id = 'u'",
        "UPDATE items SET stock_place_id = 'spb' WHERE id = 'sw'",
        `INSERT INTO records (id, client_id, kind, custom_type_id, name, expires_on, created_at, updated_at) VALUES ('r1', 'c', 'other', 'ctb', 'R', '', '${NOW}', '${NOW}')`,
      ]) {
        expect(() => {
          db.exec(sql);
        }).toThrow(/organization/u);
      }
      // Within one organization each is still allowed.
      db.exec(`
        INSERT INTO clients (id, name, organization_id, created_at, updated_at) VALUES ('c3', 'Three', '${DEFAULT_ORGANIZATION_ID}', '${NOW}', '${NOW}');
        UPDATE properties SET client_id = 'c3' WHERE id = 'p';
        UPDATE items SET stock_place_id = 'sp' WHERE id = 'sw';
        INSERT INTO records (id, client_id, kind, custom_type_id, name, expires_on, created_at, updated_at) VALUES ('r2', 'c', 'other', 'ct', 'R', '', '${NOW}', '${NOW}');
      `);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0108 (who a person is)', () => {
  const FILE = '0108_identity.sql';

  /** A database at 0108 with accounts whose addresses are unique, shared, blank, and not an address. */
  function seeded(): DatabaseSync {
    const db = migratedBefore(FILE);
    const add = db.prepare(
      `INSERT INTO users (id, username, email, password_hash, role, session_epoch, created_at, updated_at)
       VALUES (?, ?, ?, 'h', ?, 1, '${NOW}', '${NOW}')`,
    );
    const join = db.prepare(
      `INSERT INTO memberships (organization_id, user_id, role, created_at, updated_at)
       VALUES ('${DEFAULT_ORGANIZATION_ID}', ?, ?, '${NOW}', '${NOW}')`,
    );
    for (const [id, username, email, role] of [
      ['owner', 'randy', '  Randy@Example.COM ', 'owner'],
      ['ana', 'ana', 'shared@example.com', 'user'],
      ['bo', 'bo', 'SHARED@example.com', 'user'],
      ['blank', 'blank', '', 'user'],
      ['odd', 'odd', 'not an address', 'user'],
    ] as const) {
      add.run(id, username, email, role);
      join.run(id, role);
    }
    apply(db, FILE);
    return db;
  }

  it('claims every unique address, case-folded and unverified, and leaves a shared one unclaimed', () => {
    const db = seeded();
    try {
      expect(
        db.prepare('SELECT user_id, email, verified_at FROM user_emails ORDER BY user_id').all(),
      ).toEqual([{ user_id: 'owner', email: 'randy@example.com', verified_at: null }]);
      // Nothing on `users` moved: the shared address stays where a reset finds it.
      expect(
        db.prepare("SELECT email FROM users WHERE id IN ('ana', 'bo') ORDER BY id").all(),
      ).toEqual([{ email: 'shared@example.com' }, { email: 'SHARED@example.com' }]);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('holds one account per address and one address per account, in one case', () => {
    const db = seeded();
    try {
      const claim = db.prepare(
        `INSERT INTO user_emails (user_id, email, created_at, updated_at) VALUES (?, ?, '${NOW}', '${NOW}')`,
      );
      expect(() => claim.run('ana', 'randy@example.com')).toThrow(/UNIQUE constraint failed/u);
      expect(() => claim.run('ana', 'Mixed@Example.com')).toThrow(/CHECK constraint failed/u);
      expect(() => claim.run('owner', 'second@example.com')).toThrow(/UNIQUE constraint failed/u);
      expect(() => claim.run('ana', 'ana@example.com')).not.toThrow();
      // An account's claim, links, and identities go with it.
      db.exec(`
        INSERT INTO user_identities (provider, subject, user_id, email, created_at) VALUES ('google', 'g-1', 'ana', 'ana@example.com', '${NOW}');
        DELETE FROM users WHERE id = 'ana';
      `);
      expect(count(db, "SELECT count(*) AS n FROM user_emails WHERE user_id = 'ana'")).toBe(0);
      expect(count(db, 'SELECT count(*) AS n FROM user_identities')).toBe(0);
    } finally {
      db.close();
    }
  });

  it('links one subject of a provider to one account, and one sign-in of a provider per account', () => {
    const db = seeded();
    try {
      const link = db.prepare(
        `INSERT INTO user_identities (provider, subject, user_id, created_at) VALUES (?, ?, ?, '${NOW}')`,
      );
      link.run('google', 'g-1', 'owner');
      expect(() => link.run('google', 'g-1', 'ana')).toThrow(/UNIQUE constraint failed/u);
      expect(() => link.run('google', 'g-2', 'owner')).toThrow(/UNIQUE constraint failed/u);
      expect(() => link.run('microsoft', 't:o', 'owner')).not.toThrow();
      expect(() => link.run('github', 'x', 'ana')).toThrow(/CHECK constraint failed/u);
    } finally {
      db.close();
    }
  });

  it('keeps a sign-up link apart from an address link, and lets sign-up and link throttles stand without an organization', () => {
    const db = seeded();
    try {
      const verification = db.prepare(
        `INSERT INTO email_verifications (id, token_hash, email, user_id, password_hash, organization_name, expires_at, created_at)
         VALUES (?, ?, 'new@example.com', ?, ?, ?, '${NOW}', '${NOW}')`,
      );
      expect(() => verification.run('v1', 'h1', null, 'pw', 'Harbor IT')).not.toThrow();
      expect(() => verification.run('v2', 'h2', 'owner', null, null)).not.toThrow();
      expect(() => verification.run('v3', 'h3', null, 'pw', null)).toThrow(
        /CHECK constraint failed/u,
      );
      expect(() => verification.run('v4', 'h4', 'owner', 'pw', 'Harbor IT')).toThrow(
        /CHECK constraint failed/u,
      );
      const attempt = db.prepare(
        `INSERT INTO login_attempts (id, ip, attempted_at, success, kind, subject) VALUES (?, '1.2.3.4', '${NOW}', 1, ?, '')`,
      );
      expect(() => attempt.run('a1', 'signup')).not.toThrow();
      expect(() => attempt.run('a2', 'email_token')).not.toThrow();
      expect(() => attempt.run('a3', 'account_mail')).toThrow(/belongs to an organization/u);
    } finally {
      db.close();
    }
  });
});

/** The statement that adds an invitation (0109), for the migration tests below. */
function inviteStatement(db: DatabaseSync): StatementSync {
  return db.prepare(
    `INSERT INTO invitations (id, organization_id, email, role, client_scope, token_hash, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '${NOW}', '${NOW}', '${NOW}')`,
  );
}

describe('migration 0109 (invitations and the plan)', () => {
  const FILE = '0109_invitations_and_plans.sql';
  const OTHER = 'org-b';

  function seeded(): DatabaseSync {
    const db = migratedBefore(FILE);
    seedSite(db);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('owner', 'randy', 'h', 'owner', 1, '${NOW}', '${NOW}');
      INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('${OTHER}', 'B', 'b', '${NOW}', '${NOW}');
      INSERT INTO organization_naming (organization_id, prefixes, created_at, updated_at)
        SELECT '${OTHER}', prefixes, '${NOW}', '${NOW}' FROM organization_naming WHERE organization_id = '${DEFAULT_ORGANIZATION_ID}';
      INSERT INTO clients (id, name, organization_id, created_at, updated_at) VALUES ('cb', 'B client', '${OTHER}', '${NOW}', '${NOW}');
    `);
    apply(db, FILE);
    return db;
  }

  it('gives the installation’s organization no tier, no trial, and no trust of a provider’s second factor', () => {
    const db = seeded();
    try {
      expect(
        db
          .prepare(
            'SELECT plan_tier, trial_ends_at, trust_provider_mfa FROM organizations WHERE id = ?',
          )
          .get(DEFAULT_ORGANIZATION_ID),
      ).toEqual({ plan_tier: null, trial_ends_at: null, trust_provider_mfa: 0 });
      expect(() => {
        db.exec(`UPDATE organizations SET plan_tier = 'enterprise' WHERE id = '${OTHER}'`);
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec(`UPDATE organizations SET plan_tier = 'pro' WHERE id = '${OTHER}'`);
      }).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('limits an invitation to a client of its own organization, and a client’s to one at all', () => {
    const db = seeded();
    try {
      const add = inviteStatement(db);
      expect(() =>
        add.run('i1', DEFAULT_ORGANIZATION_ID, 'a@example.com', 'client', 'c', 'h1'),
      ).not.toThrow();
      expect(() =>
        add.run('i2', DEFAULT_ORGANIZATION_ID, 'b@example.com', 'user', 'cb', 'h2'),
      ).toThrow(/client of its own organization/u);
      expect(() =>
        add.run('i3', DEFAULT_ORGANIZATION_ID, 'c@example.com', 'client', null, 'h3'),
      ).toThrow(/CHECK constraint failed/u);
      expect(() =>
        add.run('i4', DEFAULT_ORGANIZATION_ID, 'd@example.com', 'owner', null, 'h4'),
      ).toThrow(/CHECK constraint failed/u);
      // Removing the client takes the invitation limited to it: it never turns into an unlimited one.
      db.exec("DELETE FROM clients WHERE id = 'c'");
      expect(count(db, "SELECT count(*) AS n FROM invitations WHERE id = 'i1'")).toBe(0);
    } finally {
      db.close();
    }
  });

  it('holds one open invitation per address and organization', () => {
    const db = seeded();
    try {
      const add = inviteStatement(db);
      add.run('i1', DEFAULT_ORGANIZATION_ID, 'a@example.com', 'user', null, 'h1');
      expect(() =>
        add.run('i2', DEFAULT_ORGANIZATION_ID, 'a@example.com', 'admin', null, 'h2'),
      ).toThrow(/UNIQUE constraint failed/u);
      expect(() => add.run('i3', OTHER, 'a@example.com', 'user', null, 'h3')).not.toThrow();
      db.exec(`UPDATE invitations SET revoked_at = '${NOW}' WHERE id = 'i1'`);
      expect(() =>
        add.run('i4', DEFAULT_ORGANIZATION_ID, 'a@example.com', 'user', null, 'h4'),
      ).not.toThrow();
    } finally {
      db.close();
    }
  });
});

describe('migration 0110 (the subscription and the Stripe events)', () => {
  const FILE = '0110_billing.sql';
  const OTHER = 'org-b';
  const THIRD = 'org-c';

  function seeded(): DatabaseSync {
    const db = migratedBefore(FILE);
    db.exec(`
      INSERT INTO organizations (id, name, slug, plan_tier, trial_ends_at, created_at, updated_at)
        VALUES ('${OTHER}', 'B', 'b', 'pro', '${NOW}', '${NOW}', '${NOW}');
      INSERT INTO organizations (id, name, slug, plan_tier, created_at, updated_at)
        VALUES ('${THIRD}', 'C', 'c', 'starter', '${NOW}', '${NOW}');
    `);
    apply(db, FILE);
    return db;
  }

  it('keeps every organization unsubscribed and its tier, and bounds the new columns', () => {
    const db = seeded();
    try {
      expect(
        db
          .prepare(
            `SELECT plan_tier, trial_ends_at, stripe_customer_id, stripe_subscription_id, subscription_status,
               subscription_interval, paid_seats, current_period_end, cancel_at_period_end, grace_ends_at,
               subscription_ended_at, billing_synced_at FROM organizations WHERE id = ?`,
          )
          .get(OTHER),
      ).toEqual({
        plan_tier: 'pro',
        trial_ends_at: NOW,
        stripe_customer_id: null,
        stripe_subscription_id: null,
        subscription_status: null,
        subscription_interval: null,
        paid_seats: null,
        current_period_end: null,
        cancel_at_period_end: 0,
        grace_ends_at: null,
        subscription_ended_at: null,
        billing_synced_at: 0,
      });
      for (const change of [
        "subscription_status = 'lapsed'",
        "subscription_interval = 'week'",
        'paid_seats = -1',
        'cancel_at_period_end = 2',
        'billing_synced_at = -1',
      ]) {
        expect(() => {
          db.exec(`UPDATE organizations SET ${change} WHERE id = '${OTHER}'`);
        }).toThrow(/CHECK constraint failed/u);
      }
      expect(() => {
        db.exec(
          `UPDATE organizations SET subscription_status = 'past_due', subscription_interval = 'year', paid_seats = 4 WHERE id = '${OTHER}'`,
        );
      }).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('names each Stripe customer and subscription for one organization at most', () => {
    const db = seeded();
    try {
      db.exec(
        `UPDATE organizations SET stripe_customer_id = 'cus_1', stripe_subscription_id = 'sub_1' WHERE id = '${OTHER}'`,
      );
      expect(() => {
        db.exec(`UPDATE organizations SET stripe_customer_id = 'cus_1' WHERE id = '${THIRD}'`);
      }).toThrow(/UNIQUE constraint failed/u);
      expect(() => {
        db.exec(`UPDATE organizations SET stripe_subscription_id = 'sub_1' WHERE id = '${THIRD}'`);
      }).toThrow(/UNIQUE constraint failed/u);
      expect(() => {
        db.exec(
          `UPDATE organizations SET stripe_customer_id = 'cus_2', stripe_subscription_id = 'sub_2' WHERE id = '${THIRD}'`,
        );
      }).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('never bills the installation’s own organization', () => {
    const db = seeded();
    try {
      for (const change of [
        "stripe_customer_id = 'cus_own'",
        "stripe_subscription_id = 'sub_own'",
        "plan_tier = 'business'",
      ]) {
        expect(() => {
          db.exec(`UPDATE organizations SET ${change} WHERE id = '${DEFAULT_ORGANIZATION_ID}'`);
        }).toThrow(/never billed/u);
      }
      expect(() => {
        db.exec(
          `UPDATE organizations SET trust_provider_mfa = 1 WHERE id = '${DEFAULT_ORGANIZATION_ID}'`,
        );
      }).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('records an event id once, with what became of it, and keeps it when its organization goes', () => {
    const db = seeded();
    try {
      const record = db.prepare(
        `INSERT INTO stripe_events (id, type, created, organization_id, outcome, received_at) VALUES (?, ?, ?, ?, ?, '${NOW}')`,
      );
      record.run('evt_1', 'customer.subscription.updated', 1, THIRD, 'applied');
      expect(() => record.run('evt_1', 'invoice.paid', 2, THIRD, 'applied')).toThrow(
        /UNIQUE constraint failed/u,
      );
      expect(() => record.run('evt_2', 'invoice.paid', 2, THIRD, 'replayed')).toThrow(
        /CHECK constraint failed/u,
      );
      db.exec(`DELETE FROM organizations WHERE id = '${THIRD}'`);
      expect(
        db.prepare("SELECT organization_id, outcome FROM stripe_events WHERE id = 'evt_1'").get(),
      ).toEqual({ organization_id: null, outcome: 'applied' });
    } finally {
      db.close();
    }
  });
});

describe('migration 0111 (the packaging: the Free plan, field seats, the trial extension)', () => {
  const FILE = '0111_packaging.sql';
  const OTHER = 'org-b';

  function seeded(): DatabaseSync {
    const db = migratedBefore(FILE);
    db.exec(`
      INSERT INTO users (id, username, password_hash, role, session_epoch, created_at, updated_at)
        VALUES ('owner', 'randy', 'h', 'owner', 1, '${NOW}', '${NOW}'),
               ('tech', 'tech', 'h', 'user', 1, '${NOW}', '${NOW}');
      INSERT INTO organizations (id, name, slug, plan_tier, trial_ends_at, created_at, updated_at)
        VALUES ('${OTHER}', 'B', 'b', 'pro', '${NOW}', '${NOW}', '${NOW}');
      INSERT INTO memberships (organization_id, user_id, role, client_scope, portal, invited_by, created_at, updated_at)
        VALUES ('${OTHER}', 'owner', 'owner', NULL, 0, NULL, '${NOW}', '${NOW}'),
               ('${OTHER}', 'tech', 'user', NULL, 0, NULL, '${NOW}', '${NOW}');
      INSERT INTO organization_naming (organization_id, prefixes, created_at, updated_at)
        SELECT '${OTHER}', prefixes, '${NOW}', '${NOW}' FROM organization_naming WHERE organization_id = '${DEFAULT_ORGANIZATION_ID}';
      INSERT INTO clients (id, name, organization_id, created_at, updated_at) VALUES ('cb', 'B client', '${OTHER}', '${NOW}', '${NOW}');
    `);
    apply(db, FILE);
    return db;
  }

  it('keeps every organization’s tier through the column swap, and takes the Free tier', () => {
    const db = seeded();
    try {
      expect(
        db
          .prepare(
            'SELECT plan_tier, trial_ends_at, trial_extended_at, paid_field_seats, subscriber_number FROM organizations WHERE id = ?',
          )
          .get(OTHER),
      ).toEqual({
        plan_tier: 'pro',
        trial_ends_at: NOW,
        trial_extended_at: null,
        paid_field_seats: null,
        subscriber_number: null,
      });
      expect(
        db.prepare('SELECT plan_tier FROM organizations WHERE id = ?').get(DEFAULT_ORGANIZATION_ID),
      ).toEqual({ plan_tier: null });
      expect(() => {
        db.exec(`UPDATE organizations SET plan_tier = 'free' WHERE id = '${OTHER}'`);
      }).not.toThrow();
      for (const change of [
        "plan_tier = 'enterprise'",
        'paid_field_seats = -1',
        'subscriber_number = 0',
      ]) {
        expect(() => {
          db.exec(`UPDATE organizations SET ${change} WHERE id = '${OTHER}'`);
        }).toThrow(/CHECK constraint failed/u);
      }
    } finally {
      db.close();
    }
  });

  it('still never bills the installation’s own organization, the Free tier included', () => {
    const db = seeded();
    try {
      for (const change of ["plan_tier = 'free'", "stripe_customer_id = 'cus_own'"]) {
        expect(() => {
          db.exec(`UPDATE organizations SET ${change} WHERE id = '${DEFAULT_ORGANIZATION_ID}'`);
        }).toThrow(/never billed/u);
      }
    } finally {
      db.close();
    }
  });

  it('gives each subscriber number to one organization at most', () => {
    const db = seeded();
    try {
      db.exec(`UPDATE organizations SET subscriber_number = 1 WHERE id = '${OTHER}'`);
      db.exec(`
        INSERT INTO organizations (id, name, slug, plan_tier, created_at, updated_at)
          VALUES ('org-c', 'C', 'c', 'starter', '${NOW}', '${NOW}');
      `);
      expect(() => {
        db.exec(`UPDATE organizations SET subscriber_number = 1 WHERE id = 'org-c'`);
      }).toThrow(/UNIQUE constraint failed/u);
      expect(() => {
        db.exec(`UPDATE organizations SET subscriber_number = 2 WHERE id = 'org-c'`);
      }).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('makes a field seat the user role, never a portal sign-in, and lets only a field seat carry the reveal grant', () => {
    const db = seeded();
    try {
      expect(
        db
          .prepare(
            'SELECT field, reveal_granted FROM memberships WHERE organization_id = ? AND user_id = ?',
          )
          .get(OTHER, 'tech'),
      ).toEqual({ field: 0, reveal_granted: 0 });
      const set = (change: string, user = 'tech'): void => {
        db.exec(
          `UPDATE memberships SET ${change} WHERE organization_id = '${OTHER}' AND user_id = '${user}'`,
        );
      };
      expect(() => {
        set('reveal_granted = 1');
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        set('field = 1', 'owner');
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        set('field = 1');
      }).not.toThrow();
      expect(() => {
        set('reveal_granted = 1');
      }).not.toThrow();
      // A field seat cannot be made an admin or a portal sign-in while it is one.
      expect(() => {
        set("role = 'admin'");
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        set("portal = 1, client_scope = 'cb'");
      }).toThrow(/CHECK constraint failed/u);
      // Taking the seat off takes the grant with it, in the same write.
      expect(() => {
        set('field = 0, reveal_granted = 0');
      }).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('lets an invitation choose a field seat only as the user role', () => {
    const db = seeded();
    try {
      const add = db.prepare(
        `INSERT INTO invitations (id, organization_id, email, role, field, client_scope, token_hash, expires_at, created_at, updated_at)
         VALUES (?, '${OTHER}', ?, ?, ?, NULL, ?, '${NOW}', '${NOW}', '${NOW}')`,
      );
      expect(() => add.run('i1', 'a@example.com', 'user', 1, 'h1')).not.toThrow();
      expect(() => add.run('i2', 'b@example.com', 'admin', 1, 'h2')).toThrow(
        /CHECK constraint failed/u,
      );
      expect(() => add.run('i3', 'c@example.com', 'user', 2, 'h3')).toThrow(
        /CHECK constraint failed/u,
      );
      expect(db.prepare("SELECT field FROM invitations WHERE id = 'i1'").get()).toEqual({
        field: 1,
      });
    } finally {
      db.close();
    }
  });

  it('keeps a sign-up’s chosen plan on its link, and on no other kind of link', () => {
    const db = seeded();
    try {
      const add = db.prepare(
        `INSERT INTO email_verifications (id, token_hash, email, user_id, password_hash, organization_name, display_name, signup_plan, expires_at, created_at)
         VALUES (?, ?, 'a@example.com', ?, ?, ?, '', ?, '${NOW}', '${NOW}')`,
      );
      expect(() => add.run('v1', 'h1', null, 'hash', 'Org', 'free')).not.toThrow();
      expect(() => add.run('v2', 'h2', null, 'hash', 'Org', null)).not.toThrow();
      expect(() => add.run('v3', 'h3', null, 'hash', 'Org', 'gold')).toThrow(
        /CHECK constraint failed/u,
      );
      expect(() => add.run('v4', 'h4', 'tech', null, null, 'trial')).toThrow(
        /CHECK constraint failed/u,
      );
    } finally {
      db.close();
    }
  });
});

describe('migration 0120 (the import review queue)', () => {
  it('holds a batch and its rows to their vocabulary, keeps a ref once, and cascades', () => {
    const db = migratedBefore('0120_import_review.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO users (id, username, password_hash, role, created_at, updated_at)
          VALUES ('u', 'nora', 'x', 'user', '${NOW}', '${NOW}');
      `);
      apply(db, '0120_import_review.sql');
      const batch = db.prepare(
        `INSERT INTO import_batches (id, client_id, property_id, source, file_name, as_of, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'scan.csv', ?, 'u', '${NOW}', '${NOW}')`,
      );
      batch.run('b1', 'c', 'p', 'fing', '2026-11-01');
      // An account-wide migration has no client; a property import always has one.
      batch.run('b2', null, null, 'itglue-export', '2026-10-31');
      const refused = (run: () => unknown, why: RegExp) => {
        expect(run).toThrow(why);
      };
      const check = /CHECK constraint failed/u;
      refused(() => batch.run('bad', null, 'p', 'fing', '2026-11-01'), check);
      // The importer is an id of lower-case words, and the day is a day.
      refused(() => batch.run('bad', 'c', null, 'Fing Scan', '2026-11-01'), check);
      refused(() => batch.run('bad', 'c', null, '', '2026-11-01'), check);
      refused(() => batch.run('bad', 'c', null, 'fing', 'yesterday'), check);
      const row = db.prepare(
        `INSERT INTO import_rows (id, batch_id, position, ref, kind, action, state, target_id, label, changes, sealed, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Row', ?, ?, ?)`,
      );
      const none = (id: string, position: number, values: readonly (string | null)[]) =>
        row.run(id, 'b1', position, ...values);
      none('r1', 0, ['mac:1', 'item', 'create', 'pending', 'i1', '[]', null, null]);
      none('r2', 1, ['', 'item', 'change', 'pending', 'i2', '[{"key":"name"}]', null, null]);
      none('r3', 2, ['', 'item', 'same', 'none', 'i3', '[]', null, null]);
      none('r4', 3, ['', 'item', 'skip', 'none', '', '[]', null, null]);
      none('r5', 4, ['', 'vault', 'change', 'accepted', 'v1', '[]', 'v1.a.b', NOW]);
      // A position and a ref are each held once in a batch; a blank ref may repeat.
      const unique = /UNIQUE constraint failed/u;
      refused(() => none('x', 0, ['', 'item', 'skip', 'none', '', '[]', null, null]), unique);
      refused(() => none('x', 9, ['mac:1', 'item', 'skip', 'none', '', '[]', null, null]), unique);
      row.run('r6', 'b2', 0, 'mac:1', 'client', 'create', 'pending', 'c2', '[]', null, null);
      // A kind and an action are each one of their words.
      refused(
        () => none('x', 9, ['', 'printer', 'create', 'pending', 'i9', '[]', null, null]),
        check,
      );
      refused(() => none('x', 9, ['', 'item', 'merge', 'pending', 'i9', '[]', null, null]), check);
      // A create waits for a decision; a same never does; a decision has its moment.
      refused(() => none('x', 9, ['', 'item', 'create', 'none', 'i9', '[]', null, null]), check);
      refused(() => none('x', 9, ['', 'item', 'same', 'pending', 'i9', '[]', null, null]), check);
      refused(
        () => none('x', 9, ['', 'item', 'create', 'accepted', 'i9', '[]', null, null]),
        check,
      );
      refused(() => none('x', 9, ['', 'item', 'create', 'pending', 'i9', '[]', null, NOW]), check);
      // Only a skip has no record, and a skip always has none.
      refused(() => none('x', 9, ['', 'item', 'create', 'pending', '', '[]', null, null]), check);
      refused(() => none('x', 9, ['', 'item', 'skip', 'none', 'i9', '[]', null, null]), check);
      // Differences belong to a change, a sealed value to a vault entry, and changes are a list.
      refused(
        () => none('x', 9, ['', 'item', 'create', 'pending', 'i9', '[{"key":"a"}]', null, null]),
        check,
      );
      refused(
        () => none('x', 9, ['', 'item', 'change', 'pending', 'i9', '[]', 'v1.a.b', null]),
        check,
      );
      refused(
        () => none('x', 9, ['', 'item', 'change', 'pending', 'i9', '{"key":"a"}', null, null]),
        check,
      );
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      // The account that started it may go; its name stays on the batch.
      db.exec("UPDATE import_batches SET created_by_name = 'Nora' WHERE id = 'b1'");
      db.exec("DELETE FROM users WHERE id = 'u'");
      expect(
        db.prepare("SELECT created_by, created_by_name FROM import_batches WHERE id = 'b1'").get(),
      ).toEqual({ created_by: null, created_by_name: 'Nora' });
      // Removing the property takes its batch and the batch's rows; the account-wide one stays.
      db.exec("DELETE FROM properties WHERE id = 'p'");
      expect(count(db, "SELECT count(*) AS n FROM import_rows WHERE batch_id = 'b1'")).toBe(0);
      expect(count(db, 'SELECT count(*) AS n FROM import_batches')).toBe(1);
      db.exec("DELETE FROM import_batches WHERE id = 'b2'");
      expect(count(db, 'SELECT count(*) AS n FROM import_rows')).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe('migration 0130 (work-order close reason)', () => {
  it('defaults existing work orders to blank close_reason and enforces the 500-character bound', () => {
    const db = migratedBefore('0130_work_order_close_reason.sql');
    try {
      seedSite(db);
      db.exec(
        `INSERT INTO work_orders (id, property_id, title, username, created_at, updated_at)
         VALUES ('wo1', 'p', 'Fit-out', 'randy', '${NOW}', '${NOW}')`,
      );
      apply(db, '0130_work_order_close_reason.sql');
      expect(db.prepare("SELECT close_reason FROM work_orders WHERE id = 'wo1'").get()).toEqual({
        close_reason: '',
      });
      db.exec(`UPDATE work_orders SET close_reason = '${'r'.repeat(500)}' WHERE id = 'wo1'`);
      expect(() => {
        db.exec(`UPDATE work_orders SET close_reason = '${'r'.repeat(501)}' WHERE id = 'wo1'`);
      }).toThrow(/CHECK constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0131 (reading calibrated_on)', () => {
  it('keeps NULL calibrated_on on existing cable readings and enforces YYYY-MM-DD shape', () => {
    const db = migratedBefore('0131_reading_calibrated_on.sql');
    try {
      seedSite(db);
      db.exec(
        `INSERT INTO cable_drops (id, property_id, room_id, cable_id, label, cable_type, termination_type, length_unit, from_location_text, status, test_result, sort_order, created_at, updated_at)
         VALUES ('d1', 'p', 'r', 'CBL-0001', 'Jack 1', 'cat6', 'keystone', 'ft', '', 'active', '', 0, '${NOW}', '${NOW}')`,
      );
      db.exec(
        `INSERT INTO cable_readings (id, drop_id, tested_on, result, created_at)
         VALUES ('rd1', 'd1', '2026-10-01', 'pass', '${NOW}')`,
      );
      apply(db, '0131_reading_calibrated_on.sql');
      expect(db.prepare("SELECT calibrated_on FROM cable_readings WHERE id = 'rd1'").get()).toEqual(
        { calibrated_on: null },
      );
      db.exec("UPDATE cable_readings SET calibrated_on = '2026-06-15' WHERE id = 'rd1'");
      expect(db.prepare("SELECT calibrated_on FROM cable_readings WHERE id = 'rd1'").get()).toEqual(
        { calibrated_on: '2026-06-15' },
      );
      expect(() => {
        db.exec("UPDATE cable_readings SET calibrated_on = '06/15/2026' WHERE id = 'rd1'");
      }).toThrow(/CHECK constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0132 (circuit monthly_cost_cents)', () => {
  it('keeps NULL monthly_cost_cents on existing circuits and rejects negative values', () => {
    const db = migratedBefore('0132_circuit_monthly_cost.sql');
    try {
      seedSite(db);
      db.exec(
        `INSERT INTO circuits (id, client_id, provider, created_at, updated_at)
         VALUES ('cir1', 'c', 'Spectrum', '${NOW}', '${NOW}')`,
      );
      apply(db, '0132_circuit_monthly_cost.sql');
      expect(db.prepare("SELECT monthly_cost_cents FROM circuits WHERE id = 'cir1'").get()).toEqual(
        { monthly_cost_cents: null },
      );
      db.exec("UPDATE circuits SET monthly_cost_cents = 19900 WHERE id = 'cir1'");
      expect(db.prepare("SELECT monthly_cost_cents FROM circuits WHERE id = 'cir1'").get()).toEqual(
        { monthly_cost_cents: 19_900 },
      );
      expect(() => {
        db.exec("UPDATE circuits SET monthly_cost_cents = -1 WHERE id = 'cir1'");
      }).toThrow(/CHECK constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0133 (PSA ticket references on work orders, notes)', () => {
  it('defaults existing rows to empty strings and enforces column length checks', () => {
    const db = migratedBefore('0133_ticket_references.sql');
    try {
      seedSite(db);
      db.exec(
        `INSERT INTO work_orders (id, property_id, title, state, assignee, notes, username, display_name, created_at, updated_at)
         VALUES ('wo1', 'p', 'Replace switch', 'planned', '', '', 'randy', '', '${NOW}', '${NOW}')`,
      );
      db.exec(
        `INSERT INTO notes (id, node_type, node_id, username, display_name, body, created_at)
         VALUES ('n1', 'property', 'p', 'randy', '', 'Checked uplink', '${NOW}')`,
      );
      apply(db, '0133_ticket_references.sql');
      expect(
        db.prepare("SELECT ticket_ref, ticket_url FROM work_orders WHERE id = 'wo1'").get(),
      ).toEqual({ ticket_ref: '', ticket_url: '' });
      expect(db.prepare("SELECT ticket_ref, ticket_url FROM notes WHERE id = 'n1'").get()).toEqual({
        ticket_ref: '',
        ticket_url: '',
      });
      db.exec(
        "UPDATE work_orders SET ticket_ref = 'HALO-4821', ticket_url = 'https://psa.example/tickets/4821' WHERE id = 'wo1'",
      );
      db.exec(
        "UPDATE notes SET ticket_ref = 'INC-900', ticket_url = 'https://psa.example/tickets/900' WHERE id = 'n1'",
      );
      expect(
        db.prepare("SELECT ticket_ref, ticket_url FROM work_orders WHERE id = 'wo1'").get(),
      ).toEqual({ ticket_ref: 'HALO-4821', ticket_url: 'https://psa.example/tickets/4821' });
      expect(db.prepare("SELECT ticket_ref, ticket_url FROM notes WHERE id = 'n1'").get()).toEqual({
        ticket_ref: 'INC-900',
        ticket_url: 'https://psa.example/tickets/900',
      });
      const tooLongRef = 'X'.repeat(81);
      const tooLongUrl = `https://psa.example/${'a'.repeat(485)}`;
      expect(() => {
        db.prepare("UPDATE work_orders SET ticket_ref = ? WHERE id = 'wo1'").run(tooLongRef);
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.prepare("UPDATE notes SET ticket_url = ? WHERE id = 'n1'").run(tooLongUrl);
      }).toThrow(/CHECK constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0134 (camera field-of-view cone JSON on plan_shapes)', () => {
  it('defaults existing shapes to NULL fov and rejects invalid JSON', () => {
    const db = migratedBefore('0134_plan_shape_fov.sql');
    try {
      seedSite(db);
      db.exec(
        `INSERT INTO floors (id, property_id, name, level, sort_order, width, height, scale_unit, created_at, updated_at)
         VALUES ('fl1', 'p', 'Ground', 1, 0, 1600, 1200, '', '${NOW}', '${NOW}')`,
      );
      db.exec(
        `INSERT INTO plan_shapes (id, floor_id, kind, geometry, marker_kind, label, z, created_at, updated_at)
         VALUES ('sh1', 'fl1', 'marker', '[{"x":200,"y":200}]', 'camera', 'CAM-01', 0, '${NOW}', '${NOW}')`,
      );
      apply(db, '0134_plan_shape_fov.sql');
      expect(db.prepare("SELECT fov FROM plan_shapes WHERE id = 'sh1'").get()).toEqual({
        fov: null,
      });
      db.exec(
        `UPDATE plan_shapes SET fov = '{"heading":90,"angle":110,"range":240}' WHERE id = 'sh1'`,
      );
      expect(db.prepare("SELECT fov FROM plan_shapes WHERE id = 'sh1'").get()).toEqual({
        fov: '{"heading":90,"angle":110,"range":240}',
      });
      expect(() => {
        db.exec("UPDATE plan_shapes SET fov = '{bad json' WHERE id = 'sh1'");
      }).toThrow(/CHECK constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0135 (Dante audio routing tables)', () => {
  it('stores property-scoped subscriptions, rejects blank ends, and cascades with its property', () => {
    const db = migratedBefore('0135_dante_routes.sql');
    try {
      seedSite(db);
      apply(db, '0135_dante_routes.sql');
      db.exec(
        `INSERT INTO dante_routes (id, property_id, tx_device, tx_channel, rx_device, rx_channel, sample_rate, encoding, created_at, updated_at)
         VALUES ('dr1', 'p', 'SHURE-1', 'Ch 1', 'DSP-1', 'Mic 1', '48 kHz', 'PCM 24', '${NOW}', '${NOW}')`,
      );
      expect(
        db
          .prepare("SELECT tx_device, rx_device, multicast_flow FROM dante_routes WHERE id = 'dr1'")
          .get(),
      ).toEqual({ tx_device: 'SHURE-1', rx_device: 'DSP-1', multicast_flow: '' });
      expect(() => {
        db.exec(
          `INSERT INTO dante_routes (id, property_id, tx_device, tx_channel, rx_device, rx_channel, created_at, updated_at)
           VALUES ('dr2', 'p', '', 'Ch 1', 'DSP-1', 'Mic 2', '${NOW}', '${NOW}')`,
        );
      }).toThrow(/CHECK constraint failed/u);
      db.exec("DELETE FROM properties WHERE id = 'p'");
      expect(db.prepare('SELECT count(*) AS n FROM dante_routes').get()).toEqual({ n: 0 });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0112 (user/organization locale, organization currency)', () => {
  it('backfills defaults on existing rows and enforces BCP-47 and ISO-4217 column shapes', () => {
    const db = migratedBefore('0112_locale_and_currency.sql');
    try {
      db.exec(`
        INSERT INTO users (id, username, password_hash, role, created_at, updated_at)
          VALUES ('u1', 'alex', 'x', 'user', '${NOW}', '${NOW}');
      `);
      apply(db, '0112_locale_and_currency.sql');
      expect(db.prepare("SELECT locale FROM users WHERE id = 'u1'").get()).toEqual({
        locale: null,
      });
      expect(
        db
          .prepare(
            `SELECT locale, currency FROM organizations WHERE id = '${DEFAULT_ORGANIZATION_ID}'`,
          )
          .get(),
      ).toEqual({ locale: 'en', currency: 'USD' });
      db.exec("UPDATE users SET locale = 'en-US' WHERE id = 'u1'");
      db.exec(
        `UPDATE organizations SET locale = 'fr-CA', currency = 'CAD' WHERE id = '${DEFAULT_ORGANIZATION_ID}'`,
      );
      expect(() => {
        db.exec("UPDATE users SET locale = 'x' WHERE id = 'u1'");
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec("UPDATE users SET locale = 'en_US!' WHERE id = 'u1'");
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec(
          `UPDATE organizations SET currency = 'usd' WHERE id = '${DEFAULT_ORGANIZATION_ID}'`,
        );
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec(`UPDATE organizations SET currency = 'US' WHERE id = '${DEFAULT_ORGANIZATION_ID}'`);
      }).toThrow(/CHECK constraint failed/u);
    } finally {
      db.close();
    }
  });

  it('0136 creates guest_passes with permission check, unique token_hash, and cascade from properties', () => {
    const db = migratedBefore('0136_guest_contributors.sql');
    try {
      apply(db, '0136_guest_contributors.sql');
      db.exec(`
        INSERT INTO clients (id, name, organization_id, created_at, updated_at)
          VALUES ('c1', 'Acme', '${DEFAULT_ORGANIZATION_ID}', '${NOW}', '${NOW}');
        INSERT INTO properties (id, client_id, name, created_at, updated_at)
          VALUES ('p1', 'c1', 'HQ', '${NOW}', '${NOW}');
        INSERT INTO guest_passes (id, property_id, token_hash, prefix, guest_name, permissions, created_at, expires_at)
          VALUES ('g1', 'p1', 'hash1', 'abcd1234', 'Sub A', 'photos_notes', '${NOW}', '${NOW}');
      `);
      expect(() => {
        db.exec(`
          INSERT INTO guest_passes (id, property_id, token_hash, prefix, guest_name, permissions, created_at, expires_at)
            VALUES ('g2', 'p1', 'hash2', 'efgh5678', 'Sub B', 'admin', '${NOW}', '${NOW}');
        `);
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec(`
          INSERT INTO guest_passes (id, property_id, token_hash, prefix, guest_name, permissions, created_at, expires_at)
            VALUES ('g3', 'p1', 'hash1', 'ijkl9012', 'Sub C', 'capture', '${NOW}', '${NOW}');
        `);
      }).toThrow(/UNIQUE constraint failed/u);
      db.exec("DELETE FROM properties WHERE id = 'p1'");
      expect(db.prepare('SELECT count(*) AS n FROM guest_passes').get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });

  it('0137 creates property_snapshots with purpose, digest, sign-off pairing checks, and cascade from properties', () => {
    const db = migratedBefore('0137_audit_snapshots.sql');
    const digest = 'a'.repeat(64);
    try {
      apply(db, '0137_audit_snapshots.sql');
      db.exec(`
        INSERT INTO clients (id, name, organization_id, created_at, updated_at)
          VALUES ('c1', 'Acme', '${DEFAULT_ORGANIZATION_ID}', '${NOW}', '${NOW}');
        INSERT INTO properties (id, client_id, name, created_at, updated_at)
          VALUES ('p1', 'c1', 'HQ', '${NOW}', '${NOW}');
        INSERT INTO property_snapshots
          (id, property_id, label, purpose, captured_at, r2_key, size_bytes, archive_sha256, file_count, manifest_json, created_at)
          VALUES ('s1', 'p1', 'Q4 Audit', 'audit', '${NOW}', 'orgs/x/s1.zip', 128, '${digest}', 5, '{}', '${NOW}');
      `);
      expect(() => {
        db.exec(`
          INSERT INTO property_snapshots
            (id, property_id, label, purpose, captured_at, r2_key, size_bytes, archive_sha256, file_count, manifest_json, created_at)
            VALUES ('s2', 'p1', 'Bad Purpose', 'invalid', '${NOW}', 'orgs/x/s2.zip', 128, '${digest}', 5, '{}', '${NOW}');
        `);
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec(`
          INSERT INTO property_snapshots
            (id, property_id, label, purpose, captured_at, r2_key, size_bytes, archive_sha256, file_count, manifest_json, created_at)
            VALUES ('s3', 'p1', 'Short Hash', 'audit', '${NOW}', 'orgs/x/s3.zip', 128, 'deadbeef', 5, '{}', '${NOW}');
        `);
      }).toThrow(/CHECK constraint failed/u);
      expect(() => {
        db.exec(`UPDATE property_snapshots SET signed_at = '${NOW}' WHERE id = 's1'`);
      }).toThrow(/CHECK constraint failed/u);
      db.exec(
        `UPDATE property_snapshots SET signed_at = '${NOW}', signed_sha256 = '${digest}', sign_method = 'typed', signed_via = 'portal' WHERE id = 's1'`,
      );
      db.exec("DELETE FROM properties WHERE id = 'p1'");
      expect(db.prepare('SELECT count(*) AS n FROM property_snapshots').get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });
});

describe('migration 0138 (the names in last-verified stamps)', () => {
  it('names the person in stamps that held an account’s id, and blanks one nobody answers to', () => {
    const db = migratedBefore('0138_verified_by_names.sql');
    const named = '11111111-1111-4111-8111-111111111111';
    const unnamed = '22222222-2222-4222-8222-222222222222';
    const gone = '33333333-3333-4333-8333-333333333333';
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO users (id, username, display_name, password_hash, role, session_epoch, created_at, updated_at)
          VALUES ('${named}', 'nora', 'Nora Reyes', 'x', 'owner', 1, '${NOW}', '${NOW}'),
                 ('${unnamed}', 'sam', '', 'x', 'admin', 1, '${NOW}', '${NOW}');
        INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at, verified_at, verified_by)
          VALUES ('i1', 'p', 'k', 'switch', 'By id', '${NOW}', '${NOW}', '${NOW}', '${named}'),
                 ('i2', 'p', 'k', 'switch', 'By name', '${NOW}', '${NOW}', '${NOW}', 'Kim Osei'),
                 ('i3', 'p', 'k', 'switch', 'Never', '${NOW}', '${NOW}', NULL, '');
        INSERT INTO cable_drops (id, room_id, label, created_at, updated_at, verified_at, verified_by)
          VALUES ('d1', 'r', 'Run', '${NOW}', '${NOW}', '${NOW}', '${gone}');
        UPDATE rooms SET verified_at = '${NOW}', verified_by = '${unnamed}';
        UPDATE racks SET verified_at = '${NOW}', verified_by = '${named}';
      `);
      apply(db, '0138_verified_by_names.sql');
      const stamps = db
        .prepare(
          `SELECT id, verified_at IS NOT NULL AS seen, verified_by AS by, updated_at AS moved FROM items
           UNION ALL SELECT id, verified_at IS NOT NULL, verified_by, updated_at FROM cable_drops
           UNION ALL SELECT id, verified_at IS NOT NULL, verified_by, updated_at FROM rooms
           UNION ALL SELECT id, verified_at IS NOT NULL, verified_by, updated_at FROM racks`,
        )
        .all()
        .map((row) => ({ ...row }));
      expect(stamps).toEqual([
        { id: 'i1', seen: 1, by: 'Nora Reyes', moved: NOW },
        { id: 'i2', seen: 1, by: 'Kim Osei', moved: NOW },
        { id: 'i3', seen: 0, by: '', moved: NOW },
        { id: 'd1', seen: 1, by: '', moved: NOW },
        { id: 'r', seen: 1, by: 'sam', moved: NOW },
        { id: 'k', seen: 1, by: 'Nora Reyes', moved: NOW },
      ]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0139 (when an import row was filed)', () => {
  it('says nothing of the rows already there, which are decided as they always were', () => {
    const db = migratedBefore('0139_import_row_times.sql');
    try {
      seedSite(db);
      db.exec(`
        INSERT INTO import_batches (id, client_id, property_id, source, file_name, as_of, created_by, created_at, updated_at, organization_id)
          VALUES ('b', 'c', NULL, 'lastpass-csv', 'export.csv', '2026-11-01', NULL, '${NOW}', '${NOW}', '${DEFAULT_ORGANIZATION_ID}');
        INSERT INTO import_rows (id, batch_id, position, kind, action, state, target_id, label)
          VALUES ('row', 'b', 0, 'contact', 'create', 'pending', 'someone', 'Sam');
      `);
      apply(db, '0139_import_row_times.sql');
      expect({ ...db.prepare('SELECT id, created_at FROM import_rows').get() }).toEqual({
        id: 'row',
        created_at: '',
      });
    } finally {
      db.close();
    }
  });
});

describe('migration 0140 (which bucket a backup run wrote to)', () => {
  it('says nothing of the runs already there, which are taken to be where the destination points', () => {
    const db = migratedBefore('0140_backup_run_targets.sql');
    try {
      db.exec(`
        INSERT INTO backup_destinations (id, organization_id, name, provider, endpoint, region, bucket, prefix, access_key_id, secret_sealed, passphrase_sealed, keep, hour_utc, created_at, updated_at)
          VALUES ('d', '${DEFAULT_ORGANIZATION_ID}', 'Offsite', 'r2', 'https://s3.example.com', 'auto', 'backups', '', 'key', 'sealed', 'sealed', 7, 3, '${NOW}', '${NOW}');
        INSERT INTO backup_runs (id, destination_id, trigger, outcome, started_at)
          VALUES ('run', 'd', 'scheduled', 'running', '${NOW}');
      `);
      apply(db, '0140_backup_run_targets.sql');
      expect({ ...db.prepare('SELECT id, target FROM backup_runs').get() }).toEqual({
        id: 'run',
        target: '',
      });
    } finally {
      db.close();
    }
  });
});

describe('migration 0141 (custom type names within an organization)', () => {
  const FILE = '0141_custom_type_names_per_organization.sql';
  const OTHER = 'org-b';

  it('keeps every name and the records that use a type, and lets another organization have the name', () => {
    const db = migratedBefore(FILE);
    try {
      seedSite(db);
      const add = (id: string, name: string, organization: string) => {
        db.exec(
          `INSERT INTO custom_types (id, retired_name, name, target, fields, organization_id, created_at, updated_at)
             VALUES ('${id}', '${id}', '${name}', 'record', '[]', '${organization}', '${NOW}', '${NOW}')`,
        );
      };
      db.exec(`
        INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('${OTHER}', 'B', 'b', '${NOW}', '${NOW}');
        INSERT INTO custom_types (id, name, target, fields, organization_id, created_at, updated_at)
          VALUES ('ct', 'License', 'record', '[]', '${DEFAULT_ORGANIZATION_ID}', '${NOW}', '${NOW}');
        INSERT INTO records (id, client_id, custom_type_id, custom_values, kind, name, expires_on, created_at, updated_at)
          VALUES ('rec', 'c', 'ct', '{}', 'other', 'Office', '', '${NOW}', '${NOW}');
      `);
      apply(db, FILE);
      expect({ ...db.prepare('SELECT id, name, retired_name FROM custom_types').get() }).toEqual({
        id: 'ct',
        name: 'License',
        retired_name: 'ct',
      });
      expect({ ...db.prepare('SELECT custom_type_id FROM records').get() }).toEqual({
        custom_type_id: 'ct',
      });
      add('ctb', 'license', OTHER);
      expect(() => {
        add('ctc', 'LICENSE', OTHER);
      }).toThrow(/UNIQUE constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe('migration 0142 (service notices)', () => {
  it('counts each delivery once as it is settled, and keeps the counts when the account goes', () => {
    const db = migratedBefore('0142_service_notices.sql');
    try {
      apply(db, '0142_service_notices.sql');
      const totals = () => ({
        ...db.prepare("SELECT sent, failed, created_by FROM service_notices WHERE id = 'n'").get(),
      });
      db.exec(`
        INSERT INTO service_notices (id, kind, subject, body, created_by, created_by_username, created_at, organizations, recipients)
          SELECT 'n', 'terms', 'Terms', 'New terms.', NULL, 'owner', '${NOW}', 2, 3;
      `);
      for (const id of ['a', 'b', 'c']) {
        db.exec(`
          INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES ('${id}', '${id}', 'x', 'user', '${NOW}', '${NOW}');
          INSERT INTO service_notice_deliveries (notice_id, user_id, next_attempt_at) VALUES ('n', '${id}', '${NOW}');
        `);
      }
      const settle = (id: string, status: string) => {
        db.exec(
          `UPDATE service_notice_deliveries SET status = '${status}' WHERE user_id = '${id}'`,
        );
      };
      settle('a', 'sending');
      expect(totals()).toEqual({ sent: 0, failed: 0, created_by: null });
      settle('a', 'sent');
      settle('a', 'sent');
      settle('b', 'failed');
      settle('c', 'skipped');
      expect(totals()).toEqual({ sent: 1, failed: 1, created_by: null });
      db.exec("UPDATE service_notices SET created_by = 'b'; DELETE FROM users;");
      expect(totals()).toEqual({ sent: 1, failed: 1, created_by: null });
      expect(count(db, 'SELECT count(*) AS n FROM service_notice_deliveries')).toBe(0);
      expect(() => {
        db.exec("UPDATE service_notices SET kind = 'marketing'");
      }).toThrow(/CHECK constraint failed/u);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});
