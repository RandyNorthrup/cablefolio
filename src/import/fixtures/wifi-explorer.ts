// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// A WiFi Explorer (macOS) scan exported as CSV: one row per network seen,
// so the same SSID appears once per radio. Invented BSSIDs and names.

export const WIFI_EXPLORER_CSV = [
  'SSID,BSSID,Vendor,Mode,Channel,Width,Band,Security,Signal,Noise',
  'Clinic,AA:BB:CC:22:00:01,Ubiquiti Networks,802.11ax,36,80 MHz,5 GHz,WPA2 Personal,-45,-92',
  'Clinic,AA:BB:CC:22:00:02,Ubiquiti Networks,802.11ax,6,20 MHz,2.4 GHz,WPA2 Personal,-50,-90',
  'Clinic Guest,AA:BB:CC:22:00:03,Ubiquiti Networks,802.11ax,149,80 MHz,5 GHz,Open,-47,-92',
  ',AA:BB:CC:22:00:04,Cisco Meraki,802.11ac,11,20 MHz,2.4 GHz,WPA2 Enterprise,-70,-91',
].join('\n');
