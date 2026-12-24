// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { STACK_MAX_MEMBERS, STACK_MIN_MEMBERS, STACK_NAME_MAX_LENGTH } from '../constants.ts';
import { idSchema, timestampSchema } from './common.ts';

// A switch stack (migration 0100): an ordered set of switches that act as one —
// NetBox's virtual chassis. It belongs to a client; each member is a switch of
// that client at one property, with its position in the stack, and exactly one
// member is the master. The rules that depend on the client's devices live in
// shared/switch-stacks.ts, shared by the form and the Worker.

const positionSchema = z.int().check(z.gte(1), z.lte(STACK_MAX_MEMBERS));

/** One switch in a stack: which, its number in the stack, and whether it runs the stack. */
export const stackMemberSchema = z.object({
  itemId: idSchema,
  position: positionSchema,
  master: z.boolean(),
});
export type StackMember = z.infer<typeof stackMemberSchema>;

export const switchStackSchema = z.object({
  id: idSchema,
  clientId: idSchema,
  name: z.string(),
  /** In stack order, position 1 first. */
  members: z.array(stackMemberSchema),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type SwitchStack = z.infer<typeof switchStackSchema>;

/** POST /api/clients/:id/stacks and PUT /api/stacks/:id: the whole stack, members and all. */
export const switchStackInputSchema = z.strictObject({
  name: z.string().check(z.trim(), z.minLength(1, 'Required'), z.maxLength(STACK_NAME_MAX_LENGTH)),
  members: z
    .array(stackMemberSchema)
    .check(
      z.minLength(STACK_MIN_MEMBERS, `A stack is ${String(STACK_MIN_MEMBERS)} switches or more`),
      z.maxLength(STACK_MAX_MEMBERS),
    ),
});
export type SwitchStackInput = z.infer<typeof switchStackInputSchema>;

export const switchStackEnvelopeSchema = z.object({ stack: switchStackSchema });
