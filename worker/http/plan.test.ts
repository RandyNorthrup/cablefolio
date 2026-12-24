// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { MCP_ENDPOINT } from '../../shared/constants.ts';
import { featureOfRoute } from './plan.ts';

// The routes a tier's feature opens (worker/http/plan.ts FEATURE_ROUTES), for
// the features whose route is not exercised on a tier that has the feature's
// neighbors but not the feature itself: the MCP server sits beside API tokens
// on every shipped tier, so its own line is held here.

describe('featureOfRoute', () => {
  it('names the MCP server for a POST to its endpoint, and nothing for any other method or path', () => {
    expect(featureOfRoute('POST', MCP_ENDPOINT.path)).toBe(MCP_ENDPOINT.planFeature);
    expect(featureOfRoute('GET', MCP_ENDPOINT.path)).toBeNull();
    expect(featureOfRoute('POST', `${MCP_ENDPOINT.path}/extra`)).toBeNull();
    expect(featureOfRoute('POST', '/api/mcpx')).toBeNull();
  });

  it('leaves an import of the whole account to its route, which reads what the import is', () => {
    expect(featureOfRoute('POST', '/api/imports')).toBeNull();
  });

  it('names scheduled backups for adding, changing, testing, and running a destination, and nothing for reading or removing', () => {
    const destination = '/api/backups/b-1';
    expect(featureOfRoute('POST', '/api/backups')).toBe('scheduled_backups');
    expect(featureOfRoute('PATCH', destination)).toBe('scheduled_backups');
    expect(featureOfRoute('POST', `${destination}/test`)).toBe('scheduled_backups');
    expect(featureOfRoute('POST', `${destination}/run`)).toBe('scheduled_backups');
    expect(featureOfRoute('GET', '/api/backups')).toBeNull();
    expect(featureOfRoute('GET', `${destination}/runs`)).toBeNull();
    expect(featureOfRoute('DELETE', destination)).toBeNull();
    expect(featureOfRoute('POST', `${destination}/runs`)).toBeNull();
  });
});
