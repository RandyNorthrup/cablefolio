-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0120: the import review queue and provenance.
--
-- Until now an import wrote straight into the map: a device from a Fing scan
-- read exactly like one a technician typed, a row already on the property was
-- skipped and forgotten, and nothing said which file a record came from. An
-- import now lands as a batch a person reviews.
--
-- `import_batches`: one import — the importer that read it (`source`, the
-- importer's id such as `fing`, `itglue-export`, or `bitwarden-json`, held to
-- its vocabulary by shared/schemas/import.ts so a new importer needs no
-- rebuild), the file's name, and the day the export describes (`as_of`,
-- YYYY-MM-DD, which the person may correct). A batch belongs to the client
-- every row lands under; an account-wide migration that makes clients of its
-- own (the IT Glue and Hudu exports, V3 and V4) has none, and only an account
-- that reaches every client sees it. `property_id` names the property a room
-- or property import landed in. Removing the client or the property takes
-- the batch with it. Who started it is SET NULL with the shown name copied
-- beside it, as a note keeps its author's.
--
-- `import_rows`: what the import did with each row of the file, in file order
-- (`position`). `action` says which of four things happened:
--   create  a new record was made; it is in the map, marked imported and not
--           yet verified, until a person accepts it (it is then verified) or
--           rejects it (it is removed through the record's own delete).
--   change  the row is a record already in the map (a device by its MAC or
--           serial, a vault entry by its label and username …) and differs
--           from it. Nothing is written to the record: the differences wait
--           here as a proposed change (`changes`, a JSON list of field, label,
--           before, after, and the value to set) that a person accepts — the
--           record's own update path applies it — or rejects. A record typed
--           by hand is never overwritten by an import.
--   same    the row is a record already in the map and nothing differs.
--   skip    the row could not be imported; `detail` says why.
-- `state` is 'pending', 'accepted', or 'rejected' for a create or a change,
-- and 'none' for the two that need no decision; `decided_at` is set exactly
-- when a decision is. `kind` and `target_id` name the record (none for a
-- skip): a node of the tree, a link, a tester reading, a contact, an article,
-- an expiring record, a vault entry, a VLAN, a note, or a file. There is no
-- foreign key because the target is one of fifteen tables; the review reads
-- whether it is still there.
--
-- `ref` is the key the export names a row by (IT Glue's organization id 512,
-- written `org:512`), unique within the batch, so a row sent in a later chunk
-- can say which client, property, or device it belongs under. A row matched to
-- an existing record keeps its ref too, which is why the matched rows are kept
-- rather than dropped.
--
-- `sealed` holds a proposed change to a vault entry's password, one-time-code
-- seed, or notes, sealed under CREDENTIAL_KEY against the entry's id exactly
-- as the entry's own value is (worker/crypto/aead.ts), so accepting it copies
-- the ciphertext into the entry without the plaintext ever being stored. No
-- other column ever holds a secret: `changes` names a sealed field and never
-- its value. The key rotation re-seals these with every other sealed value.
--
-- Neither table enters the recycle bin's walk (worker/db/recycle-bin.ts):
-- the queue is the working state of a migration, not part of the record, and
-- a restored client does not bring back decisions that were never made.
--
-- Purely additive: two new tables and their indexes. scripts/migrations.test.ts
-- proves the checks and the cascades; test/health.test.ts lists the tables.

CREATE TABLE import_batches (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES clients (id) ON DELETE CASCADE,
  property_id TEXT REFERENCES properties (id) ON DELETE CASCADE,
  -- IMPORT_SOURCE_MAX_LENGTH: an importer id, lower-case words and hyphens.
  source TEXT NOT NULL CHECK (
    length(source) BETWEEN 1 AND 40 AND source NOT GLOB '*[^a-z0-9-]*'
  ),
  -- IMPORT_FILE_NAME_MAX_LENGTH; '' for pasted text.
  file_name TEXT NOT NULL DEFAULT '' CHECK (length(file_name) <= 255),
  -- The day the export describes.
  as_of TEXT NOT NULL CHECK (as_of GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- A property import belongs to that property's client.
  CHECK (property_id IS NULL OR client_id IS NOT NULL)
);
CREATE INDEX idx_import_batches_client ON import_batches (client_id, created_at);
CREATE INDEX idx_import_batches_created ON import_batches (created_at);

CREATE TABLE import_rows (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES import_batches (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  -- IMPORT_REF_MAX_LENGTH; '' when the export gives the row no key.
  ref TEXT NOT NULL DEFAULT '' CHECK (length(ref) <= 200),
  kind TEXT NOT NULL CHECK (
    kind IN (
      'client', 'property', 'room', 'rack', 'item', 'drop', 'link', 'reading',
      'contact', 'article', 'record', 'vault', 'vlan', 'note', 'attachment'
    )
  ),
  action TEXT NOT NULL CHECK (action IN ('create', 'change', 'same', 'skip')),
  state TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'rejected', 'none')),
  target_id TEXT NOT NULL DEFAULT '',
  -- IMPORT_LABEL_MAX_LENGTH: what the row is ("Core switch", "Spectrum portal").
  label TEXT NOT NULL CHECK (length(label) <= 300),
  -- IMPORT_DETAIL_MAX_LENGTH: where it lands, or why it was skipped.
  detail TEXT NOT NULL DEFAULT '' CHECK (length(detail) <= 1000),
  changes TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(changes) AND json_type(changes) = 'array'),
  sealed TEXT,
  decided_at TEXT,
  decided_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  decided_by_name TEXT NOT NULL DEFAULT '',
  -- A create or a change waits for a decision; a same or a skip never does.
  CHECK ((action IN ('create', 'change')) = (state <> 'none')),
  CHECK ((state IN ('accepted', 'rejected')) = (decided_at IS NOT NULL)),
  -- Only a skip has no record behind it.
  CHECK ((action = 'skip') = (target_id = '')),
  -- Only a proposed change carries differences, and only to a vault entry a sealed value.
  CHECK (action = 'change' OR (changes = '[]' AND sealed IS NULL)),
  CHECK (sealed IS NULL OR kind = 'vault')
);
CREATE UNIQUE INDEX idx_import_rows_position ON import_rows (batch_id, position);
CREATE UNIQUE INDEX idx_import_rows_ref ON import_rows (batch_id, ref) WHERE ref <> '';
CREATE INDEX idx_import_rows_state ON import_rows (batch_id, state, position);
CREATE INDEX idx_import_rows_target ON import_rows (kind, target_id);
