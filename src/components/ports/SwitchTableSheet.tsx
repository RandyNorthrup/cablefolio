// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useId, useMemo, useState } from 'react';
import { SWITCH_TABLE_MAX_CHARS } from '../../../shared/constants.ts';
import {
  parseSwitchTable,
  type ProposedLink,
  type ProposedPortUpdate,
  proposeSwitchTable,
  SWITCH_TABLE_FORMAT_LABELS,
  SWITCH_TABLE_FORMATS,
  type SwitchPortSnapshot,
  type SwitchTableFormat,
} from '../../../shared/switch-table.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import fields from '../form/fields.module.css';
import { SelectField } from '../form/fields.tsx';
import { Sheet } from '../Sheet.tsx';
import styles from './SwitchTableSheet.module.css';
import type { ClientIndex } from '../../../shared/connections.ts';
import type { Connection } from '../../../shared/schemas/connection.ts';
import type { Item } from '../../../shared/schemas/item.ts';

// Paste a switch table: lets a technician paste CLI output (LLDP, CDP, MAC
// address table, or interface status/description), review every proposed port
// change and validated link, uncheck anything unwanted, and confirm before
// anything is saved.

export interface SwitchTableApplyResult {
  readonly portsUpdated: number;
  readonly linksCreated: number;
  readonly errors: readonly string[];
}

interface SwitchTableSheetProps {
  readonly switchItem: Item;
  readonly capacity: number;
  readonly currentRows: readonly SwitchPortSnapshot[];
  readonly index: ClientIndex;
  readonly connections: readonly Connection[];
  readonly propertyItems: readonly Item[];
  /**
   * The account may link devices. A field seat edits a port's facts and makes
   * no link, so it is proposed the port updates alone.
   */
  readonly offersLinks?: boolean | undefined;
  readonly onApply: (
    portUpdates: readonly ProposedPortUpdate[],
    links: readonly ProposedLink[],
  ) => Promise<SwitchTableApplyResult>;
  readonly onClose: () => void;
}

/** The commands whose output the sheet reads, as a switch takes them (never translated). */
const COMMANDS = {
  lldp: 'show lldp neighbors',
  cdp: 'show cdp neighbors',
  mac: 'show mac address-table',
  status: 'show interfaces status',
} as const;
const COMMAND_SET: ReadonlySet<string> = new Set(Object.values(COMMANDS));
const COMMAND_SPLIT = new RegExp(`(${Object.values(COMMANDS).join('|')})`, 'u');

/** A sentence with the commands it names set in code type, wherever the language puts them. */
function withCommands(text: string): ReactNode {
  return text
    .split(COMMAND_SPLIT)
    .map((part) => (COMMAND_SET.has(part) ? <code key={part}>{part}</code> : part));
}

const FORMAT_OPTIONS = SWITCH_TABLE_FORMATS.map((value) => ({
  value,
  label: SWITCH_TABLE_FORMAT_LABELS[value],
}));

const FORMAT_SET: ReadonlySet<string> = new Set(SWITCH_TABLE_FORMATS);

function isSwitchTableFormat(value: string): value is SwitchTableFormat {
  return FORMAT_SET.has(value);
}

function ProposalGroupHead({
  title,
  onSelectAll,
  onClear,
}: {
  /** The group's name with how many of its proposals are checked. */
  readonly title: string;
  readonly onSelectAll: () => void;
  readonly onClear: () => void;
}) {
  return (
    <div className={styles['group-head']}>
      <h2 className={styles['group-title']}>{title}</h2>
      <div className={styles['group-actions']}>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          onClick={onSelectAll}
        >
          {t('switch_table.select_all')}
        </button>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          onClick={onClear}
        >
          {t('client_table.clear')}
        </button>
      </div>
    </div>
  );
}

export function SwitchTableSheet({
  switchItem,
  capacity,
  currentRows,
  index,
  connections,
  propertyItems,
  offersLinks = true,
  onApply,
  onClose,
}: SwitchTableSheetProps) {
  const textareaId = useId();
  const [format, setFormat] = useState<SwitchTableFormat>('auto');
  const [raw, setRaw] = useState('');
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [applying, setApplying] = useState(false);
  const [outcome, setOutcome] = useState<SwitchTableApplyResult | null>(null);

  const parsed = useMemo(() => parseSwitchTable(raw, format), [raw, format]);
  const proposals = useMemo(
    () =>
      proposeSwitchTable(parsed, {
        switchItem,
        capacity,
        currentRows,
        index,
        connections,
        propertyItems,
      }),
    [parsed, switchItem, capacity, currentRows, index, connections, propertyItems],
  );

  const isSelected = (id: string, fallback: boolean): boolean => overrides.get(id) ?? fallback;
  const toggle = (id: string, next: boolean) => {
    setOverrides((previous) => new Map(previous).set(id, next));
  };
  const setGroup = (ids: readonly string[], next: boolean) => {
    setOverrides((previous) => {
      const updated = new Map(previous);
      for (const id of ids) {
        updated.set(id, next);
      }
      return updated;
    });
  };

  const links = offersLinks ? proposals.links : [];
  const selectedLinks = links.filter((link) => isSelected(link.id, link.defaultSelected));
  const selectedPorts = proposals.portUpdates.filter((update) =>
    isSelected(update.id, update.defaultSelected),
  );
  const totalSelected = selectedLinks.length + selectedPorts.length;
  const hasInput = raw.trim() !== '';

  const apply = async () => {
    if (totalSelected === 0 || applying) {
      return;
    }
    setApplying(true);
    setOutcome(null);
    try {
      const result = await onApply(selectedPorts, selectedLinks);
      if (result.errors.length === 0) {
        onClose();
        return;
      }
      setOutcome(result);
    } finally {
      setApplying(false);
    }
  };

  return (
    <Sheet
      title={t('switch_table.paste_switch_table')}
      onClose={onClose}
      initialFocus="first-field"
      wide
    >
      <p className={styles['intro']}>
        {withCommands(t('switch_table.intro', { device: switchItem.name, ...COMMANDS }))}
      </p>
      <div className={styles['controls']}>
        <SelectField
          label={t('switch_table.table_format')}
          value={format}
          options={FORMAT_OPTIONS}
          onChange={(next) => {
            if (isSwitchTableFormat(next)) {
              setFormat(next);
              setOverrides(new Map());
              setOutcome(null);
            }
          }}
        />
        <div className={fields['field']}>
          <label className={fields['label']} htmlFor={textareaId}>
            {t('switch_table.cli_output')}
          </label>
          <textarea
            id={textareaId}
            className={`${fields['input'] ?? ''} ${fields['textarea'] ?? ''} ${styles['paste'] ?? ''}`}
            rows={7}
            spellCheck={false}
            placeholder={t('switch_table.cli_example')}
            value={raw}
            onChange={(event) => {
              setRaw(event.target.value);
              setOverrides(new Map());
              setOutcome(null);
            }}
          />
        </div>
      </div>

      {parsed.tooLarge ? (
        <p className={fields['error']} role="alert">
          {t('switch_table.too_long', { max: SWITCH_TABLE_MAX_CHARS })}
        </p>
      ) : null}

      {hasInput && !parsed.tooLarge ? (
        <div className={styles['summary']} role="status">
          {parsed.format === null ? (
            <span>{t('switch_table.not_recognized')}</span>
          ) : (
            <>
              <span className={styles['badge']}>{SWITCH_TABLE_FORMAT_LABELS[parsed.format]}</span>{' '}
              <span>
                {t(offersLinks ? 'switch_table.summary' : 'switch_table.summary_without_links', {
                  links: links.length,
                  ports: proposals.portUpdates.length,
                  notes: proposals.notes.length,
                  unparsed: parsed.skippedLines,
                })}
              </span>
            </>
          )}
        </div>
      ) : null}

      {links.length > 0 ? (
        <section className={styles['group']} aria-label={t('switch_table.proposed_links')}>
          <ProposalGroupHead
            title={t('switch_table.proposed_links_of', {
              selected: selectedLinks.length,
              total: links.length,
            })}
            onSelectAll={() => {
              setGroup(
                links.map((entry) => entry.id),
                true,
              );
            }}
            onClear={() => {
              setGroup(
                links.map((entry) => entry.id),
                false,
              );
            }}
          />
          <ul className={styles['list']}>
            {links.map((link) => {
              const checked = isSelected(link.id, link.defaultSelected);
              return (
                <li key={link.id} className={styles['row']}>
                  <div className={styles['row-main']}>
                    <span className={styles['row-title']}>
                      <span>
                        {link.remotePort === null
                          ? t('switch_table.link_to', {
                              port: link.localPort,
                              device: link.remoteItemName,
                            })
                          : t('switch_table.link_to_port', {
                              port: link.localPort,
                              device: link.remoteItemName,
                              remotePort: link.remotePort,
                            })}
                      </span>
                      <span className={styles['meta']}>
                        {t('switch_table.link_basis', {
                          interface: link.localInterface,
                          how: link.matchedBy,
                          landed: link.dropLabel === '' ? 'no' : 'yes',
                          run: link.dropLabel,
                        })}
                      </span>
                    </span>
                  </div>
                  <label className={styles['tick']}>
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={t('switch_table.link_port_to', {
                        port: link.localPort,
                        device: link.remoteItemName,
                      })}
                      onChange={(event) => {
                        toggle(link.id, event.target.checked);
                      }}
                    />
                    <span aria-hidden="true">{t('connect_form.link')}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {proposals.portUpdates.length > 0 ? (
        <section className={styles['group']} aria-label={t('switch_table.proposed_port_updates')}>
          <ProposalGroupHead
            title={t('switch_table.port_updates_of', {
              selected: selectedPorts.length,
              total: proposals.portUpdates.length,
            })}
            onSelectAll={() => {
              setGroup(
                proposals.portUpdates.map((entry) => entry.id),
                true,
              );
            }}
            onClear={() => {
              setGroup(
                proposals.portUpdates.map((entry) => entry.id),
                false,
              );
            }}
          />
          <ul className={styles['list']}>
            {proposals.portUpdates.map((update) => {
              const checked = isSelected(update.id, update.defaultSelected);
              return (
                <li key={update.id} className={styles['row']}>
                  <div className={styles['row-main']}>
                    <span className={styles['row-title']}>
                      <span>{t('switch_table.port', { port: update.port })}</span>
                      <span className={styles['meta']}>{update.localInterface}</span>
                      {update.overwritesLabel ? (
                        <span className={styles['warn-badge']}>
                          {t('switch_table.replaces_label')}
                        </span>
                      ) : null}
                    </span>
                    <ul className={styles['diffs']}>
                      {update.fields.map((diff) => (
                        <li key={diff.field}>
                          <strong>{diff.label}:</strong>{' '}
                          <span className={styles['diff-before']}>{diff.before}</span> →{' '}
                          <span>{diff.after}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <label className={styles['tick']}>
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={t('switch_table.apply_to_port', { port: update.port })}
                      onChange={(event) => {
                        toggle(update.id, event.target.checked);
                      }}
                    />
                    <span aria-hidden="true">{t('switch_table.apply')}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {proposals.notes.length > 0 ? (
        <details
          className={styles['notes']}
          open={links.length === 0 && proposals.portUpdates.length === 0}
        >
          <summary>{t('switch_table.already_linked', { count: proposals.notes.length })}</summary>
          <ul className={styles['notes-list']}>
            {proposals.notes.map((note) => (
              <li key={note.id}>{note.summary}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {outcome !== null && outcome.errors.length > 0 ? (
        <div className={styles['failure-box']} role="alert">
          <p>
            {t('switch_table.applied_with_errors', {
              ports: outcome.portsUpdated,
              links: outcome.linksCreated,
              errors: outcome.errors.length,
            })}
          </p>
          <ul>
            {outcome.errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className={styles['footer']} data-sticky-foot>
        <button
          className={buttons['primary']}
          type="button"
          disabled={totalSelected === 0 || applying}
          onClick={() => {
            void apply();
          }}
        >
          {applying
            ? t('switch_table.applying')
            : totalSelected === 0
              ? t('switch_table.apply_selected')
              : t('switch_table.apply_count', { count: totalSelected })}
        </button>
        <button className={buttons['secondary']} type="button" onClick={onClose}>
          {t('checklist_steps.cancel')}
        </button>
      </div>
    </Sheet>
  );
}
