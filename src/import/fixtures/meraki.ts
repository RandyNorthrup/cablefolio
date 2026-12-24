// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// A Meraki dashboard organization inventory export (Organization →
// Inventory → Download as CSV). Serials, MACs, and order numbers are
// invented; the models are real product lines so the type guess has
// something to read.

export const MERAKI_CSV = [
  'Serial,MAC,Model,Name,Network,Order number,Claimed on,Country',
  'Q2AB-1111-AAAA,00:18:0a:00:00:01,MX68,Edge firewall,Clinic,4C123456,2026-07-01,US',
  'Q2CD-2222-BBBB,00:18:0a:00:00:02,MS120-24P,Closet switch,Clinic,4C123456,2026-07-01,US',
  'Q2EF-3333-CCCC,00:18:0a:00:00:03,MR46,,Clinic,4C123456,2026-07-01,US',
  'Q2GH-4444-DDDD,00:18:0a:00:00:04,MV12W,Waiting room cam,Clinic,4C123457,2026-07-02,US',
  'Q2IJ-5555-EEEE,00:18:0a:00:00:05,MT10,Fridge sensor,,4C123457,2026-07-02,US',
].join('\n');
