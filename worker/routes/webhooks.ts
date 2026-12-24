// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  HTTP_STATUS,
  WEBHOOK_DELIVERIES_LISTED,
  WEBHOOK_PING_EVENT,
  WEBHOOK_SECRET_BYTES,
} from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  type WebhookCreated,
  webhookInputSchema,
  webhookPatchSchema,
} from '../../shared/schemas/webhook.ts';
import { base64UrlEncode } from '../crypto/base64url.ts';
import { newId } from '../db/ids.ts';
import { nowSeconds } from '../db/time.ts';
import {
  createWebhook,
  deleteWebhook,
  getWebhook,
  listDeliveries,
  listAllWebhooks,
  listWebhooks,
  replaceWebhookSecret,
  resealWebhookSecret,
  toDelivery,
  toWebhook,
  updateWebhook,
  type WebhookRecord,
} from '../db/webhooks.ts';
import { forbidden, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import {
  pingPayload,
  queueDelivery,
  webhookHost,
  webhookSecretContext,
} from '../webhooks/dispatch.ts';
import { audit, fieldsInWords } from './audit.ts';
import { needsReseal, keysOf, openOrgSealed, type ResealOptions, sealOrgValue } from './sealed.ts';
import type { AppEnv } from '../app-env.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// Webhooks, for managers (wiki, API tokens and webhooks):
//   GET    /api/webhooks                  every webhook, newest first
//   POST   /api/webhooks                  add one: the signing secret comes back this once
//   PATCH  /api/webhooks/:id              url, events, enabled
//   DELETE /api/webhooks/:id              remove it and its deliveries
//   POST   /api/webhooks/:id/secret       a new secret, returned this once; the old one stops
//   POST   /api/webhooks/:id/test         queue a `ping` delivery
//   GET    /api/webhooks/:id/deliveries   the newest deliveries with their outcomes
// The secret is sealed under the organization's own key, like a device
// credential; without CREDENTIAL_KEY, which seals that key, the routes answer 503 and nothing is stored in the clear. Every route
// reads and writes the session's organization's webhooks only (0107): another
// organization's id answers the 404 a missing one does.

export const webhookRoutes = new Hono<AppEnv>();

const FEATURE = 'Webhooks';

function manager(c: Context<AppEnv>): void {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner manages webhooks');
  }
}

async function webhookOr404(c: Context<AppEnv>): Promise<WebhookRecord> {
  const found = await getWebhook(c.env.DB, c.get('organizationId'), c.req.param('id') ?? '');
  if (found === null) {
    throw notFound('Webhook');
  }
  return found;
}

/** A fresh signing secret, and its sealed form for the row. */
async function newSecret(
  db: D1Database,
  keys: CredentialKeys,
  organizationId: string,
  id: string,
): Promise<[string, string]> {
  const secret = base64UrlEncode(crypto.getRandomValues(new Uint8Array(WEBHOOK_SECRET_BYTES)));
  return [secret, await sealOrgValue(db, keys, organizationId, secret, webhookSecretContext(id))];
}

/**
 * Re-seal webhook signing secrets under their organization's current key;
 * how many that was. Receivers keep verifying with the secret they have: only
 * its sealed form changes.
 */
export async function resealWebhooks(
  db: D1Database,
  keys: CredentialKeys,
  options: ResealOptions = {},
): Promise<number> {
  const list =
    options.organizationId === undefined
      ? await listAllWebhooks(db)
      : await listWebhooks(db, options.organizationId);
  let resealed = 0;
  for (const webhook of list) {
    if (!needsReseal(webhook.sealedSecret, options)) {
      continue;
    }
    const context = webhookSecretContext(webhook.id);
    const secret = await openOrgSealed(
      db,
      keys,
      webhook.organizationId,
      webhook.sealedSecret,
      context,
    );
    await resealWebhookSecret(
      db,
      webhook.id,
      webhook.sealedSecret,
      await sealOrgValue(db, keys, webhook.organizationId, secret, context),
    );
    resealed += 1;
  }
  return resealed;
}

webhookRoutes.get('/webhooks', async (c) => {
  manager(c);
  const webhooks = await listWebhooks(c.env.DB, c.get('organizationId'));
  return c.json({ webhooks: webhooks.map((webhook) => toWebhook(webhook)) });
});

webhookRoutes.post('/webhooks', async (c) => {
  manager(c);
  const keys = keysOf(c, FEATURE);
  const input = await parseJsonBody(c, webhookInputSchema);
  const actor = c.get('user');
  const id = newId();
  const organizationId = c.get('organizationId');
  const [secret, sealed] = await newSecret(c.env.DB, keys, organizationId, id);
  const webhook = await createWebhook(c.env.DB, organizationId, id, {
    url: input.url,
    events: input.events,
    sealedSecret: sealed,
    createdBy: actor.id,
    createdByUsername: actor.username,
  });
  await audit(c, 'webhook_created', {
    detail: `${webhookHost(webhook.url)}: ${webhook.events.join(', ')}`,
  });
  const body: WebhookCreated = { webhook: toWebhook(webhook), secret };
  return c.json(body, HTTP_STATUS.CREATED);
});

webhookRoutes.patch('/webhooks/:id', async (c) => {
  manager(c);
  keysOf(c, FEATURE);
  const found = await webhookOr404(c);
  const patch = await parseJsonBody(c, webhookPatchSchema);
  const updated = await updateWebhook(c.env.DB, c.get('organizationId'), found.id, patch);
  if (updated === null) {
    throw notFound('Webhook');
  }
  await audit(c, 'webhook_updated', {
    detail: `${webhookHost(updated.url)}: ${fieldsInWords(Object.keys(patch))}`,
  });
  return c.json({ webhook: toWebhook(updated) });
});

webhookRoutes.delete('/webhooks/:id', async (c) => {
  manager(c);
  const found = await webhookOr404(c);
  await deleteWebhook(c.env.DB, c.get('organizationId'), found.id);
  await audit(c, 'webhook_deleted', { detail: webhookHost(found.url) });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

webhookRoutes.post('/webhooks/:id/secret', async (c) => {
  manager(c);
  const keys = keysOf(c, FEATURE);
  const found = await webhookOr404(c);
  const organizationId = c.get('organizationId');
  const [secret, sealed] = await newSecret(c.env.DB, keys, organizationId, found.id);
  await replaceWebhookSecret(c.env.DB, organizationId, found.id, sealed);
  await audit(c, 'webhook_secret_regenerated', { detail: webhookHost(found.url) });
  return c.json({ secret });
});

webhookRoutes.post('/webhooks/:id/test', async (c) => {
  manager(c);
  keysOf(c, FEATURE);
  const found = await webhookOr404(c);
  const delivery = await queueDelivery(
    c,
    found,
    WEBHOOK_PING_EVENT,
    pingPayload(found, nowSeconds()),
  );
  return c.json({ delivery: toDelivery(delivery) }, HTTP_STATUS.ACCEPTED);
});

webhookRoutes.get('/webhooks/:id/deliveries', async (c) => {
  manager(c);
  const found = await webhookOr404(c);
  const deliveries = await listDeliveries(c.env.DB, found.id, WEBHOOK_DELIVERIES_LISTED);
  return c.json({ deliveries: deliveries.map((delivery) => toDelivery(delivery)) });
});
