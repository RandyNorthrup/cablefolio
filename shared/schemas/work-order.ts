// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  WORK_ORDER_ASSIGNEE_MAX_LENGTH,
  WORK_ORDER_CLOSE_REASON_MAX_LENGTH,
  WORK_ORDER_LINE_NOTE_MAX_LENGTH,
  WORK_ORDER_NOTES_MAX_LENGTH,
  WORK_ORDER_TITLE_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import {
  dateSchema,
  idSchema,
  pathSchema,
  ticketRefSchema,
  ticketUrlSchema,
  timestampSchema,
} from './common.ts';
import { signoffSchema } from './signoff.ts';
import { shownName } from './user.ts';

// A work order: a planned change on a property — pull these runs, fit these
// devices, walk this checklist — as one record with a state, a day, whoever is
// doing it, notes, and the lines it is made of. Each line names one subject
// already on the map (a device, a cable run, or a checklist) and whether it is
// done; the material list is worked out from the lines. Completing the order
// from the app marks every line done and installs the planned devices it lists,
// so the map catches up with the site in one action.

export const WORK_ORDER_STATES = ['planned', 'in_progress', 'done', 'cancelled'] as const;
export type WorkOrderState = (typeof WORK_ORDER_STATES)[number];
export const workOrderStateSchema = z.enum(WORK_ORDER_STATES);
export const WORK_ORDER_STATE_LABELS: Readonly<Record<WorkOrderState, string>> = commonRecord({
  planned: 'label.work_order_state.planned',
  in_progress: 'label.work_order_state.in_progress',
  done: 'label.work_order_state.done',
  cancelled: 'label.work_order_state.cancelled',
});
export const DEFAULT_WORK_ORDER_STATE: WorkOrderState = 'planned';

export const WORK_ORDER_LINE_KINDS = ['item', 'drop', 'checklist'] as const;
export type WorkOrderLineKind = (typeof WORK_ORDER_LINE_KINDS)[number];
export const workOrderLineKindSchema = z.enum(WORK_ORDER_LINE_KINDS);
export const WORK_ORDER_LINE_KIND_LABELS: Readonly<Record<WorkOrderLineKind, string>> =
  commonRecord({
    item: 'label.work_order_line_kind.item',
    drop: 'label.work_order_line_kind.drop',
    checklist: 'label.work_order_line_kind.checklist',
  });

const titleSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(WORK_ORDER_TITLE_MAX_LENGTH));
const assigneeSchema = z.string().check(z.trim(), z.maxLength(WORK_ORDER_ASSIGNEE_MAX_LENGTH));
const notesSchema = z.string().check(z.trim(), z.maxLength(WORK_ORDER_NOTES_MAX_LENGTH));
const lineNoteSchema = z.string().check(z.trim(), z.maxLength(WORK_ORDER_LINE_NOTE_MAX_LENGTH));
const closeReasonSchema = z
  .string()
  .check(z.trim(), z.maxLength(WORK_ORDER_CLOSE_REASON_MAX_LENGTH));

export const workOrderSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  title: z.string(),
  state: workOrderStateSchema,
  /** The day the work is planned for, or null. */
  scheduledOn: z.nullable(dateSchema),
  /** Who is doing it, as typed; '' when nobody is named yet. */
  assignee: z.string(),
  notes: z.string(),
  /** Who made the order; null once their account is removed. */
  userId: z.nullable(idSchema),
  username: z.string(),
  displayName: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /** Set when the order is completed from the app; null until then. */
  completedAt: z.nullable(timestampSchema),
  /** Reason recorded when closed with records neither edited nor verified since opening. */
  closeReason: z._default(z.string(), ''),
  /** Optional external PSA ticket code; '' when unlinked. */
  ticketRef: z._default(z.string(), ''),
  /** Optional http(s) deep link to the external PSA ticket; '' when absent. */
  ticketUrl: z._default(z.string(), ''),
});
export type WorkOrder = z.infer<typeof workOrderSchema>;

/** An order as the property page lists it: the row plus how many lines are done. */
export const workOrderSummarySchema = z.object({
  ...workOrderSchema.shape,
  done: z.int(),
  total: z.int(),
  /** When the standing customer sign-off was given; null while unsigned. */
  signedOffAt: z._default(z.nullable(timestampSchema), null),
});
export type WorkOrderSummary = z.infer<typeof workOrderSummarySchema>;

export const workOrderListSchema = z.object({
  /** Oldest first, the order they were made in. */
  workOrders: z.array(workOrderSummarySchema),
});

/**
 * What a line points at, as the page and the report name it. The subject
 * is on the map already; the line only says it is part of this work. A
 * device carries what the material list groups by, a run its cable, a
 * checklist how far along it is.
 */
export const workOrderSubjectSchema = z.object({
  kind: workOrderLineKindSchema,
  id: idSchema,
  name: z.string(),
  /** The subject's own standing: a device's status, a run's, or '' for a checklist. */
  status: z.string(),
  item: z.optional(z.object({ type: z.string(), make: z.string(), model: z.string() })),
  drop: z.optional(
    z.object({
      cableType: z.string(),
      lengthValue: z.nullable(z.number()),
      lengthUnit: z.string(),
    }),
  ),
  /** A checklist's steps: resolved (N/A included), N/A, and all. */
  checklist: z.optional(z.object({ done: z.int(), na: z._default(z.int(), 0), total: z.int() })),
  /** When the subject record itself was last edited, for the close gate. */
  updatedAt: z.optional(z.nullable(timestampSchema)),
  /** When the device or cable run was last verified on site, for the close gate. */
  verifiedAt: z.optional(z.nullable(timestampSchema)),
});
export type WorkOrderSubject = z.infer<typeof workOrderSubjectSchema>;

export const workOrderLineSchema = z.object({
  id: idSchema,
  workOrderId: idSchema,
  /** 0-based order within the work order. */
  position: z.int(),
  kind: workOrderLineKindSchema,
  subjectId: idSchema,
  note: z.string(),
  done: z.boolean(),
  createdAt: timestampSchema,
});

export const workOrderLineViewSchema = z.object({
  ...workOrderLineSchema.shape,
  subject: workOrderSubjectSchema,
});
export type WorkOrderLineView = z.infer<typeof workOrderLineViewSchema>;

/** One row of the material list: what to bring, how many, and a detail (the type, or the cable length). */
export const materialRowSchema = z.object({
  label: z.string(),
  count: z.int(),
  detail: z.string(),
});
export type MaterialRow = z.infer<typeof materialRowSchema>;

/**
 * The work order page: the order, its lines in order, the material list, every
 * customer sign-off it has had (the standing one first), and the property's
 * path.
 */
export const workOrderDetailSchema = z.object({
  workOrder: workOrderSchema,
  lines: z.array(workOrderLineViewSchema),
  materials: z.array(materialRowSchema),
  signoffs: z._default(z.array(signoffSchema), []),
  path: pathSchema,
});
export type WorkOrderDetail = z.infer<typeof workOrderDetailSchema>;

export const workOrderEnvelopeSchema = z.object({ workOrder: workOrderSchema });
export const workOrderLineEnvelopeSchema = z.object({ line: workOrderLineViewSchema });

/** POST /api/work-orders/:id/complete: verify listed records or record why any remain untouched. */
export const workOrderCompleteInputSchema = z.strictObject({
  /** Work-order line IDs (devices or cable runs) confirmed accurate as documented. */
  verifyLineIds: z._default(z.array(idSchema), []),
  /** Explanation required when any listed record stays neither edited nor verified. */
  reason: z._default(closeReasonSchema, ''),
});
export type WorkOrderCompleteInput = z.infer<typeof workOrderCompleteInputSchema>;

/** What completing an order did: the order as it stands, devices installed, and subjects verified. */
export const workOrderCompletionSchema = z.object({
  workOrder: workOrderSchema,
  installed: z.array(idSchema),
  verified: z._default(z.array(idSchema), []),
});
export type WorkOrderCompletion = z.infer<typeof workOrderCompletionSchema>;

const workOrderFields = {
  title: titleSchema,
  state: workOrderStateSchema,
  scheduledOn: z.nullable(dateSchema),
  assignee: assigneeSchema,
  notes: notesSchema,
  ticketRef: ticketRefSchema,
  ticketUrl: ticketUrlSchema,
};

export const workOrderInputSchema = z.strictObject({
  ...workOrderFields,
  state: z._default(workOrderFields.state, DEFAULT_WORK_ORDER_STATE),
  scheduledOn: z._default(workOrderFields.scheduledOn, null),
  assignee: z._default(workOrderFields.assignee, ''),
  notes: z._default(workOrderFields.notes, ''),
  ticketRef: z._default(workOrderFields.ticketRef, ''),
  ticketUrl: z._default(workOrderFields.ticketUrl, ''),
});
export type WorkOrderInput = z.infer<typeof workOrderInputSchema>;

export const workOrderPatchSchema = z.partial(
  z.strictObject({
    ...workOrderFields,
    closeReason: closeReasonSchema,
  }),
);
export type WorkOrderPatch = z.infer<typeof workOrderPatchSchema>;

export const workOrderLineInputSchema = z.strictObject({
  kind: workOrderLineKindSchema,
  subjectId: idSchema,
  note: z._default(lineNoteSchema, ''),
});
export type WorkOrderLineInput = z.infer<typeof workOrderLineInputSchema>;

export const workOrderLinePatchSchema = z.strictObject({
  done: z.optional(z.boolean()),
  note: z.optional(lineNoteSchema),
  /** Move the line to this 0-based place; past the end means last. */
  position: z.optional(z.int().check(z.gte(0))),
});
export type WorkOrderLinePatch = z.infer<typeof workOrderLinePatchSchema>;

/** "3 of 5 done", or that nothing is listed yet. */
export function workOrderProgress(order: Pick<WorkOrderSummary, 'done' | 'total'>): string {
  return order.total === 0
    ? 'Nothing listed yet'
    : `${String(order.done)} of ${String(order.total)} done`;
}

/**
 * "Planned · Signed off · 2026-09-12 · Ana · by Randy N": what a row says under
 * the title. The day is the stored one: the list draws this line with
 * NodeList's row text, which writes each stored day in it as the reader's
 * locale does and keeps it on one line.
 */
export function workOrderSubtitle(order: WorkOrderSummary): string {
  return [
    WORK_ORDER_STATE_LABELS[order.state],
    order.signedOffAt === null ? '' : 'Signed off',
    order.ticketRef === '' ? '' : `Ticket ${order.ticketRef}`,
    order.scheduledOn ?? '',
    order.assignee,
    `by ${shownName(order)}`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}
