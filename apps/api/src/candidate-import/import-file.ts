import { CANDIDATE_IMPORT_MAX_ROWS } from '@fa/shared';
import { LeadCsvError, decodeCsv, parseCsv } from '../leads/lead-csv.js';
import { ImportFileError } from './import-file-error.js';
import { isOldExcel, isZip, readXlsx, XLSX_OLD_FORMAT } from './xlsx-reader.js';

export const IMPORT_TOO_MANY = `Import at most ${CANDIDATE_IMPORT_MAX_ROWS} candidates at a time.`;
export const IMPORT_EMPTY =
  'This file has no candidates. Add a header row and at least one candidate below it.';

/** The two sentences above for another kind of row (the data migration reads clients and jobs with the same reader, T-870). */
const tooMany = (noun: string, max: number) =>
  `Import at most ${max} ${noun} at a time.`;
const empty = (noun: string) =>
  `This file has no ${noun}. Add a header row and at least one row below it.`;
export const IMPORT_NO_HEADERS =
  'The first row must name the columns. Add a header to every column you want to import.';

export type ImportFormat = 'CSV' | 'XLSX';

/** A file read into its header row and the rows below it (cells are raw text, a short row is padded when read). */
export type ImportFile = {
  format: ImportFormat;
  headers: string[];
  rows: { line: number; fields: string[] }[];
};

/**
 * Reads a CSV (UTF-8) or `.xlsx` upload (T-840, D-288). The kind comes from the bytes, never from the name or the
 * browser's type. Throws `ImportFileError` (a sentence for a 400) when the file can't be read, has no header or no
 * rows, has two columns with the same header, or has too many rows. Fully blank rows are skipped.
 */
export function readImportFile(
  buffer: Buffer,
  noun?: string,
  maxRows: number = CANDIDATE_IMPORT_MAX_ROWS,
): ImportFile {
  const emptyText = noun ? empty(noun) : IMPORT_EMPTY;
  const tooManyText = noun ? tooMany(noun, maxRows) : IMPORT_TOO_MANY;
  if (isOldExcel(buffer)) throw new ImportFileError(XLSX_OLD_FORMAT);
  let format: ImportFormat;
  let records: { line: number; fields: string[] }[];
  try {
    if (isZip(buffer)) {
      format = 'XLSX';
      records = readXlsx(buffer, maxRows + 1);
    } else {
      format = 'CSV';
      records = parseCsv(decodeCsv(buffer));
    }
  } catch (error) {
    if (error instanceof LeadCsvError) throw new ImportFileError(error.message);
    throw error;
  }
  if (records.length === 0) throw new ImportFileError(emptyText);
  const [header, ...rows] = records;
  const headers = header.fields.map((cell) => cell.trim());
  if (headers.every((name) => name === '')) {
    throw new ImportFileError(IMPORT_NO_HEADERS);
  }
  const seen = new Set<string>();
  for (const name of headers) {
    if (name === '') continue;
    if (seen.has(name)) {
      throw new ImportFileError(
        `The column "${name}" appears twice. Give each column its own name and try again.`,
      );
    }
    seen.add(name);
  }
  if (rows.length === 0) throw new ImportFileError(emptyText);
  if (rows.length > maxRows) {
    throw new ImportFileError(tooManyText);
  }
  return { format, headers, rows };
}
