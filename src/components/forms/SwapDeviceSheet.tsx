// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { formatDay } from '../../../shared/date-format.ts';
import { tCommon } from '../../../shared/i18n/index.ts';
import {
  applyBoxLabelToItem,
  buildSwapSeed,
  hardwareFingerprint,
  localTodayIso,
  parseBoxLabel,
  preservedSwapFacts,
} from '../../../shared/item-swap.ts';
import {
  buildLabelExportCsv,
  LABEL_EXPORT_PROFILES,
  LABEL_EXPORT_VENDORS,
  type LabelExportVendor,
  labelExportFileName,
} from '../../../shared/label-exports.ts';
import { DEFAULT_LABEL_FIELDS, singleItemLabelRow } from '../../../shared/labels.ts';
import { t } from '../../i18n/index.ts';
import { tagHref } from '../../navigation.ts';
import { saveBlob } from '../../save-file.ts';
import { ScanSheet } from '../../scan/ScanSheet.tsx';
import buttons from '../../styles/buttons.module.css';
import fields from '../form/fields.module.css';
import { CheckboxField, SelectField } from '../form/fields.tsx';
import { Icon } from '../Icon.tsx';
import { QrCode } from '../security/QrCode.tsx';
import { Sheet } from '../Sheet.tsx';
import { StatusMessage } from '../StatusMessage.tsx';
import { ItemForm } from './ItemForm.tsx';
import styles from './SwapDeviceSheet.module.css';
import type { ItemDuplicateCandidate } from '../../../shared/network.ts';
import type { Circuit } from '../../../shared/schemas/circuit.ts';
import type { Item, ItemInput, ItemPatch } from '../../../shared/schemas/item.ts';
import type { Vlan } from '../../../shared/schemas/vlan.ts';
import type { Wlan } from '../../../shared/schemas/wlan.ts';
import type { FormMutation } from '../form/use-submit.ts';

// Guided device replacement flow: scan or paste the replacement box label,
// review extracted hardware fields before applying them to the form, save
// through the standard PATCH /api/items/:id path (preserving name, place, IP
// address, port labels, and compatible links), and offer immediate QR label
// printing or DYMO/Brady/Brother/Epson single-label CSV download.

interface SwapPatchResult {
  readonly item: Item;
  readonly brokenLinks: number;
  readonly brokenFeeds?: number | undefined;
}

interface SwapMutationLike {
  readonly isPending: boolean;
  mutate(
    variables: ItemPatch,
    options?: {
      onSuccess?: (result: SwapPatchResult) => void;
      onError?: (error: Error) => void;
    },
  ): void;
}

interface SwapReceipt {
  readonly previous: Item;
  readonly next: Item;
  readonly brokenLinks: number;
  readonly brokenFeeds: number;
}

interface SwapDeviceSheetProps {
  readonly item: Item;
  readonly placeLabel: string;
  readonly labelPath: string;
  readonly linkCount: number;
  readonly feedCount: number;
  readonly existingNames: readonly string[];
  readonly existingItems: readonly ItemDuplicateCandidate[];
  readonly vlans?: readonly Vlan[] | undefined;
  readonly wlans?: readonly Wlan[] | undefined;
  readonly circuits?: readonly Circuit[] | undefined;
  readonly makes?: readonly string[] | undefined;
  readonly mutation: SwapMutationLike;
  /**
   * The account may take the labeler's CSV; a field seat swaps the device and
   * prints its label, and exports nothing.
   */
  readonly offersExport?: boolean | undefined;
  readonly onClose: () => void;
}

const EXPORT_OPTIONS = LABEL_EXPORT_VENDORS.map((vendor) => ({
  value: vendor,
  label: LABEL_EXPORT_PROFILES[vendor].label,
}));

const PASTE_ROWS = 3;

export function SwapDeviceSheet({
  item,
  placeLabel,
  labelPath,
  linkCount,
  feedCount,
  existingNames,
  existingItems,
  vlans,
  wlans,
  circuits,
  makes,
  mutation,
  offersExport = true,
  onClose,
}: SwapDeviceSheetProps) {
  const pasteId = useId();
  const [seed, setSeed] = useState<Item>(() => buildSwapSeed(item, localTodayIso()));
  const [formRevision, setFormRevision] = useState(0);
  const [scanningBox, setScanningBox] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [rawLabel, setRawLabel] = useState('');
  const [useSuggestedMake, setUseSuggestedMake] = useState(true);
  const [appliedNote, setAppliedNote] = useState('');
  const [receipt, setReceipt] = useState<SwapReceipt | null>(null);
  const [exportVendor, setExportVendor] = useState<LabelExportVendor>('dymo');

  const keptFacts = useMemo(
    () => preservedSwapFacts(item, placeLabel, linkCount, feedCount),
    [item, placeLabel, linkCount, feedCount],
  );
  const parsed = useMemo(() => parseBoxLabel(rawLabel), [rawLabel]);
  const outgoing = hardwareFingerprint(item);

  const applyScanned = () => {
    if (!parsed.hasAny) {
      return;
    }
    setSeed((current) => applyBoxLabelToItem(current, parsed, useSuggestedMake));
    setFormRevision((rev) => rev + 1);
    setRawLabel('');
    setShowPaste(false);
    setAppliedNote(t('swap_device.applied_note'));
  };

  const formMutation: FormMutation<ItemInput> = {
    isPending: mutation.isPending,
    mutate(variables, options) {
      mutation.mutate(variables, {
        onSuccess(result) {
          setReceipt({
            previous: item,
            next: result.item,
            brokenLinks: result.brokenLinks,
            brokenFeeds: result.brokenFeeds ?? 0,
          });
          options?.onSuccess?.();
        },
        onError(error) {
          options?.onError?.(error);
        },
      });
    },
  };

  const receiptLabelRow =
    receipt === null ? null : singleItemLabelRow(receipt.next, labelPath, receipt.next.rackId);
  const itemUrl =
    receipt === null ? '' : `${window.location.origin}${tagHref('item', receipt.next.id)}`;

  const downloadReplacementCsv = () => {
    if (receipt === null || receiptLabelRow === null) {
      return;
    }
    const origin = window.location.origin;
    const csv = buildLabelExportCsv({
      vendor: exportVendor,
      rows: [receiptLabelRow],
      wireRows: [],
      fields: [...DEFAULT_LABEL_FIELDS, 'serial', 'ipAddress'],
      urlFor: (nodeType, nodeId) => `${origin}${tagHref(nodeType, nodeId)}`,
    });
    saveBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      labelExportFileName(receipt.next.name, exportVendor),
    );
  };

  return (
    <>
      <Sheet
        title={receipt === null ? t('item_page.swap_device') : t('swap_device.replacement_saved')}
        onClose={onClose}
        initialFocus={receipt === null ? 'first-field' : 'close'}
        wide
      >
        {receipt === null ? (
          <>
            <p className={styles['note']}>{t('item_page.the_replacement_keeps_the_place')}</p>
            <dl className={styles['kept']} aria-label={t('swap_device.kept_on_record')}>
              {keptFacts.map((fact) => (
                <div className={styles['kept-item']} key={fact.label}>
                  <dt className={styles['kept-label']}>{fact.label}</dt>
                  <dd className={styles['kept-value']}>{fact.value}</dd>
                </div>
              ))}
            </dl>
            <p className={styles['outgoing']}>
              {t('swap_device.outgoing_hardware', { hardware: outgoing })}
            </p>

            <section className={styles['scan-box']} aria-label={t('swap_device.read_box_label')}>
              <div className={styles['scan-head']}>
                <h3 className={styles['scan-title']}>{t('swap_device.new_box_label')}</h3>
                <div className={styles['scan-actions']}>
                  <button
                    className={buttons['secondary']}
                    type="button"
                    onClick={() => {
                      setScanningBox(true);
                    }}
                  >
                    <Icon name="camera" />
                    <span>{t('swap_device.scan_box_label')}</span>
                  </button>
                  <button
                    className={buttons['ghost']}
                    type="button"
                    onClick={() => {
                      setShowPaste((open) => !open);
                    }}
                  >
                    {showPaste
                      ? t('swap_device.hide_label_text')
                      : t('swap_device.paste_label_text')}
                  </button>
                </div>
              </div>
              {showPaste || rawLabel !== '' ? (
                <div className={fields['field']}>
                  <label className={fields['label']} htmlFor={pasteId}>
                    {t('swap_device.box_label_text')}
                  </label>
                  <textarea
                    id={pasteId}
                    className={[fields['input'], fields['textarea'], styles['paste-input']]
                      .filter((name) => name !== undefined)
                      .join(' ')}
                    rows={PASTE_ROWS}
                    value={rawLabel}
                    placeholder={t('swap_device.box_label_example')}
                    onChange={(event) => {
                      setRawLabel(event.target.value);
                      setAppliedNote('');
                    }}
                  />
                </div>
              ) : null}
              {rawLabel.trim() === '' ? null : parsed.hasAny ? (
                <div className={styles['parsed']} role="status">
                  <dl className={styles['parsed-list']}>
                    {parsed.make === '' ? null : (
                      <div className={styles['parsed-pair']}>
                        <dt>{t('item_form.make')}</dt>
                        <dd>{parsed.make}</dd>
                      </div>
                    )}
                    {parsed.model === '' ? null : (
                      <div className={styles['parsed-pair']}>
                        <dt>{t('item_form.model')}</dt>
                        <dd>{parsed.model}</dd>
                      </div>
                    )}
                    {parsed.serial === '' ? null : (
                      <div className={styles['parsed-pair']}>
                        <dt>{tCommon('label.label_match_field.serial')}</dt>
                        <dd>{parsed.serial}</dd>
                      </div>
                    )}
                    {parsed.macAddress === '' ? null : (
                      <div className={styles['parsed-pair']}>
                        <dt>{tCommon('label.label_match_field.mac')}</dt>
                        <dd>{parsed.macAddress}</dd>
                      </div>
                    )}
                    {parsed.extraMacs.length === 0 ? null : (
                      <div className={styles['parsed-pair']}>
                        <dt>{t('extra_macs_editor.other_macs')}</dt>
                        <dd>{parsed.extraMacs.join(', ')}</dd>
                      </div>
                    )}
                  </dl>
                  {parsed.suggestedMake === null ? null : (
                    <CheckboxField
                      label={t('swap_device.fill_make', { make: parsed.suggestedMake })}
                      checked={useSuggestedMake}
                      onChange={setUseSuggestedMake}
                    />
                  )}
                  <div className={styles['scan-actions']}>
                    <button className={buttons['secondary']} type="button" onClick={applyScanned}>
                      {t('swap_device.apply_to_form')}
                    </button>
                    <button
                      className={buttons['ghost']}
                      type="button"
                      onClick={() => {
                        setRawLabel('');
                      }}
                    >
                      {t('client_table.clear')}
                    </button>
                  </div>
                </div>
              ) : (
                <p className={styles['status-note']} role="status">
                  {t('swap_device.nothing_found')}
                </p>
              )}
              {appliedNote === '' ? null : (
                <p className={styles['status-note']} role="status">
                  {appliedNote}
                </p>
              )}
            </section>

            <ItemForm
              key={formRevision}
              inRack={item.rackId !== null}
              item={seed}
              existingNames={existingNames}
              existingItems={existingItems}
              vlans={vlans}
              wlans={wlans}
              circuits={circuits}
              makes={makes}
              mutation={formMutation}
              submitLabel={t('item_page.swap_device')}
              onSaved={() => {
                // Step transitions to the replacement label receipt in formMutation.onSuccess.
              }}
              onCancel={onClose}
            />
          </>
        ) : (
          <div className={styles['done']}>
            <StatusMessage>{t('swap_device.saved_and_kept')}</StatusMessage>
            {receipt.brokenLinks > 0 || receipt.brokenFeeds > 0 ? (
              <p className={styles['warning-banner']} role="status">
                {t('swap_device.broken', {
                  links: receipt.brokenLinks,
                  feeds: receipt.brokenFeeds,
                  both: receipt.brokenLinks > 0 && receipt.brokenFeeds > 0 ? 'yes' : 'no',
                })}
              </p>
            ) : null}
            <dl className={styles['diff']}>
              <div className={styles['diff-row']}>
                <dt>{t('swap_device.replaced')}</dt>
                <dd>{hardwareFingerprint(receipt.previous)}</dd>
              </div>
              <div className={styles['diff-row']}>
                <dt>{t('swap_device.installed')}</dt>
                <dd>{hardwareFingerprint(receipt.next)}</dd>
              </div>
              <div className={styles['diff-row']}>
                <dt>{t('swap_device.ip_address_kept')}</dt>
                <dd>
                  {receipt.next.ipAddress === ''
                    ? t('swap_device.none_recorded')
                    : receipt.next.ipAddress}
                </dd>
              </div>
              {receipt.next.installedOn === null ? null : (
                <div className={styles['diff-row']}>
                  <dt>{t('swap_device.installed_on')}</dt>
                  <dd>{formatDay(receipt.next.installedOn)}</dd>
                </div>
              )}
            </dl>
            {receiptLabelRow === null ? null : (
              <section
                className={styles['label-card']}
                aria-label={t('swap_device.replacement_label')}
              >
                <h3 className={styles['scan-title']}>{t('swap_device.print_replacement_label')}</h3>
                <div className={styles['sticker']}>
                  <QrCode
                    className={styles['qr']}
                    value={itemUrl}
                    label={t('qr_code.opening', { name: receipt.next.name })}
                  />
                  <div className={styles['sticker-words']}>
                    <span className={styles['sticker-name']}>{receipt.next.name}</span>
                    <span className={styles['sticker-line']}>{labelPath}</span>
                    {receipt.next.identifier === '' ? null : (
                      <span className={styles['sticker-mono']}>{receipt.next.identifier}</span>
                    )}
                    {receipt.next.serial === '' ? null : (
                      <span className={styles['sticker-mono']}>
                        {t('swap_device.serial_line', { serial: receipt.next.serial })}
                      </span>
                    )}
                    {receipt.next.ipAddress === '' ? null : (
                      <span className={styles['sticker-mono']}>{receipt.next.ipAddress}</span>
                    )}
                  </div>
                </div>
                <div className={styles['scan-actions']}>
                  <Link
                    className={buttons['primary']}
                    href={`/items/${receipt.next.id}/labels`}
                    onClick={onClose}
                  >
                    <Icon name="panel" />
                    <span>{t('labels_page.print_label')}</span>
                  </Link>
                </div>
                {offersExport ? (
                  <div className={styles['export-row']}>
                    <div className={styles['export-select']}>
                      <SelectField
                        label={t('swap_device.labeler_csv')}
                        value={exportVendor}
                        onChange={(value) => {
                          const matched = LABEL_EXPORT_VENDORS.find((vendor) => vendor === value);
                          if (matched !== undefined) {
                            setExportVendor(matched);
                          }
                        }}
                        options={EXPORT_OPTIONS}
                      />
                    </div>
                    <button
                      className={buttons['secondary']}
                      type="button"
                      onClick={downloadReplacementCsv}
                    >
                      {t('audit_log.download_csv')}
                    </button>
                  </div>
                ) : null}
              </section>
            )}
            <div className={styles['foot']} data-sticky-foot>
              <button
                className={buttons[receiptLabelRow === null ? 'primary' : 'secondary']}
                type="button"
                onClick={onClose}
              >
                {t('column_picker.done')}
              </button>
            </div>
          </div>
        )}
      </Sheet>
      {scanningBox ? (
        <ScanSheet
          title={t('swap_device.scan_box_label')}
          label={t('swap_device.box_label')}
          purpose={{ kind: 'raw' }}
          onUse={(value) => {
            setRawLabel(value);
            setShowPaste(true);
            setAppliedNote('');
            setScanningBox(false);
          }}
          onClose={() => {
            setScanningBox(false);
          }}
        />
      ) : null}
    </>
  );
}
