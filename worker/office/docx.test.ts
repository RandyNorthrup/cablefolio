// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { readZipStored, zipEntryText } from '../../shared/zip.ts';
import { docxDocument } from './docx.ts';

// The document writer: the parts Word looks for are there, each block
// becomes the paragraph or table Word expects with its named style, text
// is escaped, a short table row is padded to the header's width, and a
// list is bulleted paragraphs.

describe('docxDocument', () => {
  it('writes headings, paragraphs, lists, and tables Word can open', () => {
    const bytes = docxDocument([
      { kind: 'heading', level: 1, text: 'Acme <Dental>' },
      { kind: 'paragraph', text: 'Generated 2026-09-15', muted: true },
      { kind: 'heading', level: 2, text: 'Clinic' },
      { kind: 'list', items: ['Ana & co', 'Bob'] },
      {
        kind: 'table',
        header: ['Name', 'Type', 'Serial'],
        rows: [['Core', 'Switch', '=SUM(A1)'], ['Short row']],
      },
    ]);
    const entries = readZipStored(bytes);
    expect(entries.map((entry) => entry.name)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
      'word/_rels/document.xml.rels',
      'word/styles.xml',
    ]);
    const document = zipEntryText(entries, 'word/document.xml') ?? '';
    expect(document).toContain(
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Acme &lt;Dental&gt;</w:t></w:r></w:p>',
    );
    expect(document).toContain('<w:color w:val="666666"/>');
    expect(document).toContain('<w:pStyle w:val="ListParagraph"/>');
    expect(document).toContain('<w:t xml:space="preserve">• Ana &amp; co</w:t>');
    // The header row repeats across pages and is bold; the short row is padded to three cells.
    expect(document).toContain('<w:tblHeader/>');
    expect(document).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Name</w:t>');
    expect(document).toContain('<w:t xml:space="preserve">=SUM(A1)</w:t>');
    const rows = document.split('<w:tr>').length - 1;
    expect(rows).toBe(3);
    expect(document.split('<w:tc>').length - 1).toBe(9);
    expect(document).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    const styles = zipEntryText(entries, 'word/styles.xml') ?? '';
    expect(styles).toContain('w:styleId="Heading3"');
    expect(styles).toContain('w:styleId="TableGrid"');
    expect(zipEntryText(entries, '[Content_Types].xml')).toContain('/word/document.xml');
  });

  it('writes an empty document for no blocks at all', () => {
    const document = zipEntryText(readZipStored(docxDocument([])), 'word/document.xml') ?? '';
    expect(document).toContain('<w:body><w:sectPr>');
  });
});
