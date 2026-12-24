// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { EXTRA_MACS_MAX_ENTRIES } from '../../../shared/constants.ts';
import { formatMac } from '../../../shared/network.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import editor from './editor.module.css';
import { EditorError } from './EditorError.tsx';
import { EditorHeader } from './EditorHeader.tsx';
import styles from './ExtrasEditor.module.css';
import { RemoveRowButton } from './RemoveRowButton.tsx';
import type { ExtraMac } from '../../../shared/schemas/item.ts';

// A device's MACs beyond its main one: a NAS's second NIC, a server's
// management port. Each row is an address and the port it belongs to; an
// address is put into the stored colon form as the field is left, so the list
// reads the same whichever way the label printed it. The rows share the extra
// fields' layout; what differs is that each value is a MAC.

interface ExtraMacsEditorProps {
  readonly macs: readonly ExtraMac[];
  readonly onChange: (macs: readonly ExtraMac[]) => void;
  readonly error?: string | undefined;
}

export function ExtraMacsEditor({ macs, onChange, error }: ExtraMacsEditorProps) {
  const update = (index: number, patch: Partial<ExtraMac>) => {
    onChange(macs.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)));
  };
  return (
    <div className={editor['wrapper']}>
      <EditorHeader
        label={t('extra_macs_editor.other_macs')}
        addLabel={t('extra_macs_editor.add_mac')}
        disabled={macs.length >= EXTRA_MACS_MAX_ENTRIES}
        onAdd={() => {
          onChange([...macs, { mac: '', label: '' }]);
        }}
      />
      {macs.length === 0 ? (
        <p className={editor['empty']}>{t('extra_macs_editor.no_other_macs_add_one')}</p>
      ) : null}
      {macs.map((entry, index) => {
        const number = String(index + 1);
        return (
          <div key={`mac-${number}`} className={styles['row']}>
            <input
              className={fields['input']}
              aria-label={`Other MAC ${number}`}
              placeholder={t('extra_macs_editor.aa_bb_cc_dd_ee')}
              autoComplete="off"
              spellCheck={false}
              value={entry.mac}
              onChange={(event) => {
                update(index, { mac: event.target.value });
              }}
              onBlur={() => {
                const formatted = formatMac(entry.mac);
                if (formatted !== null && formatted !== entry.mac) {
                  update(index, { mac: formatted });
                }
              }}
            />
            <input
              className={fields['input']}
              aria-label={`Other MAC ${number} port`}
              placeholder={t('extra_macs_editor.port_e_g_nic_2')}
              value={entry.label}
              onChange={(event) => {
                update(index, { label: event.target.value });
              }}
            />
            <RemoveRowButton
              label={`Remove other MAC ${number}`}
              onRemove={() => {
                onChange(macs.filter((_, at) => at !== index));
              }}
            />
          </div>
        );
      })}
      <EditorError error={error} />
    </div>
  );
}
