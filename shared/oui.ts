// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { MAC_HEX_DIGITS, OUI_HEX_DIGITS } from './constants.ts';
import { isMacAddress, macHexDigits } from './network.ts';

// Which manufacturer a MAC address belongs to.
//
// Source: the IEEE MA-L public listing
// (https://standards-oui.ieee.org/oui/oui.csv), read on 2026-09-15. This is a
// hand-picked slice of it — the network, AV, security, print, and endpoint
// makers the sites this product documents are built from — not the whole
// registry, which is tens of thousands of rows and several megabytes: too much
// to ship to a phone for a hint on one field. Every prefix below is copied
// from that listing; none is guessed, and a maker the table does not carry is
// not suggested at all, which is why the lookup answers null rather than
// offering its best effort.
//
// To extend it: find the organization in the listing above and add its 24-bit
// assignment (six hex digits, uppercase, no separators) under the name the
// product goes by rather than the legal name the registry records.

/** Prefix (the first three octets, uppercase hex, no separators) → the maker. */
export const OUI_VENDORS: Readonly<Record<string, string>> = {
  '000000': 'Xerox',
  '000004': 'Xerox',
  '000008': 'Xerox',
  '00000C': 'Cisco',
  '000048': 'Epson',
  '00004C': 'NEC',
  '000063': 'Barco',
  '000074': 'Ricoh',
  '000085': 'Canon',
  '000095': 'Sony',
  '0000C0': 'Western Digital',
  '0000F0': 'Samsung',
  '000121': 'WatchGuard',
  '000130': 'Extreme Networks',
  '000131': 'Bosch',
  '0002D1': 'Vivotek',
  '000393': 'Apple',
  '0003C5': 'Mobotix',
  '0003FF': 'Microsoft',
  '000400': 'Lexmark',
  '00040D': 'Avaya',
  '00040F': 'ASUS',
  '000413': 'Snom',
  '00043C': 'Sonos',
  '000456': 'Cambium Networks',
  '0004C6': 'Yamaha',
  '0004F2': 'Polycom',
  '000512': 'Zebra Technologies',
  '00054B': 'Eaton',
  '00055D': 'D-Link',
  '000569': 'VMware',
  '000585': 'Juniper Networks',
  '0005A6': 'Extron',
  '0005CD': 'Denon',
  '00064A': 'Honeywell',
  '00065B': 'Dell',
  '000667': 'Tripp Lite',
  '000678': 'Denon',
  '00068E': 'HID Global',
  '0006B1': 'SonicWall',
  '000740': 'Buffalo',
  '00090F': 'Fortinet',
  '000918': 'Hanwha Vision',
  '00095B': 'Netgear',
  '000AEB': 'TP-Link',
  '000B82': 'Grandstream',
  '000B86': 'HPE Aruba',
  '000C15': 'CyberPower',
  '000C41': 'Linksys',
  '000C42': 'MikroTik',
  '000C8A': 'Bose',
  '000D0A': 'Barco',
  '000D4B': 'Roku',
  '000EDD': 'Shure',
  '000F12': 'Panasonic',
  '000FE7': 'Lutron',
  '000FFF': 'Control4',
  '00107F': 'Crestron',
  '00108D': 'Johnson Controls',
  '001132': 'Synology',
  '001150': 'Belkin',
  '00116E': 'Peplink',
  '0012F0': 'Intel',
  '0012FE': 'Lenovo',
  '001349': 'Zyxel',
  '001392': 'Ruckus',
  '0014EE': 'Western Digital',
  '00156D': 'Ubiquiti',
  '00159D': 'Tripp Lite',
  '001694': 'Sennheiser',
  '00175C': 'Sharp',
  '001795': 'Cisco',
  '00180A': 'Cisco Meraki',
  '001864': 'Eaton',
  '001882': 'Huawei',
  '0018F8': 'Linksys',
  '001A11': 'Google',
  '001A8C': 'Sophos',
  '001AAE': 'Savant',
  '001AD7': 'Christie Digital',
  '001B17': 'Palo Alto Networks',
  '001B66': 'Sennheiser',
  '001BA9': 'Brother',
  '001C14': 'VMware',
  '001C62': 'LG Electronics',
  '001C73': 'Arista Networks',
  '001D56': 'Kramer',
  '001D96': 'WatchGuard',
  '001DAA': 'DrayTek',
  '001DC1': 'Audinate',
  '0021B7': 'Lexmark',
  '00226A': 'Honeywell',
  '00259C': 'Linksys',
  '0025E7': 'Sony',
  '002673': 'Ricoh',
  '00408C': 'Axis Communications',
  '00507F': 'DrayTek',
  '006074': 'QSC',
  '00651E': 'Amcrest',
  '0068EB': 'HP',
  '007147': 'Amazon',
  '00906F': 'Cisco',
  '00BC99': 'Hikvision',
  '00C0B7': 'APC',
  '00E0F2': 'Arlo',
  '08606E': 'ASUS',
  '08EDED': 'Dahua',
  '1062EB': 'D-Link',
  '109C70': 'Prusa Research',
  '144146': 'Honeywell',
  '149182': 'Belkin',
  '14BA88': 'Uniview',
  '18C241': 'SonicWall',
  '1C4024': 'Dell',
  '1C7126': 'Snom',
  '200CC8': 'Netgear',
  '245EBE': 'QNAP',
  '247823': 'Panasonic',
  '249AD8': 'Yealink',
  '24A43C': 'Ubiquiti',
  '282986': 'APC',
  '28CDC1': 'Raspberry Pi',
  '2CCA75': 'Bosch',
  '2CF814': 'Cisco',
  '30B49E': 'TP-Link',
  '343839': 'NEC',
  '343DC4': 'Buffalo',
  '3482C5': 'Samsung',
  '3816B3': 'HP',
  '38327A': 'MikroTik',
  '38BD7A': 'HPE Aruba',
  '38D547': 'ASUS',
  '38E13D': 'Apple',
  '3C2AF4': 'Brother',
  '3C59C0': 'Huawei',
  '407AA4': 'Dahua',
  '40B0FA': 'LG Electronics',
  '40DEAD': 'Juniper Networks',
  '40F8DF': 'Canon',
  '4419B6': 'Hikvision',
  '44746C': 'Sony',
  '44BB3B': 'Google',
  '4886E8': 'Microsoft',
  '48B423': 'Amazon',
  '4C875D': 'Bose',
  '4CB04A': 'Intel',
  '4CB1CD': 'Ruckus',
  '500A9C': 'Extreme Networks',
  '5067F0': 'Zyxel',
  '58856E': 'QSC',
  '5C63B0': 'Fortinet',
  '60292B': 'TP-Link',
  '6049C1': 'Avaya',
  '60F620': 'Sonos',
  '64167F': 'Polycom',
  '642943': 'D-Link',
  '644F56': 'Yealink',
  '64C6D2': 'Epson',
  '6879ED': 'Sharp',
  '68D79A': 'Ubiquiti',
  '6C3B6B': 'MikroTik',
  '6C5F1C': 'Lenovo',
  '6C7DB7': 'Cisco Meraki',
  '6C92F6': 'Arista Networks',
  '6CA3D3': 'Peplink',
  '6CB0CE': 'Netgear',
  '6CF17E': 'Uniview',
  '701F53': 'Cisco',
  '7486E2': 'Dell',
  '7493A4': 'Zebra Technologies',
  '74DA78': 'HP',
  '784501': 'Biamp',
  '788A20': 'Ubiquiti',
  '78E0C5': 'Samsung',
  '7C1CF1': 'Huawei',
  '7C2ACA': 'Apple',
  '8065E9': 'BenQ',
  '843C4C': 'Bosch',
  '849459': 'Hikvision',
  '84BA3B': 'Canon',
  '84D412': 'Palo Alto Networks',
  '883A30': 'HPE Aruba',
  '8857EE': 'Buffalo',
  '88DC96': 'EnGenius',
  '8C1D55': 'Hanwha Vision',
  '8CC121': 'Panasonic',
  '9002A9': 'Dahua',
  '9009D0': 'Synology',
  '906CAC': 'Fortinet',
  '906D62': 'Cambium Networks',
  '940C6D': 'TP-Link',
  '94103E': 'Belkin',
  '948835': 'Crestron',
  '94CE2C': 'Sony',
  '98CCF3': 'Amazon',
  '98D6F7': 'LG Electronics',
  '9C8ECD': 'Amcrest',
  '9CF9A1': 'Juniper Networks',
  A085FC: 'Microsoft',
  A0AD9F: 'ASUS',
  A41162: 'Arlo',
  A41194: 'Lenovo',
  A4423B: 'Intel',
  A4D530: 'Avaya',
  A4F8FF: 'Ubiquiti',
  A80BFB: 'Ruckus',
  A89162: 'Sophos',
  AC3A7A: 'Roku',
  AC44F2: 'Yamaha',
  ACCC8E: 'Axis Communications',
  B02A43: 'Google',
  B03956: 'Netgear',
  B061A9: 'Yealink',
  B0E892: 'Epson',
  B80756: 'Cisco Meraki',
  B81E0B: 'Extreme Networks',
  B827EB: 'Raspberry Pi',
  B898B0: 'Atlona',
  B8A386: 'D-Link',
  B8A44F: 'Axis Communications',
  B8C111: 'Apple',
  B8D526: 'Zyxel',
  BC0EAB: 'Samsung',
  BC0FF3: 'HP',
  BC671C: 'Cisco',
  BC9B5E: 'Hikvision',
  BC9FE4: 'HPE Aruba',
  BCC427: 'Huawei',
  C074AD: 'Grandstream',
  C0D682: 'Arista Networks',
  C44268: 'Crestron',
  C45AB1: 'Dell',
  C4AAC4: 'Dahua',
  C4E3CE: 'EnGenius',
  CC08FB: 'TP-Link',
  CC2DE0: 'MikroTik',
  CCBDD3: 'Ultimaker',
  D834EE: 'Shure',
  D8C262: 'Ubiquiti',
  E0A700: 'Verkada',
  E843B6: 'QNAP',
};

/**
 * The bit that marks an address as locally administered: a randomized phone
 * MAC or one set by hand, which belongs to no manufacturer at all. It is the
 * second-least-significant bit of the first octet.
 */
const LOCALLY_ADMINISTERED_BIT = 0b10;
const HEX = 16;
/** How many hex digits of an address make up its first octet. */
const FIRST_OCTET_DIGITS = 2;

/**
 * The manufacturer a MAC address names, or null when the table does not carry
 * it, the address is locally administered (a randomized or hand-set address
 * names no maker), or too few digits have been typed to tell. Partial text
 * answers as soon as the first three octets are in, so the item form can hint
 * while someone is still typing or has just scanned a label.
 */
export function vendorForMac(raw: string): string | null {
  const digits = macHexDigits(raw);
  if (digits.length < OUI_HEX_DIGITS || digits.length > MAC_HEX_DIGITS) {
    return null;
  }
  const firstOctet = Number.parseInt(digits.slice(0, FIRST_OCTET_DIGITS), HEX);
  if ((firstOctet & LOCALLY_ADMINISTERED_BIT) !== 0) {
    return null;
  }
  return OUI_VENDORS[digits.slice(0, OUI_HEX_DIGITS).toUpperCase()] ?? null;
}

/**
 * The maker to fill in for an imported device whose own make column was blank,
 * from its MAC; '' when the address names none, so the caller leaves the field
 * as it found it rather than writing a guess into it.
 */
export function makeFromMac(raw: string): string {
  return isMacAddress(raw) ? (vendorForMac(raw) ?? '') : '';
}
