// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { ClientIndex } from './connections.ts';
import type { ItemType } from './item-types.ts';
import type { Item } from './schemas/item.ts';
import type { StackMember, SwitchStack, SwitchStackInput } from './schemas/switch-stack.ts';

// The rules and the words of a switch stack, shared by the form (which offers
// only valid choices), the Worker (which refuses the rest), and the displays:
// the switch's page, the rack drawing's badge, and the topology, which draws a
// stack as one node. Pure: no database, no DOM.

/** The device types a stack is made of. */
const STACKABLE_TYPES: ReadonlySet<ItemType> = new Set<ItemType>(['switch']);

export function isStackable(type: ItemType): boolean {
  return STACKABLE_TYPES.has(type);
}

/** The stack a switch is in, or undefined when it is in none. */
export function stackOf(stacks: readonly SwitchStack[], itemId: string): SwitchStack | undefined {
  return stacks.find((stack) => stack.members.some((member) => member.itemId === itemId));
}

/** The members in stack order, position 1 first. */
export function stackMembers(stack: Pick<SwitchStack, 'members'>): StackMember[] {
  return stack.members.toSorted((a, b) => a.position - b.position);
}

/** The member that runs the stack; undefined only for a record the rules never let in. */
export function stackMaster(stack: Pick<SwitchStack, 'members'>): StackMember | undefined {
  return stack.members.find((member) => member.master);
}

/**
 * "Core stack 2/3", or "Core stack 1/3 · master": where a switch sits in its
 * stack, for the badge on the rack drawing; '' for a switch in no stack.
 */
export function stackBadge(stacks: readonly SwitchStack[], itemId: string): string {
  const stack = stackOf(stacks, itemId);
  const member = stack?.members.find((entry) => entry.itemId === itemId);
  if (stack === undefined || member === undefined) {
    return '';
  }
  const place = `${stack.name} ${String(member.position)}/${String(stack.members.length)}`;
  return member.master ? `${place} · master` : place;
}

/** Why a stack cannot be saved: a rule refused it (400), or a switch is already stacked (409). */
export interface StackRefusal {
  readonly reason: string;
  readonly kind: 'rule' | 'clash';
}

function rule(reason: string): StackRefusal {
  return { reason, kind: 'rule' };
}

function nameOf(index: ClientIndex, itemId: string): string {
  return index.items.get(itemId)?.name ?? 'A removed device';
}

/**
 * The reason a stack cannot be saved as given, or null when it can: every
 * member a switch of this client, each once, at one property; positions held
 * once; exactly one master; and no switch already in another stack (`stackId`
 * is the stack being edited, whose own members are not a clash).
 */
export function stackRefusal(
  index: ClientIndex,
  stacks: readonly SwitchStack[],
  input: SwitchStackInput,
  stackId: string | null,
): StackRefusal | null {
  const properties = new Set<string>();
  for (const member of input.members) {
    const item = index.items.get(member.itemId);
    if (item === undefined) {
      return rule('One of the switches does not exist at this client');
    }
    if (!isStackable(item.type)) {
      return rule(`${item.name} is not a switch`);
    }
    properties.add(index.placements.get(item.id)?.propertyId ?? '');
  }
  if (new Set(input.members.map((member) => member.itemId)).size !== input.members.length) {
    return rule('A switch is in a stack once');
  }
  if (new Set(input.members.map((member) => member.position)).size !== input.members.length) {
    return rule('Each member of a stack has its own position');
  }
  if (input.members.filter((member) => member.master).length !== 1) {
    return rule('A stack has one master');
  }
  if (properties.size !== 1 || properties.has('')) {
    return rule('The switches of a stack are at one property');
  }
  for (const member of input.members) {
    const other = stackOf(stacks, member.itemId);
    if (other !== undefined && other.id !== stackId) {
      return {
        reason: `${nameOf(index, member.itemId)} is already in ${other.name}`,
        kind: 'clash',
      };
    }
  }
  return null;
}

/**
 * The switches a stack with `anchorId` in it can take: switches at the same
 * property in no other stack, the anchor first, then by name. `stackId` is the
 * stack being edited, whose members stay offered.
 */
export function stackCandidates(
  index: ClientIndex,
  stacks: readonly SwitchStack[],
  anchorId: string,
  stackId: string | null,
): Item[] {
  const property = index.placements.get(anchorId)?.propertyId;
  const out: Item[] = [];
  for (const item of index.items.values()) {
    const other = stackOf(stacks, item.id);
    if (
      isStackable(item.type) &&
      index.placements.get(item.id)?.propertyId === property &&
      (other === undefined || other.id === stackId)
    ) {
      out.push(item);
    }
  }
  return out.toSorted(
    (a, b) => Number(b.id === anchorId) - Number(a.id === anchorId) || a.name.localeCompare(b.name),
  );
}

/** "Core stack: SW1 (master), SW2, SW3", as the history writes it. */
export function describeStack(
  index: ClientIndex,
  stack: Pick<SwitchStack, 'name' | 'members'>,
): string {
  const members = stackMembers(stack).map(
    (member) => `${nameOf(index, member.itemId)}${member.master ? ' (master)' : ''}`,
  );
  return `${stack.name}: ${members.join(', ')}`;
}
