-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0094: checklist templates the account edits, and step rules.
--
-- Until now the three procedures a checklist could start from — commissioning,
-- a handover, the annual service — were a list in shared/checklists.ts, and a
-- step was a tick and a note. This makes the templates the account's own rows,
-- edited by a manager on a settings page, and lets a step ask for more than a
-- tick: a photo before it can be ticked, an N/A that resolves it, and an answer
-- (yes or no, a number with a unit, a line of text).
--
-- What this does to the rows that already exist, exactly:
--
--   1. `checklist_templates` is created and the three procedures are seeded as
--      its first rows under fixed ids, with the same names and the same steps
--      in the same order the code listed. Each keeps its old key in `key`, so a
--      create sent by an older copy of the app (which named a template by key)
--      still finds it. Two photo steps are seeded as needing a photo, a UPS
--      runtime as a number in minutes, and the steps a site may simply not have
--      (Wi-Fi, cameras, a UPS, warranties, spare runs) as allowing N/A — the
--      account may change any of it.
--   2. `checklists.template_name` is added and filled from the old key the way
--      the app labeled it ("Commissioning", "Handover", "Annual service"; a key
--      the code no longer knew keeps its own text; a custom list stays ''), so a
--      list still says which procedure it followed after a template is renamed
--      or removed.
--   3. Every list made from one of the three now names that template by its id
--      in `checklists.template`, the way every new list will. Nothing else on a
--      list changes, and no step is touched: a list made earlier keeps the steps
--      it copied, as open steps with no rules.
--   4. `checklist_items` gains the rule and answer columns, each at the value
--      that means "as before": not N/A, no photo needed, no N/A allowed, no
--      answer asked, no unit, no hint, no answer, no photo.
--
-- A step's `done` keeps meaning "resolved": a tick sets it, and so does N/A,
-- which also sets `na`, so every count of done steps the app already makes
-- (the list's completion, the work order's line, the Resources table) counts
-- a resolved step once. A column CHECK cannot name two columns once the table
-- exists, so two triggers refuse an N/A step that is not resolved, the way
-- 0092's keep a preset picture whole.
--
-- `photo_id` points at the photo attached to the step, filed through the
-- ordinary photo path on the list's property. It is ON DELETE SET NULL: a photo
-- a manager deletes for good unhooks itself from the step rather than taking
-- the step with it (archiving, which is what deleting a node does to its
-- photos, keeps the row and so keeps the link). This is the first foreign key
-- into `photos`; a future rebuild of that table must keep the ids it copies.

CREATE TABLE checklist_templates (
  id TEXT PRIMARY KEY,
  -- The seeded procedure's old key ('commissioning', …); '' for one the account wrote.
  key TEXT NOT NULL DEFAULT '' CHECK (length(key) <= 40),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- A JSON array of steps, each { text, requiresPhoto, allowNa, answerKind, unit, hint };
  -- shared/schemas/checklist.ts validates every write and every read.
  steps TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(steps) AND json_type(steps) = 'array'),
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- Who wrote or last changed it; NULL for a seeded row or once the account is gone.
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_checklist_templates_key ON checklist_templates (key) WHERE key <> '';
CREATE UNIQUE INDEX idx_checklist_templates_name ON checklist_templates (name COLLATE NOCASE);
CREATE INDEX idx_checklist_templates_order ON checklist_templates (sort_order, name);

INSERT INTO checklist_templates (id, key, name, steps, sort_order, created_at, updated_at) VALUES
  (
    'c0ffee00-0094-4000-8000-000000000001',
    'commissioning',
    'Commissioning',
    '[{"text":"Label every run at both ends","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Test every run and record the result","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Photograph the rack front and rear","requiresPhoto":true,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Record make, model, and serial for every device","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Record admin credentials for every managed device","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Give every device a static address or a DHCP reservation and record it","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Record every WAN link with its ISP and account","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Back up the gateway configuration and attach it","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Confirm every access point''s SSIDs and channels","requiresPhoto":false,"allowNa":true,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Hand over Wi-Fi and portal details to the client","requiresPhoto":false,"allowNa":true,"answerKind":"none","unit":"","hint":""}]',
    0,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  ),
  (
    'c0ffee00-0094-4000-8000-000000000002',
    'handover',
    'Handover',
    '[{"text":"Walk the client through the rack","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Confirm contact details and site access","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Confirm the report was sent","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Confirm warranty registrations","requiresPhoto":false,"allowNa":true,"answerKind":"none","unit":"","hint":""}]',
    1,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  ),
  (
    'c0ffee00-0094-4000-8000-000000000003',
    'annual_service',
    'Annual service',
    '[{"text":"Check UPS runtime and battery date","requiresPhoto":false,"allowNa":true,"answerKind":"number","unit":"min","hint":"The runtime the UPS reports at its present load"},'
      || '{"text":"Check firmware on gateway, switches, and access points","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Check camera views and NVR retention","requiresPhoto":false,"allowNa":true,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Re-test spare runs","requiresPhoto":false,"allowNa":true,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Refresh photos of the rack","requiresPhoto":true,"allowNa":false,"answerKind":"none","unit":"","hint":""},'
      || '{"text":"Review credentials","requiresPhoto":false,"allowNa":false,"answerKind":"none","unit":"","hint":""}]',
    2,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  );

ALTER TABLE checklists ADD COLUMN template_name TEXT NOT NULL DEFAULT ''
  CHECK (length(template_name) <= 120);

UPDATE checklists SET template_name = CASE template
  WHEN 'commissioning' THEN 'Commissioning'
  WHEN 'handover' THEN 'Handover'
  WHEN 'annual_service' THEN 'Annual service'
  ELSE template
END;

UPDATE checklists
SET template = (SELECT t.id FROM checklist_templates t WHERE t.key = checklists.template)
WHERE template IN ('commissioning', 'handover', 'annual_service');

ALTER TABLE checklist_items ADD COLUMN na INTEGER NOT NULL DEFAULT 0 CHECK (na IN (0, 1));
ALTER TABLE checklist_items ADD COLUMN requires_photo INTEGER NOT NULL DEFAULT 0
  CHECK (requires_photo IN (0, 1));
ALTER TABLE checklist_items ADD COLUMN allow_na INTEGER NOT NULL DEFAULT 0
  CHECK (allow_na IN (0, 1));
ALTER TABLE checklist_items ADD COLUMN answer_kind TEXT NOT NULL DEFAULT 'none'
  CHECK (answer_kind IN ('none', 'yes-no', 'number', 'text'));
ALTER TABLE checklist_items ADD COLUMN unit TEXT NOT NULL DEFAULT '' CHECK (length(unit) <= 20);
ALTER TABLE checklist_items ADD COLUMN hint TEXT NOT NULL DEFAULT '' CHECK (length(hint) <= 200);
ALTER TABLE checklist_items ADD COLUMN answer TEXT NOT NULL DEFAULT '' CHECK (length(answer) <= 500);
ALTER TABLE checklist_items ADD COLUMN photo_id TEXT REFERENCES photos (id) ON DELETE SET NULL;

CREATE TRIGGER checklist_items_na_resolved_insert
BEFORE INSERT ON checklist_items
FOR EACH ROW WHEN NEW.na = 1 AND NEW.done = 0
BEGIN
  SELECT RAISE(ABORT, 'A step marked N/A is a resolved step');
END;

CREATE TRIGGER checklist_items_na_resolved_update
BEFORE UPDATE ON checklist_items
FOR EACH ROW WHEN NEW.na = 1 AND NEW.done = 0
BEGIN
  SELECT RAISE(ABORT, 'A step marked N/A is a resolved step');
END;
