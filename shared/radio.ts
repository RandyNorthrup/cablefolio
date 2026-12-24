// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { commonRecord } from './i18n/index.ts';
import type { Radio } from './item-types.ts';

// How a Wi-Fi radio reads, shared by the app, the report, the search index,
// and the change history, the way shared/wan.ts does for a WAN link.

/** Radio field key → the label the editor shows, in editor order. */
export const RADIO_FIELD_LABELS: Readonly<Record<keyof Radio, string>> = commonRecord({
  band: 'label.radio_field.band',
  channel: 'label.radio_field.channel',
  width: 'label.radio_field.width',
  txPower: 'label.radio_field.txpower',
});

/** A stored `radios` value: rows with the radio shape (the schema has already checked them). */
export function isRadioList(value: unknown): value is readonly Radio[] {
  return (
    Array.isArray(value) &&
    value.every((row: unknown) => typeof row === 'object' && row !== null && 'band' in row)
  );
}

/** "Radio 2": radios are told apart by position, since two can share a band. */
export function radioName(index: number): string {
  return `Radio ${String(index + 1)}`;
}

/** "5 GHz · channel 36 · 80 MHz · 20 dBm", leaving out what is blank. */
export function describeRadio(radio: Radio): string {
  const parts = [
    radio.band,
    radio.channel === '' ? '' : `channel ${radio.channel}`,
    radio.width === '' ? '' : `${radio.width} MHz`,
    radio.txPower,
  ];
  return parts.filter((part) => part !== '').join(' · ');
}

/**
 * The detail keys an access point's mounting is written from.
 * `describeMounting` reads them all into one line, so the device page and the
 * report skip these keys in their generic fact loops rather than saying the
 * same thing twice — once as "Mount height: 3" and again as "3 m".
 */
export const MOUNTING_FIELD_KEYS: ReadonlySet<string> = new Set([
  'mountLocation',
  'mountHeight',
  'mountHeightUnit',
  'antennaType',
  'antennaOrientation',
]);

/** What a height says when the unit beside it was never recorded; never guessed. */
const UNIT_NOT_RECORDED = 'unit not recorded';

/** The label the one mounting line is shown under, on the page and in the report. */
export const MOUNTING_LABEL = 'Mounting';

/**
 * "Ceiling above reception · 3 m · Omni · Down (ceiling)": how an access point
 * hangs and what it radiates through, leaving out what is blank and returning
 * '' when nothing at all is recorded. A height with no unit beside it prints
 * the number and says the unit is missing rather than assuming feet or meters.
 */
export function describeMounting(details: Readonly<Record<string, unknown>>): string {
  const word = (key: string): string => {
    const value = details[key];
    return typeof value === 'string' ? value : '';
  };
  const height = details['mountHeight'];
  const unit = word('mountHeightUnit');
  const parts = [
    word('mountLocation'),
    typeof height === 'number'
      ? `${String(height)} ${unit === '' ? `(${UNIT_NOT_RECORDED})` : unit}`
      : '',
    word('antennaType'),
    word('antennaOrientation'),
  ];
  return parts.filter((part) => part !== '').join(' · ');
}
