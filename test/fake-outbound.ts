// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../shared/constants.ts';
import { fakeS3, S3_HOST } from './backups/fake-s3.ts';
import { fakeStripe, STRIPE_HOST } from './billing/fake-stripe.ts';
import { fakeMapbox, MAPBOX_HOST } from './maps/fake-mapbox.ts';
import { fakeProvider, OIDC_HOSTS } from './oidc/fake-provider.ts';
import { fakeReceiver, RECEIVER_HOST } from './webhooks/fake-receiver.ts';

// Every outbound fetch from the test Worker lands here instead of the
// network (vitest.config.ts `outboundService`): Mapbox is answered by its
// stand-in, a webhook receiver by its own, Google's and Microsoft's token and
// keys endpoints by the OIDC test double, Stripe's API by the Stripe test
// double, a backup bucket by a fake S3 that checks every signature, and any
// other host is refused, so a test that reaches somewhere unexpected fails
// loudly instead of touching the internet.

export async function fakeOutbound(request: Request): Promise<Response> {
  const { hostname } = new URL(request.url);
  if (hostname === MAPBOX_HOST) {
    return fakeMapbox(request);
  }
  if (hostname === RECEIVER_HOST) {
    return await fakeReceiver(request);
  }
  if (OIDC_HOSTS.has(hostname)) {
    return await fakeProvider(request);
  }
  if (hostname === STRIPE_HOST) {
    return await fakeStripe(request);
  }
  if (hostname === S3_HOST) {
    return await fakeS3(request);
  }
  return new Response(`refused: ${hostname}`, { status: HTTP_STATUS.BAD_GATEWAY });
}
