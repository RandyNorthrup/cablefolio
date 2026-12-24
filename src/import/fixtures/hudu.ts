// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Hudu assets, as an asset-layout CSV export writes them and as the API's
// JSON lists them (the layout's own fields under `fields[]`). Serials,
// MACs, and addresses are invented; the asset types are layout names.

export const HUDU_CSV = [
  'Name,Asset Type,Company,Primary Serial,Primary MAC,Primary IP,Primary Manufacturer,Primary Model,Hostname,Operating System,Archived',
  'Core switch,Network Device,Acme Dental,FDO2001A,00:11:22:33:44:01,10.1.0.2,Cisco,C9200L-24P Switch,core-sw,,false',
  'Edge,Firewall,Acme Dental,FGT60F001,00:11:22:33:44:02,10.1.0.1,Fortinet,FortiGate 60F,edge-fw,FortiOS 7.4,false',
  'Lobby AP,Access Point,Acme Dental,AP515-77,00:11:22:33:44:03,10.1.0.20,Aruba,AP-515,lobby-ap,,false',
  'Reception PC,Workstation,Acme Dental,DELL-0001,00:11:22:33:44:04,10.1.0.50,Dell,OptiPlex 7010,reception,Windows 11,false',
].join('\n');

export const HUDU_JSON = JSON.stringify({
  assets: [
    {
      id: 501,
      name: 'Core switch',
      asset_type: 'Network Device',
      company_name: 'Acme Dental',
      primary_serial: 'FDO2001A',
      primary_mac: '00:11:22:33:44:01',
      primary_ip: '10.1.0.2',
      primary_manufacturer: 'Cisco',
      primary_model: 'C9200L-24P Switch',
      archived: false,
      fields: [
        { label: 'Hostname', value: 'core-sw' },
        { label: 'Operating System', value: '' },
        { label: 'Notes', value: 'Second floor closet' },
      ],
    },
    {
      id: 502,
      name: 'Edge',
      asset_type: 'Firewall',
      company_name: 'Acme Dental',
      primary_serial: 'FGT60F001',
      primary_mac: '00:11:22:33:44:02',
      primary_ip: '10.1.0.1',
      primary_manufacturer: 'Fortinet',
      primary_model: 'FortiGate 60F',
      archived: false,
      fields: [
        { label: 'Hostname', value: 'edge-fw' },
        { label: 'Operating System', value: 'FortiOS 7.4' },
      ],
    },
  ],
});
