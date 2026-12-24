// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// IT Glue configurations, as the CSV export writes them and as the API's
// JSON export wraps them. Serials, MACs, and addresses are invented; the
// configuration types are the free-text kinds an organization tends to
// have, so the type guess has words to read.

export const ITGLUE_CSV = [
  'Organization,Name,Hostname,Primary IP,MAC Address,Serial Number,Asset Tag,Manufacturer,Model,Configuration Type,Configuration Status,Operating System,Location',
  'Acme Dental,Core switch,core-sw,10.1.0.2,00:11:22:33:44:01,FDO2001A,AT-100,Cisco,C9200L-24P,Managed Switch,Active,,Server room',
  'Acme Dental,Edge,edge-fw,10.1.0.1,00:11:22:33:44:02,FGT60F001,AT-101,Fortinet,FortiGate 60F,Firewall,Active,FortiOS 7.4,Server room',
  'Acme Dental,,lobby-ap,10.1.0.20,00:11:22:33:44:03,AP515-77,,Aruba,AP-515,Wireless Access Point,Active,,Lobby',
  'Acme Dental,Reception PC,reception,10.1.0.50,00:11:22:33:44:04,DELL-0001,AT-200,Dell,OptiPlex 7010,Workstation,Active,Windows 11,Reception',
  'Acme Dental,Copier,,10.1.0.60,00:11:22:33:44:05,KM-9,,Konica Minolta,bizhub C250i,Printer,Retired,,Back office',
].join('\n');

export const ITGLUE_JSON = JSON.stringify({
  data: [
    {
      id: '1001',
      type: 'configurations',
      attributes: {
        'organization-name': 'Acme Dental',
        name: 'Core switch',
        hostname: 'core-sw',
        'primary-ip': '10.1.0.2',
        'mac-address': '00:11:22:33:44:01',
        'serial-number': 'FDO2001A',
        'asset-tag': 'AT-100',
        'manufacturer-name': 'Cisco',
        'model-name': 'C9200L-24P',
        'configuration-type-name': 'Managed Switch',
        'configuration-status-name': 'Active',
        'operating-system-name': null,
        'location-name': 'Server room',
        'created-at': '2026-01-01T00:00:00Z',
      },
    },
    {
      id: '1002',
      type: 'configurations',
      attributes: {
        'organization-name': 'Acme Dental',
        name: 'Edge',
        hostname: 'edge-fw',
        'primary-ip': '10.1.0.1',
        'mac-address': '00:11:22:33:44:02',
        'serial-number': 'FGT60F001',
        'manufacturer-name': 'Fortinet',
        'model-name': 'FortiGate 60F',
        'configuration-type-name': 'Firewall',
        'configuration-status-name': 'Active',
        'operating-system-name': 'FortiOS 7.4',
        'location-name': 'Server room',
      },
    },
  ],
});
