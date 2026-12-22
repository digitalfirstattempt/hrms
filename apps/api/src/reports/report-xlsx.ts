import { crc32, deflateRawSync } from 'node:zlib';
import { daysBetween } from '../common/date-only.js';
import type { ReportCell, ReportColumn } from './dto/report.response.js';
import { percentText, rupeesText } from './report-csv.js';

/**
 * A minimal Excel writer (T-797, D-131): one sheet, a bold frozen header row, text and numbers, money
 * as a number with two decimals. An `.xlsx` is a zip of a few XML parts, written here with `node:zlib`
 * so the report builder needs no dependency (the PDFs are hand-written the same way, D-027).
 * Text goes in as an inline string, which a spreadsheet never evaluates, so a name that starts with
 * `=` stays text and needs no CSV-style prefix.
 */

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Drops the characters XML 1.0 cannot hold: control codes except tab, line feed and carriage return. */
function stripIllegalXml(text: string): string {
  return Array.from(text)
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
    })
    .join('');
}

function escapeXml(text: string): string {
  return stripIllegalXml(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** `0` is column A, `26` is AA. */
function columnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** Style ids in `STYLES`: 1 is the bold header, 2 a number with two decimals, 3 a date. */
const HEADER_STYLE = 1;
const MONEY_STYLE = 2;
const DATE_STYLE = 3;

const STYLES =
  XML_HEAD +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="d\\ mmm\\ yyyy"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '</cellXfs></styleSheet>';

/** Excel stores a date as the days since this one (its 1900 calendar, right from March 1900 on). */
const EXCEL_DAY_ZERO = '1899-12-30';

function textCell(ref: string, text: string, style?: number): string {
  const s = style === undefined ? '' : ` s="${style}"`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function dataCell(ref: string, column: ReportColumn, cell: ReportCell): string {
  if (cell === null) return '';
  if (typeof cell === 'number') {
    // Money is integer paise: written as its decimal text, never through a float.
    if (column.format === 'MONEY') {
      return `<c r="${ref}" s="${MONEY_STYLE}"><v>${rupeesText(cell)}</v></c>`;
    }
    // Basis points are a percent with two decimals, as the CSV writes them (T-1034).
    if (column.format === 'BASIS_POINTS') {
      return `<c r="${ref}"><v>${percentText(cell)}</v></c>`;
    }
    return `<c r="${ref}"><v>${cell}</v></c>`;
  }
  if (column.format === 'DATE') {
    return `<c r="${ref}" s="${DATE_STYLE}"><v>${daysBetween(EXCEL_DAY_ZERO, cell)}</v></c>`;
  }
  return textCell(ref, cell);
}

function sheetXml(columns: ReportColumn[], rows: ReportCell[][]): string {
  const widths = columns
    .map(
      (c, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${Math.min(Math.max(c.label.length + 4, 12), 40)}" customWidth="1"/>`,
    )
    .join('');
  const header = columns
    .map((c, i) => textCell(`${columnName(i)}1`, c.label, HEADER_STYLE))
    .join('');
  const body = rows
    .map((cells, r) => {
      const n = r + 2;
      const cs = cells
        .map((cell, i) => dataCell(`${columnName(i)}${n}`, columns[i], cell))
        .join('');
      return `<row r="${n}">${cs}</row>`;
    })
    .join('');
  return (
    XML_HEAD +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${widths}</cols>` +
    `<sheetData><row r="1">${header}</row>${body}</sheetData>` +
    '</worksheet>'
  );
}

/** A sheet name Excel accepts: at most 31 characters and none of `\ / ? * [ ] :`. */
export function sheetName(title: string): string {
  return title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report';
}

type ZipEntry = { name: string; data: Buffer };

/** A zip with every entry deflated: local headers, the data, then the central directory (APPNOTE 4.3). */
function zip(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time 00:00:00
    local.writeUInt16LE(0x21, 12); // date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, packed);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4); // version made by
    entry.writeUInt16LE(20, 6); // version needed
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(0, 12);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** The workbook for one table: the column labels, then every row. Money cells (integer paise) are written as rupees. */
export function reportXlsx(
  title: string,
  columns: ReportColumn[],
  rows: ReportCell[][],
): Buffer {
  const utf8 = (text: string) => Buffer.from(text, 'utf8');
  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const REL =
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG_REL =
    'http://schemas.openxmlformats.org/package/2006/relationships';
  return zip([
    {
      name: '[Content_Types].xml',
      data: utf8(
        XML_HEAD +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
          '</Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: utf8(
        XML_HEAD +
          `<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: utf8(
        XML_HEAD +
          `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="${escapeXml(sheetName(title))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: utf8(
        XML_HEAD +
          `<Relationships xmlns="${PKG_REL}">` +
          `<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
          `<Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/>` +
          '</Relationships>',
      ),
    },
    { name: 'xl/styles.xml', data: utf8(STYLES) },
    { name: 'xl/worksheets/sheet1.xml', data: utf8(sheetXml(columns, rows)) },
  ]);
}
