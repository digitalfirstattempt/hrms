/**
 * A small RFC 4180 CSV reader for the lead import (T-308, D-034). Hand-written so the API takes
 * no new dependency: quoted fields, `""` for a quote, commas and line breaks inside quotes, LF
 * or CRLF line ends, and a leading UTF-8 byte-order mark.
 */
import { LEAD_IMPORT_MAX_MB, LEAD_IMPORT_MAX_ROWS } from '@fa/shared';

export const LEAD_IMPORT_TOO_LARGE = `The CSV file must be ${LEAD_IMPORT_MAX_MB} MB or smaller.`;
export const LEAD_IMPORT_TOO_MANY = `Import at most ${LEAD_IMPORT_MAX_ROWS} leads at a time.`;
export const LEAD_IMPORT_NOT_TEXT =
  'This file is not a CSV text file. Save it as CSV (UTF-8) and try again.';
export const LEAD_IMPORT_UNCLOSED_QUOTE =
  'This file has a quoted value that never closes. Check the quotes and try again.';
export const LEAD_IMPORT_EMPTY =
  'This file has no leads. Add a header row and at least one lead below it.';

/** Columns every file needs, and the optional ones. Headers match ignoring case and spacing. */
export const LEAD_IMPORT_REQUIRED = ['name', 'phone', 'source'] as const;
export const LEAD_IMPORT_OPTIONAL = [
  'email',
  'skills',
  'experience_months',
  'location',
  'notes',
] as const;
export type LeadImportColumn =
  (typeof LEAD_IMPORT_REQUIRED)[number] | (typeof LEAD_IMPORT_OPTIONAL)[number];

/** A sentence for a 400: the file as a whole can't be read. */
export class LeadCsvError extends Error {}

export type CsvRecord = {
  /** 1-based line of the file where the record starts (the header is line 1). */
  line: number;
  fields: string[];
};

/** Splits CSV text into records. Fully blank lines are skipped (but still counted as lines). */
export function parseCsv(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  let line = 1;
  let startLine = 1;
  let i = 0;

  const endField = () => {
    fields.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    const blank = fields.length === 1 && fields[0] === '' && !wasQuoted;
    if (!blank) records.push({ line: startLine, fields });
    fields = [];
    wasQuoted = false;
  };

  while (i < text.length) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        if (char === '\n') line += 1;
        field += char;
      }
      i += 1;
      continue;
    }
    if (char === '"' && field === '') {
      quoted = true;
      wasQuoted = true;
    } else if (char === ',') {
      endField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      endRecord();
      line += 1;
      startLine = line;
    } else {
      field += char;
    }
    i += 1;
  }
  if (quoted) throw new LeadCsvError(LEAD_IMPORT_UNCLOSED_QUOTE);
  if (field !== '' || fields.length > 0 || wasQuoted) endRecord();
  return records;
}

/** UTF-8 text of an upload without its BOM; refuses binary files (NUL bytes, bad UTF-8, zip). */
export function decodeCsv(buffer: Buffer): string {
  if (buffer.includes(0)) throw new LeadCsvError(LEAD_IMPORT_NOT_TEXT);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new LeadCsvError(LEAD_IMPORT_NOT_TEXT);
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export type LeadCsvRow = {
  line: number;
  /** The trimmed cell per known column; a missing or short cell is `''`. */
  cells: Record<LeadImportColumn, string>;
  /** The phone cell exactly as written, for the report. */
  rawPhone: string;
};

const normalizeHeader = (header: string) =>
  header.trim().toLowerCase().replace(/\s+/g, '_');

/**
 * Reads an upload into rows keyed by column. Throws `LeadCsvError` (a sentence for a 400) when
 * the file is not text, has no header or no rows, lacks a required column, or has too many rows.
 * Unknown columns are ignored; a column named twice uses its first occurrence.
 */
export function parseLeadCsv(buffer: Buffer): LeadCsvRow[] {
  const records = parseCsv(decodeCsv(buffer));
  if (records.length === 0) throw new LeadCsvError(LEAD_IMPORT_EMPTY);
  const [header, ...body] = records;
  const known = new Set<string>([
    ...LEAD_IMPORT_REQUIRED,
    ...LEAD_IMPORT_OPTIONAL,
  ]);
  const index = new Map<LeadImportColumn, number>();
  header.fields.forEach((name, position) => {
    const key = normalizeHeader(name);
    if (known.has(key) && !index.has(key as LeadImportColumn)) {
      index.set(key as LeadImportColumn, position);
    }
  });
  const missing = LEAD_IMPORT_REQUIRED.filter((column) => !index.has(column));
  if (missing.length > 0) {
    throw new LeadCsvError(
      `The first row must name the columns. Add the missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`,
    );
  }
  if (body.length === 0) throw new LeadCsvError(LEAD_IMPORT_EMPTY);
  if (body.length > LEAD_IMPORT_MAX_ROWS) {
    throw new LeadCsvError(LEAD_IMPORT_TOO_MANY);
  }
  return body.map((record) => {
    const cell = (column: LeadImportColumn) => {
      const position = index.get(column);
      return position === undefined ? '' : (record.fields[position] ?? '');
    };
    return {
      line: record.line,
      rawPhone: cell('phone'),
      cells: {
        name: cell('name').trim(),
        phone: cell('phone').trim(),
        source: cell('source').trim(),
        email: cell('email').trim(),
        skills: cell('skills').trim(),
        experience_months: cell('experience_months').trim(),
        location: cell('location').trim(),
        notes: cell('notes').trim(),
      },
    };
  });
}
