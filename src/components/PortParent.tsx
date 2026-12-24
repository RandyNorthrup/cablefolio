// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { type ClientIndex, portCapacity } from '../../shared/connections.ts';
import { useUpdateItem } from '../api/hooks.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import { SelectField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useDirty } from './form/use-dirty.ts';
import { Icon } from './Icon.tsx';
import styles from './ItemLinks.module.css';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import type { Item } from '../../shared/schemas/item.ts';

// A device hanging off another device's port: an IP phone off a switch port, a
// PC behind that phone, a module in a chassis slot. One device hangs off at
// most one port; this sets, shows, and clears that relationship.

interface PortParentProps {
  readonly item: Item;
  readonly index: ClientIndex;
}

const NONE = '';

/** Devices with numbered ports a child could hang off, this one aside, by name. */
function parentCandidates(index: ClientIndex, itemId: string): Item[] {
  return [...index.items.values()]
    .filter((candidate) => candidate.id !== itemId && portCapacity(candidate) !== null)
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

function PortParentForm({
  item,
  index,
  onSaved,
  onCancel,
}: {
  readonly item: Item;
  readonly index: ClientIndex;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}) {
  const update = useUpdateItem(item.id);
  const candidates = parentCandidates(index, item.id);
  const [parentId, setParentId] = useState(NONE);
  const [port, setPort] = useState(NONE);
  const [problem, setProblem] = useState<string | undefined>();
  const parent = candidates.find((candidate) => candidate.id === parentId);
  const capacity = parent === undefined ? 0 : (portCapacity(parent) ?? 0);
  const dirty = useDirty({ parentId, port });

  return (
    <FormFrame
      submitLabel={t('port_parent.hang_off_a_port')}
      pending={update.isPending}
      errors={{}}
      dirty={dirty}
      onCancel={onCancel}
      onSubmit={() => {
        if (parent === undefined) {
          setProblem('Choose the device this hangs off');
          return;
        }
        if (port === NONE) {
          setProblem(`Choose a port on ${parent.name}`);
          return;
        }
        setProblem(undefined);
        update.mutate(
          { portParentItemId: parent.id, portParentPort: Number(port) },
          { onSuccess: onSaved },
        );
      }}
    >
      <SelectField
        label={t('port_parent.hangs_off_device')}
        value={parentId}
        onChange={(value) => {
          setParentId(value);
          setPort(NONE);
          setProblem(undefined);
        }}
        options={[
          {
            value: NONE,
            label: candidates.length === 0 ? 'No devices with ports' : 'Choose a device',
          },
          ...candidates.map((candidate) => ({ value: candidate.id, label: candidate.name })),
        ]}
        error={problem}
        hint={t('port_parent.the_switch_panel_or_gateway')}
      />
      {parent === undefined ? null : (
        <SelectField
          label={`Port on ${parent.name}`}
          value={port}
          onChange={setPort}
          options={[
            { value: NONE, label: 'Choose a port' },
            ...Array.from({ length: capacity }, (_, at) => ({
              value: String(at + 1),
              label: `Port ${String(at + 1)}`,
            })),
          ]}
        />
      )}
    </FormFrame>
  );
}

export function PortParent({ item, index }: PortParentProps) {
  const update = useUpdateItem(item.id);
  const parentId = item.portParentItemId;
  return (
    <Section
      title={t('port_parent.hangs_off_a_port')}
      count={parentId === null ? 0 : 1}
      addLabel={parentId === null ? 'Hang off a port' : undefined}
      // Where a device is plugged in is one of its facts, a field seat's
      // capture.
      addWrite={{ method: 'PATCH', path: `/api/items/${item.id}` }}
      addForm={
        parentId === null
          ? (close) => <PortParentForm item={item} index={index} onSaved={close} onCancel={close} />
          : undefined
      }
    >
      {parentId === null ? (
        <div className={surfaces['empty']}>
          <Icon name="info" size="1.5rem" />
          <p>{t('port_parent.not_hanging_off_a_port')}</p>
        </div>
      ) : (
        <ul className={surfaces['rows']} aria-label={t('port_parent.hangs_off')}>
          <li className={surfaces['row']}>
            <div className={styles['text']}>
              <p className={styles['line']}>
                {t('port_parent.hangs_off')}{' '}
                <Link href={nodeHref('item', parentId)}>
                  {index.items.get(parentId)?.name ?? 'Removed device'}
                </Link>
                {item.portParentPort === null ? '' : ` port ${String(item.portParentPort)}`}
              </p>
            </div>
            <span className={surfaces['row-actions']}>
              <RowAction
                kind="remove"
                label={t('port_parent.detach_from_the_port')}
                onClick={() => {
                  update.mutate({ portParentItemId: null, portParentPort: null });
                }}
              />
            </span>
          </li>
        </ul>
      )}
    </Section>
  );
}
