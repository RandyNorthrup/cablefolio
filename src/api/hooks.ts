// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as z from 'zod/mini';
import {
  API_ERROR,
  HTTP_STATUS,
  SHOW_ARCHIVED_PARAM,
  SHOW_ARCHIVED_VALUE,
} from '../../shared/constants.ts';
import { dropBatchRows } from '../../shared/drop-batch.ts';
import { nodeSegment } from '../../shared/navigation.ts';
import { attentionSchema } from '../../shared/schemas/attention.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import {
  connectionEnvelopeSchema,
  type ConnectionInput,
  connectionListSchema,
  type ConnectionPatch,
} from '../../shared/schemas/connection.ts';
import { credentialStatusSchema } from '../../shared/schemas/credentials.ts';
import { itemPurchase } from '../../shared/schemas/item.ts';
import { mapPropertiesSchema } from '../../shared/schemas/map.ts';
import { overviewSchema } from '../../shared/schemas/overview.ts';
import {
  pathwayEnvelopeSchema,
  type PathwayInput,
  pathwayListSchema,
  type PathwayPatch,
} from '../../shared/schemas/pathway.ts';
import { portGroupEnvelopeSchema, type PortGroupInput } from '../../shared/schemas/port-group.ts';
import {
  rackReservationEnvelopeSchema,
  type RackReservationInput,
  type RackReservationPatch,
} from '../../shared/schemas/rack-reservation.ts';
import {
  cascadeCountsSchema,
  clientDetailSchema,
  clientEnvelopeSchema,
  clientListSchema,
  clientTreeSchema,
  dropBatchResultSchema,
  dropDetailSchema,
  dropEnvelopeSchema,
  dropReadingsSchema,
  inventorySchema,
  itemDetailSchema,
  itemEnvelopeSchema,
  itemMoveResultSchema,
  propertyDetailSchema,
  propertyEnvelopeSchema,
  rackDetailSchema,
  rackEnvelopeSchema,
  rackItemsSchema,
  roomDetailSchema,
  roomEnvelopeSchema,
} from '../../shared/schemas/responses.ts';
import { useToast } from '../components/Toast.tsx';
import { OFFLINE_SAVED_MESSAGE, offlineSavedMany } from '../offline/constants.ts';
import { newClientId, type OfflineWrite, queueWrite } from '../offline/queue.ts';
import { offlineState } from '../offline/state.ts';
import { getEntity } from '../offline/store.ts';
import { ApiError, apiRequest, describeApiFailure, NO_CONTENT, type Parser } from './http.ts';
import type { CableDropInput, CableDropPatch } from '../../shared/schemas/cable-drop.ts';
import type { CableReadingInput } from '../../shared/schemas/cable-reading.ts';
import type { ClientInput, ClientPatch } from '../../shared/schemas/client.ts';
import type { NodeType } from '../../shared/schemas/common.ts';
import type { DropBatchInput } from '../../shared/schemas/drop-batch.ts';
import type { ItemInput, ItemMove, ItemPatch } from '../../shared/schemas/item.ts';
import type { PropertyInput, PropertyPatch } from '../../shared/schemas/property.ts';
import type { RackInput, RackPatch } from '../../shared/schemas/rack.ts';
import type { RoomInput, RoomPatch } from '../../shared/schemas/room.ts';

// Every read is a query keyed by node and forwards Query's abort signal, so
// an invalidation can cancel a stale in-flight read instead of letting its
// outdated result land after a write. Every write invalidates the whole
// cache. The data set is one technician's clients, so refetching the few
// visible queries after a change is cheaper than tracking which parents,
// trees, and counts a mutation touched. Every write also says what it did
// in a toast, so a form that closes on success still leaves a trace.

export type CountableType = 'clients' | 'properties' | 'rooms' | 'racks' | 'items';

export const keys = {
  connections: (clientId: string) => ['connections', clientId] as const,
  power: (clientId: string) => ['power', clientId] as const,
  clients: ['clients'] as const,
  overview: ['overview'] as const,
  attention: (includeArchived: boolean) => ['attention', includeArchived] as const,
  client: (id: string) => ['client', id] as const,
  tree: (clientId: string) => ['tree', clientId] as const,
  property: (id: string) => ['property', id] as const,
  room: (id: string) => ['room', id] as const,
  rack: (id: string) => ['rack', id] as const,
  item: (id: string) => ['item', id] as const,
  drop: (id: string) => ['drop', id] as const,
  pathways: (propertyId: string) => ['pathways', propertyId] as const,
  inventory: (propertyId: string) => ['inventory', propertyId] as const,
  counts: (type: CountableType, id: string) => ['counts', type, id] as const,
  mapProperties: ['map-properties'] as const,
};

/** Every property of every client with its client's name, for the property map page. */
export function useMapProperties() {
  return useQuery({
    queryKey: keys.mapProperties,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/map/properties', mapPropertiesSchema, { signal }),
  });
}

export function useClients() {
  return useQuery({
    queryKey: keys.clients,
    queryFn: async ({ signal }) => await apiRequest('/api/clients', clientListSchema, { signal }),
  });
}

/** The dashboard's figures across every client. */
export function useOverview() {
  return useQuery({
    queryKey: keys.overview,
    queryFn: async ({ signal }) => await apiRequest('/api/overview', overviewSchema, { signal }),
  });
}

/**
 * The nodes behind the dashboard's "Needs attention" counts; archived clients
 * and properties only when asked for.
 */
export function useAttention(includeArchived = false) {
  return useQuery({
    queryKey: keys.attention(includeArchived),
    queryFn: async ({ signal }) =>
      await apiRequest(
        includeArchived
          ? `/api/attention?${SHOW_ARCHIVED_PARAM}=${SHOW_ARCHIVED_VALUE}`
          : '/api/attention',
        attentionSchema,
        { signal },
      ),
  });
}

export function useClient(id: string) {
  return useQuery({
    queryKey: keys.client(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${id}`, clientDetailSchema, { signal }),
  });
}

export function useClientTree(clientId: string | null) {
  return useQuery({
    queryKey: keys.tree(clientId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId ?? ''}/tree`, clientTreeSchema, { signal }),
    enabled: clientId !== null,
  });
}

export function useProperty(id: string) {
  return useQuery({
    queryKey: keys.property(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${id}`, propertyDetailSchema, { signal }),
  });
}

export function useInventory(propertyId: string | null) {
  return useQuery({
    queryKey: keys.inventory(propertyId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId ?? ''}/inventory`, inventorySchema, {
        signal,
      }),
    enabled: propertyId !== null,
  });
}

export function useCreateInventoryItem(propertyId: string) {
  return useInvalidatingMutation(
    async (input: ItemInput) => {
      const id = newClientId();
      return await apiRequest(`/api/properties/${propertyId}/items`, itemEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: entityOf('item', id),
          holder: 'item',
          // Inventory is where a device sits before it is put anywhere, so it
          // has no room or rack yet.
          row: stampedRow(id, {
            ...input,
            ...createdItemColumns(input),
            roomId: null,
            rackId: null,
          }),
          list: { entity: `properties/${propertyId}/inventory`, key: 'items' },
        },
      });
    },
    { done: 'Device added' },
  );
}

export function useRoom(id: string) {
  return useQuery({
    queryKey: keys.room(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/rooms/${id}`, roomDetailSchema, { signal }),
  });
}

export function useRack(id: string) {
  return useQuery({
    queryKey: keys.rack(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/racks/${id}`, rackDetailSchema, { signal }),
  });
}

export function useItem(id: string) {
  return useQuery({
    queryKey: keys.item(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/items/${id}`, itemDetailSchema, { signal }),
  });
}

export function useDrop(id: string) {
  return useQuery({
    queryKey: keys.drop(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/drops/${id}`, dropDetailSchema, { signal }),
  });
}

export function useCounts(type: CountableType, id: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.counts(type, id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/${type}/${id}/counts`, cascadeCountsSchema, { signal }),
    enabled,
  });
}

/**
 * Refetch every active query after a write. In-flight reads are canceled
 * first: TanStack reuses an initial fetch that is still running instead of
 * restarting it, so a create finishing while the first list load is still
 * in flight would otherwise show the stale list without the new node.
 */
export async function refreshAll(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries();
  // Not awaited: a form closes the moment its write succeeds; the pages
  // behind it refresh as the refetches land (on a slow machine, seconds).
  void queryClient.invalidateQueries();
}

/** What a write tells the person about itself. */
export interface MutationNotice {
  /** The toast once the write has landed, e.g. "Saved"; null for a write with nothing to confirm. */
  readonly done: string | null;
  /**
   * Toast a failure too. Only for writes whose trigger has no form or
   * confirm to show the error in; everything else reports inline.
   */
  readonly toastFailure?: boolean;
  /**
   * What to say when the write went into the queue and stood for more than
   * one change, given how many were queued. Only runs from a pattern do;
   * every other write queues one, and says so with `OFFLINE_SAVED_MESSAGE`.
   */
  readonly offlineDone?: (queued: number) => string;
}

/**
 * A mutation that refetches everything and announces itself on success.
 *
 * A write that could not reach the server goes into the offline queue
 * instead of failing (src/api/http.ts decides, from the `offline` option the
 * caller passed). The queue's running total is read before and after, so the
 * toast can say "Saved offline; will sync" rather than "Saved" without the
 * write having to report back through its own result.
 */
export function useInvalidatingMutation<TVariables, TResult>(
  mutationFn: (variables: TVariables) => Promise<TResult>,
  notice: MutationNotice,
) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn,
    onMutate: () => ({ queuedBefore: offlineState().queuedEver }),
    onSuccess: async (_result, _variables, context) => {
      const queued = offlineState().queuedEver - context.queuedBefore;
      if (queued > 0) {
        notify(notice.offlineDone?.(queued) ?? OFFLINE_SAVED_MESSAGE);
      } else if (notice.done !== null) {
        notify(notice.done);
      }
      await refreshAll(queryClient);
    },
    onError: (error) => {
      if (notice.toastFailure === true) {
        notify(describeApiFailure(error), 'error');
      }
    },
  });
}

/** The store key of a node, as the offline copy names it: `rooms/<id>`. */
export function entityOf(type: NodeType, id: string): string {
  return `${nodeSegment(type)}/${id}`;
}

/**
 * The row a create becomes while it waits for a connection: what was typed,
 * the id the client generated, and this moment's stamps. `sortOrder` is a
 * guess (only the server can count the siblings), which the first refresh
 * after the write lands replaces with the real one.
 */
export function stampedRow(id: string, fields: object): Record<string, unknown> {
  const now = new Date().toISOString();
  return { id, sortOrder: 0, createdAt: now, updatedAt: now, ...fields };
}

/**
 * What a stored device has that the input creating it does not carry, so a
 * device added with no signal is the same shape offline as the one the route
 * would have answered with: the five purchase fields an input may leave out,
 * its other MACs (none when left out), and the stock place, which a device
 * being created never has — it goes into stock through its own route alone.
 * `createItem` in worker/db/items.ts fills the same two gaps the same way.
 */
function createdItemColumns(input: ItemInput): Record<string, unknown> {
  return { ...itemPurchase(input), extraMacs: input.extraMacs ?? [], stockPlaceId: null };
}

export function useCreateClient() {
  return useInvalidatingMutation(
    async (input: ClientInput) => {
      const id = newClientId();
      return await apiRequest('/api/clients', clientEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: entityOf('client', id),
          holder: 'client',
          row: stampedRow(id, input),
        },
      });
    },
    { done: 'Client added' },
  );
}

export function useUpdateClient(id: string) {
  return useInvalidatingMutation(
    async (patch: ClientPatch) =>
      await apiRequest(`/api/clients/${id}`, clientEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: {
          effect: 'update',
          entity: entityOf('client', id),
          holder: 'client',
          row: patch,
        },
      }),
    { done: 'Saved' },
  );
}

export function useCreateProperty(clientId: string) {
  return useInvalidatingMutation(
    async (input: PropertyInput) => {
      const id = newClientId();
      return await apiRequest(`/api/clients/${clientId}/properties`, propertyEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: entityOf('property', id),
          holder: 'property',
          row: stampedRow(id, {
            ...input,
            clientId,
            latitude: null,
            longitude: null,
            placedAt: null,
          }),
          list: { entity: entityOf('client', clientId), key: 'properties' },
        },
      });
    },
    { done: 'Property added' },
  );
}

export function useUpdateProperty(id: string) {
  return useInvalidatingMutation(
    async (patch: PropertyPatch) =>
      await apiRequest(`/api/properties/${id}`, propertyEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: {
          effect: 'update',
          entity: entityOf('property', id),
          holder: 'property',
          row: patch,
        },
      }),
    { done: 'Saved' },
  );
}

export function useCreateRoom(parent: { propertyId: string } | { roomId: string }) {
  const inProperty = 'propertyId' in parent;
  const path = inProperty
    ? `/api/properties/${parent.propertyId}/rooms`
    : `/api/rooms/${parent.roomId}/rooms`;
  return useInvalidatingMutation(
    async (input: RoomInput) => {
      const id = newClientId();
      return await apiRequest(path, roomEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: entityOf('room', id),
          holder: 'room',
          row: stampedRow(id, {
            ...input,
            propertyId: inProperty ? parent.propertyId : '',
            parentRoomId: inProperty ? null : parent.roomId,
          }),
          list: {
            entity: inProperty
              ? entityOf('property', parent.propertyId)
              : entityOf('room', parent.roomId),
            key: 'rooms',
          },
        },
      });
    },
    { done: 'Room added' },
  );
}

export function useUpdateRoom(id: string) {
  return useInvalidatingMutation(
    async (patch: RoomPatch) =>
      await apiRequest(`/api/rooms/${id}`, roomEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: { effect: 'update', entity: entityOf('room', id), holder: 'room', row: patch },
      }),
    { done: 'Saved' },
  );
}

export function useCreateRack(roomId: string) {
  return useInvalidatingMutation(
    async (input: RackInput) => {
      const id = newClientId();
      return await apiRequest(`/api/rooms/${roomId}/racks`, rackEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: entityOf('rack', id),
          holder: 'rack',
          row: stampedRow(id, { ...input, roomId }),
          list: { entity: entityOf('room', roomId), key: 'racks' },
        },
      });
    },
    { done: 'Rack added' },
  );
}

export function useUpdateRack(id: string) {
  return useInvalidatingMutation(
    async (patch: RackPatch) =>
      await apiRequest(`/api/racks/${id}`, rackEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
        offline: { effect: 'update', entity: entityOf('rack', id), holder: 'rack', row: patch },
      }),
    { done: 'Saved' },
  );
}

export function useReorderRack(id: string) {
  return useInvalidatingMutation(
    async (itemIds: readonly string[]) =>
      await apiRequest(`/api/racks/${id}/order`, rackItemsSchema, {
        method: 'PUT',
        body: { itemIds },
      }),
    // The move up/down arrows have nowhere to show a failure.
    { done: 'Order saved', toastFailure: true },
  );
}

// Rack reservations: create, edit, and release a reserved unit range. Each
// write invalidates every query, so the rack detail refetches with the new
// reservations drawn on its elevation.
export function useCreateReservation(rackId: string) {
  return useInvalidatingMutation(
    async (input: RackReservationInput) =>
      await apiRequest(`/api/racks/${rackId}/reservations`, rackReservationEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Units reserved' },
  );
}

export function useUpdateReservation(id: string) {
  return useInvalidatingMutation(
    async (patch: RackReservationPatch) =>
      await apiRequest(`/api/reservations/${id}`, rackReservationEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: 'Saved' },
  );
}

export function useDeleteReservation() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/reservations/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Reservation released', toastFailure: true },
  );
}

export function useCreateItem(
  container: { roomId: string } | { rackId: string },
  options: { readonly allowReserved?: boolean } = {},
) {
  const inRoom = 'roomId' in container;
  const base = inRoom
    ? `/api/rooms/${container.roomId}/items`
    : `/api/racks/${container.rackId}/items`;
  // A rack add may override a reservation with a query flag.
  const path = options.allowReserved === true ? `${base}?allowReserved=true` : base;
  return useInvalidatingMutation(
    async (input: ItemInput) => {
      const id = newClientId();
      return await apiRequest(path, itemEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: {
          effect: 'create',
          entity: entityOf('item', id),
          holder: 'item',
          row: stampedRow(id, {
            ...input,
            ...createdItemColumns(input),
            roomId: inRoom ? container.roomId : null,
            rackId: inRoom ? null : container.rackId,
          }),
          list: {
            entity: inRoom
              ? entityOf('room', container.roomId)
              : entityOf('rack', container.rackId),
            key: 'items',
          },
        },
      });
    },
    { done: 'Device added' },
  );
}

/**
 * Edit one device: the one request every edit of a device makes — its form, its
 * ports, and the Resources bulk edit — so each is queued offline, audited, and
 * ruled on exactly alike.
 */
export async function patchItem(id: string, patch: ItemPatch) {
  return await apiRequest(`/api/items/${id}`, itemMoveResultSchema, {
    method: 'PATCH',
    body: patch,
    offline: {
      effect: 'update',
      entity: entityOf('item', id),
      holder: 'item',
      row: patch,
      // Nothing was broken here: the links and feeds this device knows of
      // are unchanged. The real counts arrive when the edit lands.
      extra: { brokenLinks: 0, brokenFeeds: 0 },
    },
  });
}

export function useUpdateItem(id: string) {
  return useInvalidatingMutation(async (patch: ItemPatch) => await patchItem(id, patch), {
    done: 'Saved',
  });
}

// A sealed record — a device's credentials at /api/items/:id/credentials, a
// property's access codes at /api/properties/:id/access — is read by a
// reveal and written whole; the same three hooks serve both, given the path.

/** Reveal a sealed record; a mutation, so the values never sit in the cache. */
export function useRevealSealed<TReply>(path: string, reply: Parser<TReply>) {
  return useInvalidatingMutation(
    async () => await apiRequest(path, reply),
    // A reveal shows its result in place; there is nothing to confirm.
    { done: null },
  );
}

/** Save a sealed record whole; the form has already checked it against its schema. */
export function useSaveSealed(path: string, done: string) {
  return useInvalidatingMutation(
    async (record: object) =>
      await apiRequest(path, credentialStatusSchema, { method: 'PUT', body: record }),
    { done },
  );
}

export function useDeleteSealed(path: string, done: string) {
  return useInvalidatingMutation(
    async () => {
      await apiRequest(path, NO_CONTENT, { method: 'DELETE' });
    },
    { done },
  );
}

/** Move one device: the request the move form, the tree's drag, and the bulk edit share. */
export async function moveItem(id: string, destination: ItemMove) {
  return await apiRequest(`/api/items/${id}/move`, itemMoveResultSchema, {
    method: 'POST',
    body: destination,
  });
}

export function useMoveItem(id: string) {
  return useInvalidatingMutation(async (destination: ItemMove) => await moveItem(id, destination), {
    done: 'Moved',
  });
}

/** What adding one run to a room means to the copy on the device. */
function dropCreate(roomId: string, id: string, input: CableDropInput): OfflineWrite {
  return {
    effect: 'create',
    entity: entityOf('drop', id),
    holder: 'drop',
    row: stampedRow(id, { ...input, roomId }),
    list: { entity: entityOf('room', roomId), key: 'drops' },
  };
}

export function useCreateDrop(roomId: string) {
  return useInvalidatingMutation(
    async (input: CableDropInput) => {
      const id = newClientId();
      return await apiRequest(`/api/rooms/${roomId}/drops`, dropEnvelopeSchema, {
        method: 'POST',
        body: { ...input, id },
        offline: dropCreate(roomId, id, input),
      });
    },
    { done: 'Cable run added' },
  );
}

/** The labels the room's kept copy already carries; empty when it holds no such room. */
async function keptDropLabels(roomId: string): Promise<Set<string>> {
  const kept = await getEntity(entityOf('room', roomId));
  const body = kept?.body;
  const drops =
    typeof body === 'object' && body !== null ? (body as { drops?: unknown }).drops : undefined;
  if (!Array.isArray(drops)) {
    return new Set();
  }
  return new Set(
    drops.flatMap((drop: unknown) => {
      const { label } = drop as { label?: unknown };
      return typeof label === 'string' ? [label] : [];
    }),
  );
}

/**
 * The runs a pattern makes, with no signal.
 *
 * The batch route needs a connection only because the server named the runs
 * and numbered them; `dropBatchRows` already works out every field of every
 * run here, and every single-run create takes the id the device generated.
 * So the one request becomes one queued "Add run" per row, in the order the
 * pattern makes them, each with its own id and idempotency key and the same
 * effect on the copy that adding a run by hand has — which is why the runs
 * appear on the page at once and replay exactly once when the signal
 * returns.
 *
 * The label check the route makes before it writes anything is made here
 * first, against the room in the copy, and in the route's own words: a
 * label the room already has refuses the whole batch with nothing queued,
 * rather than queueing runs the server will refuse one by one later.
 */
async function queueDropBatch(roomId: string, input: DropBatchInput): Promise<unknown> {
  const rows = dropBatchRows(input);
  const taken = await keptDropLabels(roomId);
  for (const row of rows) {
    if (taken.has(row.label)) {
      throw new ApiError(
        HTTP_STATUS.CONFLICT,
        API_ERROR.CONFLICT,
        `A run labeled ${row.label} already exists in this room`,
      );
    }
  }
  const drops: unknown[] = [];
  for (const row of rows) {
    const id = newClientId();
    const reply = await queueWrite(
      { method: 'POST', path: `/api/rooms/${roomId}/drops`, body: { ...row, id }, form: undefined },
      dropCreate(roomId, id, row),
    );
    drops.push((reply as { drop: unknown }).drop);
  }
  return { drops };
}

/** Runs from a pattern: one request, `count` drops, announced by how many were made. */
export function useCreateDropBatch(roomId: string) {
  return useInvalidatingMutation(
    async (input: DropBatchInput) =>
      await apiRequest(`/api/rooms/${roomId}/drops/batch`, dropBatchResultSchema, {
        method: 'POST',
        body: input,
        offline: async () => await queueDropBatch(roomId, input),
      }),
    {
      done: 'Runs added',
      offlineDone: (queued) => offlineSavedMany(queued, 'run', 'runs'),
    },
  );
}

/** Edit one run: the request its form and the Resources bulk edit share, queued offline alike. */
export async function patchDrop(id: string, patch: CableDropPatch) {
  return await apiRequest(`/api/drops/${id}`, dropEnvelopeSchema, {
    method: 'PATCH',
    body: patch,
    offline: { effect: 'update', entity: entityOf('drop', id), holder: 'drop', row: patch },
  });
}

export function useUpdateDrop(id: string) {
  return useInvalidatingMutation(async (patch: CableDropPatch) => await patchDrop(id, patch), {
    done: 'Saved',
  });
}

// Tester readings and pathways. Both write online only — a reading or a pathway
// change is not something a technician queues offline — so neither passes an
// `offline` option; a write with no connection simply reports the failure.
// Every write invalidates the cache, so the run page (which carries its
// readings and pathways) and the pathways page refetch.

/** Record a tester's reading against a run; the run's rolled-up verdict follows. */
export function useAddReading(dropId: string) {
  return useInvalidatingMutation(
    async (input: CableReadingInput) =>
      await apiRequest(`/api/drops/${dropId}/readings`, dropReadingsSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Reading recorded' },
  );
}

export function useDeleteReading(dropId: string) {
  return useInvalidatingMutation(
    async (readingId: string) =>
      await apiRequest(`/api/drops/${dropId}/readings/${readingId}`, dropReadingsSchema, {
        method: 'DELETE',
      }),
    { done: 'Reading removed' },
  );
}

export function usePathways(propertyId: string | null) {
  return useQuery({
    queryKey: keys.pathways(propertyId ?? ''),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId ?? ''}/pathways`, pathwayListSchema, {
        signal,
      }),
    enabled: propertyId !== null,
  });
}

export function useCreatePathway(propertyId: string) {
  return useInvalidatingMutation(
    async (input: PathwayInput) =>
      await apiRequest(`/api/properties/${propertyId}/pathways`, pathwayEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Pathway added' },
  );
}

export function useUpdatePathway(id: string) {
  return useInvalidatingMutation(
    async (patch: PathwayPatch) =>
      await apiRequest(`/api/pathways/${id}`, pathwayEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: 'Saved' },
  );
}

export function useDeletePathway() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/pathways/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Pathway removed' },
  );
}

/** Thread a run through a pathway, or take it out again. */
export function useAddRunToPathway(pathwayId: string) {
  return useInvalidatingMutation(
    async (dropId: string) =>
      await apiRequest(`/api/pathways/${pathwayId}/runs`, pathwayEnvelopeSchema, {
        method: 'POST',
        body: { dropId },
      }),
    { done: 'Run added to pathway' },
  );
}

export function useRemoveRunFromPathway(pathwayId: string) {
  return useInvalidatingMutation(
    async (dropId: string) =>
      await apiRequest(`/api/pathways/${pathwayId}/runs/${dropId}`, pathwayEnvelopeSchema, {
        method: 'DELETE',
      }),
    { done: 'Run removed from pathway' },
  );
}

export type DeletableType = 'clients' | 'properties' | 'rooms' | 'racks' | 'items' | 'drops';

/**
 * Delete a node. `onDeleted` runs at the hook level, before the cache is
 * invalidated: the invalidation refetches the deleted node (404), which
 * unmounts the page that owns the delete button, and TanStack drops
 * `mutate`-level callbacks for unmounted callers — so navigating from a
 * `mutate` callback would silently never happen.
 */
export function useDeleteNode(type: DeletableType, id: string, onDeleted: () => void) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn: async () => {
      await apiRequest(`/api/${type}/${id}`, NO_CONTENT, {
        method: 'DELETE',
        offline: { effect: 'delete', entity: `${type}/${id}`, holder: '', row: {} },
      });
    },
    onMutate: () => ({ queuedBefore: offlineState().queuedEver }),
    onSuccess: async (_result, _variables, context) => {
      onDeleted();
      notify(offlineState().queuedEver > context.queuedBefore ? OFFLINE_SAVED_MESSAGE : 'Deleted');
      await refreshAll(queryClient);
    },
  });
}

// Links between devices are read per client (the rules need the whole
// tree anyway) and written like every other node: refetch everything.

export function useConnections(clientId: string | null) {
  return useQuery({
    queryKey: keys.connections(clientId ?? ''),
    enabled: clientId !== null,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId ?? ''}/connections`, connectionListSchema, {
        signal,
      }),
  });
}

export function useCreateConnection(clientId: string) {
  return useInvalidatingMutation(
    async (input: ConnectionInput) =>
      await apiRequest(`/api/clients/${clientId}/connections`, connectionEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Linked' },
  );
}

export function useDeleteConnection() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/connections/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    // The unlink confirms close as soon as they are answered.
    { done: 'Unlinked', toastFailure: true },
  );
}

/** Change a link's label, status, cable, or notes; its ends stay as linked. */
/** Edit one link: the request its sheet and the Resources bulk edit share. */
export async function patchConnection(id: string, patch: ConnectionPatch) {
  return await apiRequest(`/api/connections/${id}`, connectionEnvelopeSchema, {
    method: 'PATCH',
    body: patch,
  });
}

export function useUpdateConnection(id: string) {
  return useInvalidatingMutation(
    async (patch: ConnectionPatch) => await patchConnection(id, patch),
    { done: 'Link saved' },
  );
}

// LAG and mirror groups are read as part of the client tree and written like
// every other node: refetch everything. The device page reads them off the
// tree, so there is no separate query to keep in step.

export function useCreatePortGroup(clientId: string) {
  return useInvalidatingMutation(
    async (input: PortGroupInput) =>
      await apiRequest(`/api/clients/${clientId}/port-groups`, portGroupEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Group added' },
  );
}

export function useDeletePortGroup() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/port-groups/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Group removed', toastFailure: true },
  );
}

export type DuplicableType = 'rooms' | 'racks' | 'items';

const duplicateReplySchema = z.object({
  room: z.optional(z.object({ id: idSchema })),
  rack: z.optional(z.object({ id: idSchema })),
  item: z.optional(z.object({ id: idSchema })),
});

/** Copy a room, rack, or item beside the original; resolves to the copy's id. */
export function useDuplicateNode(type: DuplicableType, id: string) {
  return useInvalidatingMutation(
    async () => {
      const reply = await apiRequest(`/api/${type}/${id}/duplicate`, duplicateReplySchema, {
        method: 'POST',
      });
      const copy = reply.room ?? reply.rack ?? reply.item;
      if (copy === undefined) {
        throw new Error('The copy came back without an id');
      }
      return copy.id;
    },
    // The Duplicate button stands alone on a row or in a menu: no error surface.
    { done: 'Copied', toastFailure: true },
  );
}

/** Move any item (the tree's drag-and-drop names the item at drop time). */
export function useMoveItemById() {
  return useInvalidatingMutation(
    async ({ id, destination }: { readonly id: string; readonly destination: ItemMove }) =>
      await moveItem(id, destination),
    { done: 'Moved' },
  );
}
