// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// A hand-kept spreadsheet, saved as CSV from a European locale (semicolon
// delimited) with a ragged last row and a heading the presets do not know.

export const GENERIC_CSV = [
  'Device;Where;IP;MAC;Manufacturer;Serial number;Notes',
  'Reception phone;Front desk;10.0.0.70;aa-bb-cc-33-00-01;Yealink;YL0001;Ext 101',
  'Printer upstairs;Office;10.0.0.41;aa-bb-cc-33-00-02;HP;HP0002;',
  'Old UPS;Closet;;;APC',
].join('\n');
