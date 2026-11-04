import { CANDIDATE_IMPORT_MAX_ROWS } from '@fa/shared';
import { reportXlsx } from '../reports/report-xlsx.js';
import {
  IMPORT_EMPTY,
  IMPORT_NO_HEADERS,
  IMPORT_TOO_MANY,
  readImportFile,
} from './import-file.js';
import { ImportFileError } from './import-file-error.js';
import { XLSX_NOT_READABLE, XLSX_OLD_FORMAT } from './xlsx-reader.js';

const csv = (text: string) => Buffer.from(text, 'utf8');
const column = (label: string) => ({ key: label, label, format: 'TEXT' as const });

describe('readImportFile', () => {
  it('reads a CSV into headers and rows with their file line', () => {
    const file = readImportFile(csv('﻿Name,Phone\r\nDeepa,"98765 43210"\n\nAsha,9\n'));
    expect(file.format).toBe('CSV');
    expect(file.headers).toEqual(['Name', 'Phone']);
    expect(file.rows).toEqual([
      { line: 2, fields: ['Deepa', '98765 43210'] },
      { line: 4, fields: ['Asha', '9'] },
    ]);
  });

  it('reads the first sheet of an .xlsx file, text and numbers, by the bytes not the name', () => {
    const buffer = reportXlsx(
      'Candidates',
      [column('Full Name'), column('Mobile'), column('Notes')],
      [
        ['Deepa & Co <x>', 9876543210, null],
        ['Asha', '98765 43210', '=SUM(1)'],
      ],
    );
    const file = readImportFile(buffer);
    expect(file.format).toBe('XLSX');
    expect(file.headers).toEqual(['Full Name', 'Mobile', 'Notes']);
    expect(file.rows.map((row) => row.fields)).toEqual([
      ['Deepa & Co <x>', '9876543210'],
      ['Asha', '98765 43210', '=SUM(1)'],
    ]);
    expect(file.rows[0].line).toBe(2);
  });

  it('refuses an old .xls file, a broken zip and a binary file with a sentence', () => {
    const old = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(32)]);
    expect(() => readImportFile(old)).toThrow(XLSX_OLD_FORMAT);
    const broken = Buffer.concat([Buffer.from('PK\x03\x04', 'binary'), Buffer.alloc(40)]);
    expect(() => readImportFile(broken)).toThrow(XLSX_NOT_READABLE);
    expect(() => readImportFile(Buffer.from([0x61, 0, 0x62]))).toThrow(ImportFileError);
  });

  it('refuses an empty file, no data rows, no headers, a repeated header and too many rows', () => {
    expect(() => readImportFile(csv(''))).toThrow(IMPORT_EMPTY);
    expect(() => readImportFile(csv('name,phone\n'))).toThrow(IMPORT_EMPTY);
    expect(() => readImportFile(csv(',\nDeepa,1'))).toThrow(IMPORT_NO_HEADERS);
    expect(() => readImportFile(csv('name,name\nA,B'))).toThrow(/appears twice/);
    const many = `name\n${'Deepa\n'.repeat(CANDIDATE_IMPORT_MAX_ROWS + 1)}`;
    expect(() => readImportFile(csv(many))).toThrow(IMPORT_TOO_MANY);
    expect(readImportFile(csv(`name\n${'Deepa\n'.repeat(CANDIDATE_IMPORT_MAX_ROWS)}`)).rows).toHaveLength(
      CANDIDATE_IMPORT_MAX_ROWS,
    );
  });
});
