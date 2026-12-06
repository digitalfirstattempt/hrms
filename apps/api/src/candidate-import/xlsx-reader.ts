import { inflateRawSync } from 'node:zlib';
import { ImportFileError } from './import-file-error.js';

/**
 * A small reader for the first sheet of an Excel `.xlsx` file (T-840, D-288). Hand-written with `node:zlib` so the
 * API takes no new dependency (the writer for report exports is hand-written too, `reports/report-xlsx.ts`). It
 * reads cell text only: shared strings, inline strings and numbers; formulas give their last saved value and dates
 * come out as the serial number Excel stores.
 */

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const STORED = 0;
const DEFLATE = 8;
/** What one unpacked part may grow to; a zip bomb stops here. */
const MAX_PART_BYTES = 16 * 1024 * 1024;
const MAX_ENTRIES = 200;

export const XLSX_NOT_READABLE =
  'This Excel file could not be read. Save it as .xlsx (or CSV) and try again.';
export const XLSX_OLD_FORMAT =
  'This is an old Excel (.xls) file. Open it in Excel and save it as .xlsx or CSV, then try again.';

/** The bytes start like a zip archive, which every `.xlsx` is. */
export const isZip = (buffer: Buffer) =>
  buffer.length > 4 && buffer.readUInt32LE(0) === LOCAL;

/** An old binary Excel file (OLE2 container). */
export const isOldExcel = (buffer: Buffer) =>
  buffer.length > 8 &&
  buffer.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'));

type Part = { method: number; compressed: Buffer; size: number };

/** The named parts of the archive, found through its central directory. */
function readParts(buffer: Buffer): Map<string, Part> {
  let end = -1;
  for (
    let i = buffer.length - 22;
    i >= Math.max(0, buffer.length - 22 - 0xffff);
    i--
  ) {
    if (buffer.readUInt32LE(i) === END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ImportFileError(XLSX_NOT_READABLE);
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  if (count > MAX_ENTRIES) throw new ImportFileError(XLSX_NOT_READABLE);
  const parts = new Map<string, Part>();
  for (let n = 0; n < count; n++) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL) {
      throw new ImportFileError(XLSX_NOT_READABLE);
    }
    const method = buffer.readUInt16LE(at + 10);
    const compressedSize = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== LOCAL) {
      throw new ImportFileError(XLSX_NOT_READABLE);
    }
    const start =
      local +
      30 +
      buffer.readUInt16LE(local + 26) +
      buffer.readUInt16LE(local + 28);
    if (start + compressedSize > buffer.length)
      throw new ImportFileError(XLSX_NOT_READABLE);
    parts.set(name, {
      method,
      compressed: buffer.subarray(start, start + compressedSize),
      size,
    });
  }
  return parts;
}

function unpack(parts: Map<string, Part>, name: string): string | null {
  const part = parts.get(name);
  if (!part) return null;
  if (part.size > MAX_PART_BYTES) throw new ImportFileError(XLSX_NOT_READABLE);
  try {
    if (part.method === STORED) return part.compressed.toString('utf8');
    if (part.method === DEFLATE) {
      return inflateRawSync(part.compressed, {
        maxOutputLength: MAX_PART_BYTES,
      }).toString('utf8');
    }
  } catch {
    throw new ImportFileError(XLSX_NOT_READABLE);
  }
  throw new ImportFileError(XLSX_NOT_READABLE);
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** The character a numeric reference names, or the reference as written when it names none (0 or past U+10FFFF). */
function charOf(whole: string, code: number): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : whole;
}

function decodeXml(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g,
    (whole, name: string) => {
      if (name.startsWith('#x')) {
        return charOf(whole, parseInt(name.slice(2), 16));
      }
      if (name.startsWith('#'))
        return charOf(whole, parseInt(name.slice(1), 10));
      return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
    },
  );
}

/** All `<t>` text inside one element, joined (rich text splits a string into runs). */
const textOf = (xml: string) =>
  [
    ...xml
      .replace(/<rPh\b[^>]*>[\s\S]*?<\/rPh>/g, '')
      .matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g),
  ]
    .map((m) => decodeXml(m[1]))
    .join('');

/** Zero-based column of a cell reference such as `AB12`. */
function columnOf(ref: string): number {
  let column = 0;
  for (const char of ref.replace(/[^A-Za-z]/g, '').toUpperCase()) {
    column = column * 26 + (char.charCodeAt(0) - 64);
  }
  return column - 1;
}

/** A number cell as Excel would show it for a whole number (no exponent), else the stored text. */
function numberText(raw: string): string {
  if (raw.trim() === '') return '';
  const value = Number(raw);
  return Number.isFinite(value) && Number.isSafeInteger(value)
    ? String(value)
    : raw;
}

/**
 * The first worksheet as rows of text cells, with the 1-based sheet row each came from. Reading stops once there
 * are more than `maxRows` rows, so a huge sheet is not parsed to the end only to be refused.
 */
export function readXlsx(
  buffer: Buffer,
  maxRows = Infinity,
): { line: number; fields: string[] }[] {
  const parts = readParts(buffer);
  const workbook = unpack(parts, 'xl/workbook.xml');
  if (workbook === null) throw new ImportFileError(XLSX_NOT_READABLE);
  const rels = unpack(parts, 'xl/_rels/workbook.xml.rels') ?? '';
  const first = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(workbook);
  let path = 'xl/worksheets/sheet1.xml';
  if (first) {
    // Compared as plain text: the id comes from the upload and is never put into a pattern.
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)]
      .map((m) => m[0])
      .find((tag) => /\bId="([^"]*)"/.exec(tag)?.[1] === first[1]);
    const target = rel ? /\bTarget="([^"]+)"/.exec(rel)?.[1] : undefined;
    if (target)
      path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  const sheet = unpack(parts, path);
  if (sheet === null) throw new ImportFileError(XLSX_NOT_READABLE);

  const sharedXml = unpack(parts, 'xl/sharedStrings.xml');
  const shared = sharedXml
    ? [...sharedXml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map(
        (m) => textOf(m[1] ?? ''),
      )
    : [];

  const rows: { line: number; fields: string[] }[] = [];
  for (const row of sheet.matchAll(
    /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g,
  )) {
    if (rows.length > maxRows) break;
    const line = Number(/\br="(\d+)"/.exec(row[1])?.[1] ?? rows.length + 1);
    const fields: string[] = [];
    for (const cell of (row[2] ?? '').matchAll(
      /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
    )) {
      const attrs = cell[1];
      const column = columnOf(/\br="([A-Za-z]+\d+)"/.exec(attrs)?.[1] ?? '');
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n';
      const body = cell[2] ?? '';
      const value = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = '';
      if (type === 'inlineStr') text = textOf(body);
      else if (value !== undefined && type === 's')
        text = shared[Number(value)] ?? '';
      else if (value !== undefined && type === 'b')
        text = value === '1' ? 'TRUE' : 'FALSE';
      else if (value !== undefined && type === 'n') text = numberText(value);
      else if (value !== undefined) text = decodeXml(value);
      if (column < 0 || column > 255) continue;
      while (fields.length < column) fields.push('');
      fields[column] = text;
    }
    if (fields.some((field) => field.trim() !== ''))
      rows.push({ line, fields });
  }
  return rows;
}
