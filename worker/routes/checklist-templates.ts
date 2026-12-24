// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  type ChecklistTemplate,
  checklistTemplateInputSchema,
  checklistTemplatePatchSchema,
} from '../../shared/schemas/checklist.ts';
import {
  createChecklistTemplate,
  deleteChecklistTemplate,
  getChecklistTemplate,
  listChecklistTemplates,
  type TemplateAuthor,
  checklistTemplateIdTaken,
  templateNameTaken,
  updateChecklistTemplate,
} from '../db/checklist-templates.ts';
import { conflict, forbidden, notFound } from '../http/errors.ts';
import {
  assertFreshBefore,
  ifMatch,
  orStale,
  replayedCreate,
  setEtag,
} from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The account's checklist templates:
//   GET    /api/checklist-templates      every template, in the order the picker shows them
//   GET    /api/checklist-templates/:id  one, with its version for the editor's If-Match
//   POST   /api/checklist-templates      { name, steps }   (a manager)
//   PATCH  /api/checklist-templates/:id  { name?, steps? } (a manager)
//   DELETE /api/checklist-templates/:id                    (a manager)
//
// A template belongs to the account and to no client, like a stock place: the
// list is read by everyone who makes checklists, an account limited to one
// client included (worker/http/client-scope.ts lets the reads through and
// refuses the writes), and only a manager changes it. A template is not a node
// of the map, so its comings and goings are audit events, the way a preset's
// are. A checklist copies the steps when it is made, so a change here never
// reaches a list that already exists.

export const checklistTemplateRoutes = new Hono<AppEnv>();

/** Only a manager keeps the account's procedures; everyone reads them. */
function requireManager(c: Context<AppEnv>): void {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner can change the checklist templates');
  }
}

function authorOf(c: Context<AppEnv>): TemplateAuthor {
  const user = c.get('user');
  return { userId: user.id, username: user.username };
}

async function templateOr404(c: Context<AppEnv>): Promise<ChecklistTemplate> {
  const template = await getChecklistTemplate(
    c.env.DB,
    c.get('organizationId'),
    z.parse(z.string(), c.req.param('id')),
  );
  if (template === null) {
    throw notFound('Checklist template');
  }
  return template;
}

const NAME_TAKEN = 'A checklist template already has that name';

checklistTemplateRoutes.get('/checklist-templates', async (c) =>
  c.json({ templates: await listChecklistTemplates(c.env.DB, c.get('organizationId')) }),
);

checklistTemplateRoutes.get('/checklist-templates/:id', async (c) => {
  const template = await templateOr404(c);
  setEtag(c, template.updatedAt);
  return c.json({ template });
});

checklistTemplateRoutes.post('/checklist-templates', async (c) => {
  requireManager(c);
  const { input, id } = await parseCreateBody(c, checklistTemplateInputSchema);
  // A template hangs off the organization itself, so there is no parent to
  // match on; a replay is of one of its own, and an id another organization's
  // template holds is taken, never answered with it.
  const organizationId = c.get('organizationId');
  const replay = await replayedCreate(
    id,
    input,
    async (at) => await getChecklistTemplate(c.env.DB, organizationId, at),
    {},
  );
  if (replay !== null) {
    return c.json({ template: replay });
  }
  if (id !== null && (await checklistTemplateIdTaken(c.env.DB, id))) {
    throw conflict('That id already belongs to something else');
  }
  if (await templateNameTaken(c.env.DB, organizationId, input.name)) {
    throw conflict(NAME_TAKEN);
  }
  const template = await createChecklistTemplate(
    c.env.DB,
    organizationId,
    input,
    authorOf(c),
    id ?? undefined,
  );
  await audit(c, 'checklist_template_created', { detail: template.name });
  return c.json({ template }, HTTP_STATUS.CREATED);
});

checklistTemplateRoutes.patch('/checklist-templates/:id', async (c) => {
  requireManager(c);
  const patch = await parseJsonBody(c, checklistTemplatePatchSchema);
  const existing = await templateOr404(c);
  const organizationId = c.get('organizationId');
  if (
    patch.name !== undefined &&
    (await templateNameTaken(c.env.DB, organizationId, patch.name, existing.id))
  ) {
    throw conflict(NAME_TAKEN);
  }
  const template = await orStale(
    await updateChecklistTemplate(
      c.env.DB,
      organizationId,
      existing.id,
      patch,
      authorOf(c),
      ifMatch(c),
    ),
    async () => await getChecklistTemplate(c.env.DB, organizationId, existing.id),
  );
  await audit(c, 'checklist_template_edited', { detail: template.name });
  return c.json({ template });
});

checklistTemplateRoutes.delete('/checklist-templates/:id', async (c) => {
  requireManager(c);
  const existing = await templateOr404(c);
  const organizationId = c.get('organizationId');
  await assertFreshBefore(
    c,
    async () => await getChecklistTemplate(c.env.DB, organizationId, existing.id),
  );
  // The lists made from it keep their steps and the template's name: they
  // copied both when they were made (migration 0094).
  const template = await deleteChecklistTemplate(c.env.DB, organizationId, existing.id);
  if (template === null) {
    throw notFound('Checklist template');
  }
  await audit(c, 'checklist_template_removed', { detail: template.name });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
