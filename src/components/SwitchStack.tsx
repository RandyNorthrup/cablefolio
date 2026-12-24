// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { type ClientIndex, indexClient } from '../../shared/connections.ts';
import {
  type SwitchStack as Stack,
  type SwitchStackInput,
  switchStackInputSchema,
} from '../../shared/schemas/switch-stack.ts';
import {
  isStackable,
  stackCandidates,
  stackMaster,
  stackMembers,
  stackOf,
  stackRefusal,
} from '../../shared/switch-stacks.ts';
import { useCreateStack, useDeleteStack, useUpdateStack } from '../api/stacks.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useDirty } from './form/use-dirty.ts';
import { type FormMutation, useSubmit } from './form/use-submit.ts';
import editor from './forms/editor.module.css';
import { Icon } from './Icon.tsx';
import { MoveUpDown } from './RowAction.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import styles from './SwitchStack.module.css';
import type { Item } from '../../shared/schemas/item.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';

// A switch's stack: the ordered set of switches it acts as one with — NetBox's
// virtual chassis — shown on every member's page with each member's position
// and which one is the master. The same form makes a stack from this switch and
// edits one it is in: the switches in order, the master, and the name; the
// shared rules decide what may be saved, here and on the Worker.

interface SwitchStackProps {
  readonly item: Item;
  readonly tree: ClientTree | undefined;
}

interface StackFormProps {
  readonly index: ClientIndex;
  readonly stacks: readonly Stack[];
  /** The switch whose page the form is on; it starts as the stack's first member. */
  readonly anchor: Item;
  /** The stack being edited, or null to make one. */
  readonly stack: Stack | null;
  readonly mutation: FormMutation<SwitchStackInput>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

const NONE = '';

function nameOf(index: ClientIndex, itemId: string): string {
  return index.items.get(itemId)?.name ?? 'A removed device';
}

function StackForm({ index, stacks, anchor, stack, mutation, onSaved, onCancel }: StackFormProps) {
  const ordered = stack === null ? [] : stackMembers(stack);
  const [name, setName] = useState(stack?.name ?? '');
  const [members, setMembers] = useState<readonly string[]>(
    stack === null ? [anchor.id] : ordered.map((member) => member.itemId),
  );
  const [master, setMaster] = useState(
    (stack === null ? undefined : stackMaster(stack))?.itemId ?? anchor.id,
  );
  const [problem, setProblem] = useState<string | undefined>();
  const { errors, pending, submit } = useSubmit(switchStackInputSchema, mutation);
  const dirty = useDirty({ name, members, master });
  const offered = stackCandidates(index, stacks, anchor.id, stack?.id ?? null).filter(
    (item) => !members.includes(item.id),
  );
  const move = (at: number, by: number) => {
    setMembers((current) => {
      const next = [...current];
      const [moved] = next.splice(at, 1);
      if (moved !== undefined) {
        next.splice(at + by, 0, moved);
      }
      return next;
    });
  };
  const build = (): SwitchStackInput => ({
    name: name.trim(),
    members: members.map((itemId, at) => ({
      itemId,
      position: at + 1,
      master: itemId === master,
    })),
  });
  return (
    <FormFrame
      submitLabel={stack === null ? 'Make a stack' : 'Save stack'}
      pending={pending}
      errors={errors}
      dirty={dirty}
      onCancel={onCancel}
      onSubmit={() => {
        const value = build();
        const refusal =
          value.members.length < 2 ? null : stackRefusal(index, stacks, value, stack?.id ?? null);
        setProblem(refusal?.reason);
        if (refusal === null) {
          submit(value, onSaved);
        }
      }}
    >
      <TextField
        label={t('switch_stack.stack_name')}
        value={name}
        onChange={setName}
        error={errors['name']}
        required
        hint={t('switch_stack.what_the_site_calls_it')}
      />
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('switch_stack.members_in_stack_order')}</legend>
        <ol className={surfaces['rows']} aria-label={t('switch_stack.members_in_stack_order_2')}>
          {members.map((itemId, at) => {
            const member = nameOf(index, itemId);
            return (
              <li key={itemId} className={surfaces['row']}>
                <span className={styles['position']}>{at + 1}</span>
                <span className={styles['name']}>{member}</span>
                <span className={styles['controls']}>
                  <MoveUpDown
                    subject={member}
                    index={at}
                    count={members.length}
                    onMove={(by) => {
                      move(at, by);
                    }}
                  />
                  <button
                    className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${buttons['small'] ?? ''}`}
                    type="button"
                    aria-label={`Take ${member} out of the stack`}
                    disabled={members.length === 1}
                    onClick={() => {
                      setMembers((current) => current.filter((entry) => entry !== itemId));
                      if (master === itemId) {
                        setMaster(members.find((entry) => entry !== itemId) ?? NONE);
                      }
                    }}
                  >
                    <Icon name="x" size="1rem" />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
        <SelectField
          label={t('switch_stack.add_a_switch')}
          value={NONE}
          onChange={(value) => {
            if (value !== NONE) {
              setMembers((current) => [...current, value]);
              setProblem(undefined);
            }
          }}
          options={[
            {
              value: NONE,
              label: offered.length === 0 ? 'No other switch here is free' : 'Choose a switch',
            },
            ...offered.map((item) => ({ value: item.id, label: item.name })),
          ]}
          error={problem ?? errors['members']}
          hint={t('switch_stack.switches_at_this_property_in')}
        />
      </fieldset>
      <SelectField
        label={t('switch_stack.master')}
        value={master}
        onChange={setMaster}
        options={members.map((itemId) => ({ value: itemId, label: nameOf(index, itemId) }))}
        hint={t('switch_stack.the_member_that_runs_the')}
      />
    </FormFrame>
  );
}

export function SwitchStack({ item, tree }: SwitchStackProps) {
  const index = useMemo(() => (tree === undefined ? null : indexClient(tree)), [tree]);
  const stacks = tree?.stacks ?? [];
  const stack = stackOf(stacks, item.id);
  const create = useCreateStack(tree?.client.id ?? '');
  const update = useUpdateStack(stack?.id ?? '');
  const remove = useDeleteStack();
  // A field seat reads the stack and changes it not.
  const mayWrite = useMayWrite();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  if (index === null || (!isStackable(item.type) && stack === undefined)) {
    return null;
  }
  return (
    <Section
      title={t('switch_stack.stack')}
      count={stack?.members.length}
      addLabel={stack === undefined ? 'Make a stack' : undefined}
      addForm={
        stack === undefined
          ? (close) => (
              <StackForm
                index={index}
                stacks={stacks}
                anchor={item}
                stack={null}
                mutation={create}
                onSaved={close}
                onCancel={close}
              />
            )
          : undefined
      }
      actions={
        stack === undefined ||
        !mayWrite({ method: 'PUT', path: `/api/stacks/${stack.id}` }) ||
        !mayWrite({ method: 'DELETE', path: `/api/stacks/${stack.id}` }) ? undefined : (
          <>
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                setEditing(true);
              }}
            >
              <Icon name="pencil" />
              {t('switch_stack.edit_stack')}
            </button>
            <button
              className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                setRemoving(true);
              }}
            >
              <Icon name="trash" />
              {t('switch_stack.remove_stack')}
            </button>
          </>
        )
      }
    >
      {editing && stack !== undefined ? (
        <Sheet
          title={`Edit ${stack.name}`}
          onClose={() => {
            setEditing(false);
          }}
          initialFocus="first-field"
        >
          <StackForm
            index={index}
            stacks={stacks}
            anchor={item}
            stack={stack}
            mutation={update}
            onSaved={() => {
              setEditing(false);
            }}
            onCancel={() => {
              setEditing(false);
            }}
          />
        </Sheet>
      ) : null}
      {removing && stack !== undefined ? (
        <ConfirmSheet
          title={`Remove ${stack.name}?`}
          groupLabel="Confirm removing the stack"
          confirmLabel={t('switch_stack.remove_stack')}
          disabled={remove.isPending}
          onConfirm={() => {
            remove.mutate(stack.id);
            setRemoving(false);
          }}
          onClose={() => {
            setRemoving(false);
          }}
        >
          <p className={confirm['text']}>
            {t('switch_stack.this_takes_every_switch_out')} <strong>{stack.name}</strong>
            {t('switch_stack.the_switches_their_ports_and')}
          </p>
        </ConfirmSheet>
      ) : null}
      {stack === undefined ? (
        <div className={surfaces['empty']}>
          <Icon name="layers" size="1.5rem" />
          <p>{t('switch_stack.not_in_a_stack_make')}</p>
        </div>
      ) : (
        <>
          <p className={styles['stack-name']}>{stack.name}</p>
          <ol className={surfaces['rows']} aria-label={`${stack.name} members`}>
            {stackMembers(stack).map((member) => (
              <li
                key={member.itemId}
                className={surfaces['row']}
                aria-current={member.itemId === item.id ? 'true' : undefined}
              >
                <span className={styles['position']}>{member.position}</span>
                {member.itemId === item.id ? (
                  <span className={styles['name']}>
                    {nameOf(index, member.itemId)} {t('switch_stack.this_switch')}
                  </span>
                ) : (
                  <Link className={styles['name']} href={nodeHref('item', member.itemId)}>
                    {nameOf(index, member.itemId)}
                  </Link>
                )}
                {member.master ? (
                  <span className={styles['master']}>{t('switch_stack.master')}</span>
                ) : null}
              </li>
            ))}
          </ol>
        </>
      )}
    </Section>
  );
}
