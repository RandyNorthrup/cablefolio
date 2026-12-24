// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS, IF_MATCH_HEADER } from '../../shared/constants.ts';
import { AppError } from './errors.ts';
import {
  assertFresh,
  assertSameCreate,
  assertSameUpload,
  clientIdFrom,
  etagFor,
  ifMatch,
  orStale,
  replayedCreate,
  uploadId,
} from './preconditions.ts';
import type { Context } from 'hono';

// The rules that let a write made with no signal be replayed safely. Every
// one of them has to be wrong in the right way as well as right: a version
// that moved on must refuse, an id that names something else must refuse,
// and a header that is absent must change nothing at all.

const AT = '2026-09-07T09:00:00.000Z';
const LATER = '2026-09-07T10:00:00.000Z';
const ID = '11111111-1111-4111-8111-111111111111';

/** Just enough of a Hono context to read one header from. */
function contextWith(header?: string): Context {
  return { req: { header: () => header } } as unknown as Context;
}

/** The error a call threw, so it can be examined outside the call. */
function thrownBy(work: () => void): AppError {
  try {
    work();
  } catch (error) {
    return error as AppError;
  }
  throw new Error('That was expected to be refused, and was not');
}

describe('etagFor', () => {
  it('quotes the version, as an ETag is written', () => {
    expect(etagFor(AT)).toBe(`"${AT}"`);
    expect(etagFor(AT)).not.toBe(AT);
  });
});

describe('ifMatch', () => {
  it('reads the version a write was made against, quoted or bare', () => {
    expect(ifMatch(contextWith(`"${AT}"`))).toBe(AT);
    expect(ifMatch(contextWith(AT))).toBe(AT);
  });

  it('is null without the header, and for the wildcard that means "any version"', () => {
    expect(ifMatch(contextWith())).toBeNull();
    expect(ifMatch(contextWith('*'))).toBeNull();
  });

  it('reads the header the client and the Worker agree on', () => {
    let asked = '';
    const context = {
      req: {
        header: (name: string) => {
          asked = name;
          return `"${AT}"`;
        },
      },
    } as unknown as Context;
    expect(ifMatch(context)).toBe(AT);
    expect(asked).toBe(IF_MATCH_HEADER);
  });
});

describe('assertFresh', () => {
  it('passes the version the row still has, and passes when none was named', () => {
    expect(() => {
      assertFresh(AT, { updatedAt: AT });
    }).not.toThrow();
    expect(() => {
      assertFresh(null, { updatedAt: LATER });
    }).not.toThrow();
  });

  it('refuses a version the row no longer has, and says what it has now', () => {
    const current = { updatedAt: LATER, name: 'Closet' };
    const stale = thrownBy(() => {
      assertFresh(AT, current);
    });
    expect(stale).toBeInstanceOf(AppError);
    expect(stale.status).toBe(HTTP_STATUS.PRECONDITION_FAILED);
    expect(stale.code).toBe(API_ERROR.STALE);
    expect(stale.details).toEqual({ current });
  });
});

describe('orStale', () => {
  it('answers the row a guarded write produced', async () => {
    await expect(orStale({ updatedAt: LATER }, () => Promise.resolve(null))).resolves.toEqual({
      updatedAt: LATER,
    });
  });

  it('refuses when the write matched nothing, carrying the row as it now stands', async () => {
    await expect(orStale(null, () => Promise.resolve({ updatedAt: LATER }))).rejects.toMatchObject({
      code: API_ERROR.STALE,
      details: { current: { updatedAt: LATER } },
    });
  });

  it('says plainly that the row is gone when it is', async () => {
    await expect(orStale(null, () => Promise.resolve(null))).rejects.toMatchObject({
      details: { current: null },
    });
  });
});

describe('clientIdFrom', () => {
  it('takes the id a create was told to use', () => {
    expect(clientIdFrom({ id: ID, name: 'Closet' })).toBe(ID);
  });

  it('is null when the body names none, or names it as nothing', () => {
    expect(clientIdFrom({ name: 'Closet' })).toBeNull();
    expect(clientIdFrom({ id: null })).toBeNull();
    expect(clientIdFrom({ id: undefined })).toBeNull();
    expect(clientIdFrom('not an object')).toBeNull();
    expect(clientIdFrom(null)).toBeNull();
  });

  it('refuses an id that is not the shape the Worker generates', () => {
    expect(() => clientIdFrom({ id: 'room-1' })).toThrow();
    expect(() => clientIdFrom({ id: 42 })).toThrow();
  });
});

describe('assertSameCreate', () => {
  it('accepts a replay of the same request', () => {
    expect(() => {
      assertSameCreate(
        { name: 'Closet', floor: '1', extras: [{ key: 'a', value: 'b' }] },
        { id: ID, name: 'Closet', floor: '1', extras: [{ key: 'a', value: 'b' }], sortOrder: 3 },
      );
    }).not.toThrow();
  });

  it('ignores a field left blank, which was the server’s to fill in', () => {
    expect(() => {
      assertSameCreate({ name: '', type: 'switch' }, { id: ID, name: 'Switch 1', type: 'switch' });
    }).not.toThrow();
  });

  it('refuses when the id names something else', () => {
    for (const stored of [
      { id: ID, name: 'Cupboard' },
      { id: ID },
      { id: ID, name: 'Closet', floor: '2' },
    ]) {
      const refusal = thrownBy(() => {
        assertSameCreate({ name: 'Closet', floor: '1' }, stored);
      });
      expect(refusal.code).toBe(API_ERROR.ID_TAKEN);
      expect(refusal.status).toBe(HTTP_STATUS.CONFLICT);
    }
  });

  it('compares nested shapes rather than their addresses', () => {
    expect(() => {
      assertSameCreate({ details: { ports: [1, 2] } }, { details: { ports: [1, 2] } });
    }).not.toThrow();
    expect(() => {
      assertSameCreate({ details: { ports: [1, 2] } }, { details: { ports: [1, 3] } });
    }).toThrow();
    expect(() => {
      assertSameCreate({ details: { ports: [1, 2] } }, { details: { ports: [1] } });
    }).toThrow();
  });
});

/** A lookup that finds no row at the id. */
function nothingThere(): Promise<null> {
  return Promise.resolve(null);
}

describe('replayedCreate', () => {
  it('goes ahead and creates when no id was given, or nothing holds it', async () => {
    await expect(replayedCreate(null, { name: 'Closet' }, nothingThere, {})).resolves.toBeNull();
    await expect(replayedCreate(ID, { name: 'Closet' }, nothingThere, {})).resolves.toBeNull();
  });

  it('answers with the row already sitting at the id', async () => {
    const existing = { id: ID, name: 'Closet' };
    await expect(
      replayedCreate(ID, { name: 'Closet' }, () => Promise.resolve(existing), {}),
    ).resolves.toBe(existing);
  });

  it('checks every scope field before returning a replay, even blank, null and id fields', async () => {
    const existing = { id: ID, name: 'Generated switch', parentId: 'parent', propertyId: null };
    const find = () => Promise.resolve(existing);
    await expect(
      replayedCreate(ID, { name: '' }, find, { parentId: 'parent', propertyId: null }),
    ).resolves.toBe(existing);
    for (const expected of [
      { parentId: 'other' },
      { parentId: '' },
      { propertyId: '' },
      { propertyId: 'property' },
      { id: 'other' },
    ]) {
      await expect(replayedCreate(ID, { name: '' }, find, expected)).rejects.toMatchObject({
        code: API_ERROR.ID_TAKEN,
      });
    }
  });

  it('reads internal owner metadata without adding it to the public replay', async () => {
    const existing = { id: ID, name: 'Inventory item' };
    await expect(
      replayedCreate(
        ID,
        { name: '' },
        () => Promise.resolve(existing),
        { propertyId: 'a' },
        () => Promise.resolve({ propertyId: 'a' }),
      ),
    ).resolves.toBe(existing);
    await expect(
      replayedCreate(
        ID,
        { name: '' },
        () => Promise.resolve(existing),
        { propertyId: 'a' },
        () => Promise.resolve({ propertyId: 'b' }),
      ),
    ).rejects.toMatchObject({ code: API_ERROR.ID_TAKEN });
    expect(existing).not.toHaveProperty('propertyId');
  });

  it('refuses when that row is something else', async () => {
    await expect(
      replayedCreate(
        ID,
        { name: 'Closet' },
        () => Promise.resolve({ id: ID, name: 'Cupboard' }),
        {},
      ),
    ).rejects.toMatchObject({ code: API_ERROR.ID_TAKEN });
  });
});

describe('uploadId and assertSameUpload', () => {
  it('takes the id a multipart upload was told to use', () => {
    const form = new FormData();
    form.set('id', ID);
    expect(uploadId(form, 'id')).toBe(ID);
  });

  it('is null when the form carries none or carries it empty', () => {
    const form = new FormData();
    expect(uploadId(form, 'id')).toBeNull();
    form.set('id', '');
    expect(uploadId(form, 'id')).toBeNull();
  });

  it('refuses an id that is not the shape the Worker generates', () => {
    const form = new FormData();
    form.set('id', 'photo-1');
    expect(() => uploadId(form, 'id')).toThrow();
  });

  it('accepts a replay on the same node and refuses one on another', () => {
    const node = { type: 'room', id: ID };
    expect(() => {
      assertSameUpload({ nodeType: 'room', nodeId: ID }, node);
    }).not.toThrow();
    expect(() => {
      assertSameUpload({ nodeType: 'item', nodeId: ID }, node);
    }).toThrow();
    expect(() => {
      assertSameUpload({ nodeType: 'room', nodeId: 'elsewhere' }, node);
    }).toThrow();
  });
});
