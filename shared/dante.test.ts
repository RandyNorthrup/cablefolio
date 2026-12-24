// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  buildDanteCsv,
  danteCsvFileName,
  describeDanteRoute,
  parseDanteImport,
  summarizeDanteRoutes,
} from './dante.ts';

const PRESET_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<!-- Exported from Dante Controller -->
<preset>
  <name>Sanctuary &amp; Lobby</name>
  <device>
    <name>FOH-DSP-01</name>
    <samplerate>48000</samplerate>
    <encoding>24</encoding>
    <rxchannel danteId="1">
      <name>Pulpit &amp; Host</name>
      <subscribed_channel>Ch 01</subscribed_channel>
      <subscribed_device>SHURE-ULXD-01</subscribed_device>
    </rxchannel>
    <rxchannel danteId="2">
      <subscribed_channel>Ch 02</subscribed_channel>
      <subscribed_device>SHURE-ULXD-01</subscribed_device>
    </rxchannel>
    <rxchannel danteId="3">
      <name>Unused Input</name>
    </rxchannel>
  </device>
  <device>
    <name>AMP-BALCONY</name>
    <samplerate>44100</samplerate>
    <rxchannel danteId="1">
      <label>Main Left &#x2014; High</label>
      <subscribed_channel>Out 1</subscribed_channel>
      <subscribed_device>FOH-DSP-01</subscribed_device>
    </rxchannel>
  </device>
</preset>`;

describe('Dante routing parser and exporter', () => {
  it('parses Dante Controller preset XML, formats sample rates/PCM, decodes entities, and counts unsubscribed inputs', () => {
    const parsed = parseDanteImport(PRESET_XML);
    expect(parsed.format).toBe('xml');
    expect(parsed.presetName).toBe('Sanctuary & Lobby');
    expect(parsed.unsubscribed).toBe(1);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.routes).toEqual([
      {
        txDevice: 'SHURE-ULXD-01',
        txChannel: 'Ch 01',
        rxDevice: 'FOH-DSP-01',
        rxChannel: 'Pulpit & Host',
        sampleRate: '48 kHz',
        encoding: 'PCM 24',
        multicastFlow: '',
        notes: '',
      },
      {
        txDevice: 'SHURE-ULXD-01',
        txChannel: 'Ch 02',
        rxDevice: 'FOH-DSP-01',
        rxChannel: 'Ch 2',
        sampleRate: '48 kHz',
        encoding: 'PCM 24',
        multicastFlow: '',
        notes: '',
      },
      {
        txDevice: 'FOH-DSP-01',
        txChannel: 'Out 1',
        rxDevice: 'AMP-BALCONY',
        rxChannel: 'Main Left — High',
        sampleRate: '44.1 kHz',
        encoding: '',
        multicastFlow: '',
        notes: '',
      },
    ]);
  });

  it('parses CSV and TSV routing sheets and warns honestly on missing headers or incomplete rows', () => {
    const csv = [
      'Transmitter,Source Channel,Receiver,Destination Channel,Sample Rate,Bit Depth,Multicast,Notes',
      'STAGEBOX-A,In 1,CONSOLE-1,"Lead Vocal, Main",96000,32,239.69.0.1,Primary',
      ',,CONSOLE-1,Spare Input,,,,',
      'STAGEBOX-A,,CONSOLE-1,Broken Row,,,,',
    ].join('\r\n');
    const parsed = parseDanteImport(csv);
    expect(parsed.format).toBe('csv');
    expect(parsed.unsubscribed).toBe(1);
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.routes).toEqual([
      {
        txDevice: 'STAGEBOX-A',
        txChannel: 'In 1',
        rxDevice: 'CONSOLE-1',
        rxChannel: 'Lead Vocal, Main',
        sampleRate: '96 kHz',
        encoding: 'PCM 32',
        multicastFlow: '239.69.0.1',
        notes: 'Primary',
      },
    ]);

    const bad = parseDanteImport('Foo,Bar\n1,2\n');
    expect(bad.routes).toEqual([]);
    expect(bad.warnings[0]).toContain('Columns required');

    const emptyXml = parseDanteImport('<preset><name>Empty</name></preset>');
    expect(emptyXml.routes).toEqual([]);
    expect(emptyXml.warnings[0]).toContain('No <device>');
  });

  it('builds formula-safe UTF-8 BOM CSV exports, summary counts, and filenames', () => {
    const routes = [
      {
        txDevice: '=CMD()',
        txChannel: 'Ch 1',
        rxDevice: 'DSP-1',
        rxChannel: 'In 1',
        sampleRate: '48 kHz',
        encoding: 'PCM 24',
        multicastFlow: '239.69.1.1',
        notes: 'Checked',
      },
      {
        txDevice: 'dsp-1',
        txChannel: 'Out 1',
        rxDevice: 'AMP-1',
        rxChannel: 'Left',
        sampleRate: '48 kHz',
        encoding: 'PCM 24',
        multicastFlow: '',
        notes: '',
      },
    ];
    const csv = buildDanteCsv(routes);
    expect(csv.startsWith('\uFEFFTX Device,TX Channel,RX Device,RX Channel')).toBe(true);
    expect(csv).toContain("'=CMD(),Ch 1,DSP-1,In 1");
    expect(summarizeDanteRoutes(routes)).toEqual({
      routes: 2,
      txDevices: 2,
      rxDevices: 2,
      multicast: 1,
    });
    const second = routes[1];
    expect(second === undefined ? '' : describeDanteRoute(second)).toBe(
      'dsp-1 / Out 1 → AMP-1 / Left',
    );
    expect(danteCsvFileName('Main Sanctuary #1')).toBe('main-sanctuary-1-dante-routing.csv');
    expect(danteCsvFileName(' ')).toBe('property-dante-routing.csv');
  });

  it('handles TSV sheets, empty input, self-closing/unterminated XML comments, numeric/named entities, and non-numeric sample rates', () => {
    const blank = ' '.repeat(3);
    expect(parseDanteImport(blank).routes).toEqual([]);
    expect(parseDanteImport(blank).warnings[0]).toMatch(/header row/iu);

    const tsv = [
      'TX Device\tTX Channel\tRX Device\tRX Channel\tSample Rate\tEncoding',
      'MIC-1\tOut 1\tMIX-1\t"In ""A"""\t48 kHz\tPCM24',
      '',
    ].join('\n');
    const parsedTsv = parseDanteImport(tsv);
    expect(parsedTsv.format).toBe('csv');
    expect(parsedTsv.routes).toEqual([
      expect.objectContaining({
        txDevice: 'MIC-1',
        rxChannel: 'In "A"',
        sampleRate: '48 kHz',
        encoding: 'PCM24',
      }),
    ]);

    const xml = `<!-- unclosed? no --><preset>
      <device><name>&lt;AMP&gt; &quot;1&quot; &apos;A&apos; &#65; &#x9999999;</name>
        <samplerate>192000</samplerate>
        <encoding>16</encoding>
        <rxchannel danteId="1">
          <subscribed_channel>Ch 1</subscribed_channel>
          <subscribed_device>DSP</subscribed_device>
        </rxchannel>
        <rxchannel>
          <subscribed_channel>Ch 2</subscribed_channel>
          <subscribed_device>DSP</subscribed_device>
        </rxchannel>
        <rxchannel danteId="9">
          <subscribed_device>DSP</subscribed_device>
        </rxchannel>
      </device>
      <device><rxchannel danteId="1"><subscribed_channel>X</subscribed_channel><subscribed_device>Y</subscribed_device></rxchannel></device>
    </preset><!-- trailing`;
    const parsedXml = parseDanteImport(xml);
    expect(parsedXml.format).toBe('xml');
    expect(parsedXml.routes[0]).toMatchObject({
      rxDevice: `<AMP> "1" 'A' A &#x9999999;`,
      rxChannel: 'Ch 1',
      sampleRate: '192 kHz',
      encoding: 'PCM 16',
    });
    expect(parsedXml.unsubscribed).toBe(1);

    expect(parseDanteImport('TX Device,TX Channel,RX Device,RX Channel\n').warnings[0]).toMatch(
      /at least one routing row/iu,
    );
  });
});
