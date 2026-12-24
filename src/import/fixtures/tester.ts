// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Tester result exports, as the tools write them: a Fluke LinkWare PC CSV of
// the fields its "Options > CSV" dialog picked, dates in a US-English PC's
// month-first style with the time in the same cell, and a NetAlly Link-Live
// results CSV with the date and time apart and lengths in meters. Cable IDs,
// serials, operators, and figures are invented.

export const LINKWARE_CSV = [
  '"Cable ID","Date / Time","Summary","Test Limit","Length (ft)","Headroom","Insertion Loss","Return Loss","Wire Map","Main S/N","Tester Type","Operator"',
  '"CBL-0001","10/01/2026 02:03:15 PM","PASS","TIA Cat 6 Perm. Link","52.3","5.4","8.1","14.2","PASS","1234567","DSX-8000","Avery"',
  '"cbl 2","10/01/2026 02:05:40 PM","FAIL","TIA Cat 6 Perm. Link","301.0","-1.2","22.4","9.8","PASS","1234567","DSX-8000","Avery"',
  '"CBL-0003","10/13/2026 09:12:00 AM","PASS*","TIA Cat 6 Perm. Link","88.0","0.4","11.0","12.1","PASS","1234567","DSX-8000","Avery"',
  '"CBL-0099","10/01/2026 02:09:51 PM","PASS","TIA Cat 6 Perm. Link","40.0","6.1","7.0","15.0","PASS","1234567","DSX-8000","Avery"',
].join('\r\n');

export const LINK_LIVE_CSV = [
  'Date,Time,Unit Name,Serial Number,Test Type,Cable ID,Result,Length (m),Wiremap,Comment',
  '02/10/2026,09:15:00,LinkRunner 10G,LR10G-0042,Cable Test,CBL-0004,Pass,15.9,Pass,Lobby jack',
  '13/10/2026,09:17:30,LinkRunner 10G,LR10G-0042,Cable Test,CBL-0005,Fail,22.0,Fail,Open on pair 3',
].join('\n');
