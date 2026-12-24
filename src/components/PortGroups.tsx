// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { type ClientIndex, portCapacity } from '../../shared/connections.ts';
import { describePortGroup, portGroupProblem, portGroupsOn } from '../../shared/port-groups.ts';
import {
  PORT_GROUP_KIND_LABELS,
  PORT_GROUP_KINDS,
  type PortGroupInput,
  portGroupInputSchema,
  type PortGroup,
} from '../../shared/schemas/port-group.ts';
import { useCreatePortGroup, useDeletePortGroup } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useDirty } from './form/use-dirty.ts';
import { useSubmit } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import styles from './ItemLinks.module.css';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import type { Item } from '../../shared/schemas/item.ts';

// LAG and mirror groups on a device: a bond of ports acting as one logical
// link, or a mirror copying one or more source ports to a monitor port. The
// same numbered ports a link lands on; the shared rules decide what is valid,
// here and on the Worker.

/** "Link aggregation: ag0 · ports 1, 2": a group's kind and its members, on one line. */
function groupSummary(group: PortGroup): string {
  return `${PORT_GROUP_KIND_LABELS[group.kind]}: ${describePortGroup(group)}`;
}

interface PortGroupsProps {
  readonly item: Item;
  readonly index: ClientIndex;
  readonly clientId: string;
}

/** "1, 2, 3" typed into a field, as the port numbers it names, in order, deduplicated. */
function parsePorts(text: string): number[] {
  const seen = new Set<number>();
  const ports: number[] = [];
  for (const part of text.split(/[\s,]+/u)) {
    const value = Number(part);
    if (part !== '' && Number.isInteger(value) && value > 0 && !seen.has(value)) {
      seen.add(value);
      ports.push(value);
    }
  }
  return ports;
}

function PortGroupForm({
  item,
  index,
  clientId,
  onSaved,
  onCancel,
}: {
  readonly item: Item;
  readonly index: ClientIndex;
  readonly clientId: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}) {
  const capacity = portCapacity(item);
  const mutation = useCreatePortGroup(clientId);
  const [kind, setKind] = useState<PortGroupInput['kind']>('lag');
  const [label, setLabel] = useState('');
  const [members, setMembers] = useState('');
  const [monitor, setMonitor] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const { errors, pending, submit } = useSubmit(portGroupInputSchema, mutation);
  const dirty = useDirty({ kind, label, members, monitor });

  const build = (): PortGroupInput => {
    const monitorPort = monitor.trim() === '' ? null : Number(monitor);
    return {
      itemId: item.id,
      kind,
      label: label.trim(),
      memberPorts: parsePorts(members),
      monitorPort: kind === 'mirror' && monitorPort !== null ? monitorPort : null,
      notes: '',
    };
  };

  return (
    <FormFrame
      submitLabel={t('port_groups.add_group')}
      pending={pending}
      errors={errors}
      dirty={dirty}
      onCancel={onCancel}
      onSubmit={() => {
        const value = build();
        const reason = portGroupProblem(value, capacity, index.portGroups);
        setProblem(reason ?? undefined);
        if (reason === null) {
          submit(value, onSaved);
        }
      }}
    >
      <SelectField
        label={t('attachments.kind')}
        value={kind}
        onChange={(value) => {
          setKind(value as PortGroupInput['kind']);
          setProblem(undefined);
        }}
        options={PORT_GROUP_KINDS.map((entry) => ({
          value: entry,
          label: PORT_GROUP_KIND_LABELS[entry],
        }))}
      />
      <TextField
        label={t('port_groups.name')}
        value={label}
        onChange={setLabel}
        hint={kind === 'lag' ? 'The bond name, e.g. ag0' : 'The mirror session name'}
      />
      <TextField
        label={kind === 'lag' ? 'Bonded ports' : 'Source ports'}
        value={members}
        onChange={setMembers}
        error={problem}
        hint={t('port_groups.the_port_numbers_e_g')}
      />
      {kind === 'mirror' ? (
        <TextField
          label={t('port_groups.monitor_port')}
          value={monitor}
          onChange={setMonitor}
          hint={t('port_groups.the_port_the_analyser_sits')}
        />
      ) : null}
    </FormFrame>
  );
}

export function PortGroups({ item, index, clientId }: PortGroupsProps) {
  const remove = useDeletePortGroup();
  const mayWrite = useMayWrite();
  const [clearing, setClearing] = useState<{ id: string; label: string } | null>(null);
  const groups = portGroupsOn(index.portGroups, item.id);
  if (portCapacity(item) === null) {
    return null;
  }
  return (
    <>
      {clearing === null ? null : (
        <ConfirmSheet
          title={`Remove ${clearing.label}?`}
          groupLabel="Confirm removing the group"
          confirmLabel={t('checklist_steps.remove')}
          disabled={remove.isPending}
          onConfirm={() => {
            remove.mutate(clearing.id);
            setClearing(null);
          }}
          onClose={() => {
            setClearing(null);
          }}
        >
          <p className={confirm['text']}>
            {t('port_groups.this_removes_the_group')} <strong>{clearing.label}</strong>{' '}
            {t('port_groups.from')} {item.name}
            {t('port_groups.the_ports_and_their_links')}
          </p>
        </ConfirmSheet>
      )}
      <Section
        title={t('port_groups.link_groups')}
        count={groups.length}
        addLabel={t('port_groups.add_group')}
        addForm={(close) => (
          <PortGroupForm
            item={item}
            index={index}
            clientId={clientId}
            onSaved={close}
            onCancel={close}
          />
        )}
      >
        {groups.length === 0 ? (
          <div className={surfaces['empty']}>
            <Icon name="info" size="1.5rem" />
            <p>{t('port_groups.no_link_groups_yet_add')}</p>
          </div>
        ) : (
          <ul className={surfaces['rows']} aria-label={t('port_groups.link_groups')}>
            {groups.map((group) => (
              <li key={group.id} className={surfaces['row']}>
                <div className={styles['text']}>
                  <p className={styles['line']}>{groupSummary(group)}</p>
                  {group.notes === '' ? null : <p className={styles['notes']}>{group.notes}</p>}
                </div>
                {/* A field seat groups no ports. */}
                {mayWrite({ method: 'DELETE', path: `/api/port-groups/${group.id}` }) ? (
                  <span className={surfaces['row-actions']}>
                    <RowAction
                      kind="remove"
                      label={`Remove ${groupSummary(group)}`}
                      onClick={() => {
                        setClearing({ id: group.id, label: describePortGroup(group) });
                      }}
                    />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
