// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CONTENT_TYPES_NS,
  OFFICE_RELS,
  PACKAGE_RELS_NS,
  WORDPROCESSING_NS,
  XML_HEAD,
} from './namespaces.ts';
import { escapeXml } from './xml.ts';
import { zipStored } from './zip.ts';

// A Word document written as WordprocessingML from a small block model —
// headings, paragraphs, bulleted lists, and tables — which is all a report
// needs as a document someone edits on. Styles are the four Word ships with by
// name (Normal, Heading 1–3, Table Grid), so the file opens looking like a Word
// file and its headings feed the navigation pane and a table of contents. No
// numbering part: a list is paragraphs with a bullet, which survives every
// editor the document is likely to meet.

/** The heading depths the document uses; Word's navigation pane follows them. */
const DEEPEST_HEADING = 3;
export const HEADING_LEVELS = [1, 2, DEEPEST_HEADING] as const;
export type HeadingLevel = (typeof HEADING_LEVELS)[number];

export type DocxBlock =
  | { readonly kind: 'heading'; readonly level: HeadingLevel; readonly text: string }
  | { readonly kind: 'paragraph'; readonly text: string; readonly muted?: boolean }
  | { readonly kind: 'list'; readonly items: readonly string[] }
  | {
      readonly kind: 'table';
      readonly header: readonly string[];
      readonly rows: readonly (readonly string[])[];
    };

export const DOCX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A4 in twentieths of a point, with 2 cm margins. */
const PAGE_WIDTH = 11_906;
const PAGE_HEIGHT = 16_838;
const PAGE_MARGIN = 1134;
/** Half-points: Word sizes text in halves. */
const BODY_SIZE = 22;
const HEADING_SIZES: Readonly<Record<HeadingLevel, number>> = { 1: 40, 2: 30, 3: 25 };
const MUTED_GREY = '666666';
/** Twentieths of a point above a heading. */
const HEADING_SPACE_BEFORE = 240;
const TABLE_BORDER_WIDTH = 4;
const CELL_MARGIN = 80;
const BULLET = '• ';

function run(text: string, bold = false, muted = false): string {
  const properties = [bold ? '<w:b/>' : '', muted ? `<w:color w:val="${MUTED_GREY}"/>` : ''].join(
    '',
  );
  return `<w:r>${properties === '' ? '' : `<w:rPr>${properties}</w:rPr>`}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function paragraph(text: string, style: string | null, muted = false): string {
  const properties = style === null ? '' : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`;
  return `<w:p>${properties}${run(text, false, muted)}</w:p>`;
}

function cell(text: string, bold: boolean): string {
  return `<w:tc><w:tcPr><w:tcMar><w:left w:w="${String(CELL_MARGIN)}" w:type="dxa"/><w:right w:w="${String(CELL_MARGIN)}" w:type="dxa"/></w:tcMar></w:tcPr><w:p>${run(text, bold)}</w:p></w:tc>`;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const width = Math.max(header.length, 1);
  const padded = (cells: readonly string[]) =>
    Array.from({ length: width }, (_, index) => cells[index] ?? '');
  const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${padded(header)
    .map((text) => cell(text, true))
    .join('')}</w:tr>`;
  const body = rows
    .map(
      (cells) =>
        `<w:tr>${padded(cells)
          .map((text) => cell(text, false))
          .join('')}</w:tr>`,
    )
    .join('');
  const grid = Array.from({ length: width }, () => '<w:gridCol/>').join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${head}${body}</w:tbl><w:p/>`;
}

function blockXml(block: DocxBlock): string {
  switch (block.kind) {
    case 'heading': {
      return paragraph(block.text, `Heading${String(block.level)}`);
    }
    case 'paragraph': {
      return paragraph(block.text, null, block.muted ?? false);
    }
    case 'list': {
      return block.items.map((item) => paragraph(`${BULLET}${item}`, 'ListParagraph')).join('');
    }
    case 'table': {
      return table(block.header, block.rows);
    }
  }
}

function headingStyle(level: HeadingLevel): string {
  return `<w:style w:type="paragraph" w:styleId="Heading${String(level)}"><w:name w:val="heading ${String(level)}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${String(HEADING_SPACE_BEFORE)}"/><w:outlineLvl w:val="${String(level - 1)}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${String(HEADING_SIZES[level])}"/></w:rPr></w:style>`;
}

const BORDER = `w:val="single" w:sz="${String(TABLE_BORDER_WIDTH)}" w:space="0" w:color="auto"`;
const STYLES_XML = `${XML_HEAD}<w:styles xmlns:w="${WORDPROCESSING_NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="${String(BODY_SIZE)}"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${HEADING_LEVELS.map((level) => headingStyle(level)).join('')}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="${String(PAGE_MARGIN / 2)}"/></w:pPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top ${BORDER}/><w:left ${BORDER}/><w:bottom ${BORDER}/><w:right ${BORDER}/><w:insideH ${BORDER}/><w:insideV ${BORDER}/></w:tblBorders></w:tblPr></w:style></w:styles>`;

/** The document as .docx bytes. */
export function docxDocument(blocks: readonly DocxBlock[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const body = blocks.map((block) => blockXml(block)).join('');
  const section = `<w:sectPr><w:pgSz w:w="${String(PAGE_WIDTH)}" w:h="${String(PAGE_HEIGHT)}"/><w:pgMar w:top="${String(PAGE_MARGIN)}" w:right="${String(PAGE_MARGIN)}" w:bottom="${String(PAGE_MARGIN)}" w:left="${String(PAGE_MARGIN)}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
  const document = `${XML_HEAD}<w:document xmlns:w="${WORDPROCESSING_NS}"><w:body>${body}${section}</w:body></w:document>`;
  const contentTypes = `${XML_HEAD}<Types xmlns="${CONTENT_TYPES_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const rootRels = `${XML_HEAD}<Relationships xmlns="${PACKAGE_RELS_NS}"><Relationship Id="rId1" Type="${OFFICE_RELS}/officeDocument" Target="word/document.xml"/></Relationships>`;
  const documentRels = `${XML_HEAD}<Relationships xmlns="${PACKAGE_RELS_NS}"><Relationship Id="rId1" Type="${OFFICE_RELS}/styles" Target="styles.xml"/></Relationships>`;
  return zipStored([
    { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
    { name: '_rels/.rels', data: encoder.encode(rootRels) },
    { name: 'word/document.xml', data: encoder.encode(document) },
    { name: 'word/_rels/document.xml.rels', data: encoder.encode(documentRels) },
    { name: 'word/styles.xml', data: encoder.encode(STYLES_XML) },
  ]);
}
