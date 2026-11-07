import {
  CANDIDATE_IMPORT_MAX_ROWS,
  STATEMENT_IMPORT_MAX_ROWS,
} from '@fa/shared';
import { crc32 } from 'node:zlib';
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
const column = (label: string) => ({
  key: label,
  label,
  format: 'TEXT' as const,
});

describe('readImportFile', () => {
  it('reads a CSV into headers and rows with their file line', () => {
    const file = readImportFile(
      csv('﻿Name,Phone\r\nDeepa,"98765 43210"\n\nAsha,9\n'),
    );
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
    const old = Buffer.concat([
      Buffer.from('d0cf11e0a1b11ae1', 'hex'),
      Buffer.alloc(32),
    ]);
    expect(() => readImportFile(old)).toThrow(XLSX_OLD_FORMAT);
    const broken = Buffer.concat([
      Buffer.from('PK\x03\x04', 'binary'),
      Buffer.alloc(40),
    ]);
    expect(() => readImportFile(broken)).toThrow(XLSX_NOT_READABLE);
    expect(() => readImportFile(Buffer.from([0x61, 0, 0x62]))).toThrow(
      ImportFileError,
    );
  });

  it('refuses an empty file, no data rows, no headers, a repeated header and too many rows', () => {
    expect(() => readImportFile(csv(''))).toThrow(IMPORT_EMPTY);
    expect(() => readImportFile(csv('name,phone\n'))).toThrow(IMPORT_EMPTY);
    expect(() => readImportFile(csv(',\nDeepa,1'))).toThrow(IMPORT_NO_HEADERS);
    expect(() => readImportFile(csv('name,name\nA,B'))).toThrow(
      /appears twice/,
    );
    const many = `name\n${'Deepa\n'.repeat(CANDIDATE_IMPORT_MAX_ROWS + 1)}`;
    expect(() => readImportFile(csv(many))).toThrow(IMPORT_TOO_MANY);
    expect(
      readImportFile(
        csv(`name\n${'Deepa\n'.repeat(CANDIDATE_IMPORT_MAX_ROWS)}`),
      ).rows,
    ).toHaveLength(CANDIDATE_IMPORT_MAX_ROWS);
  });

  it('takes a larger row limit from the caller (bank statements, T-1222)', () => {
    const rows = CANDIDATE_IMPORT_MAX_ROWS * 4;
    const file = readImportFile(
      csv(`name\n${'Deepa\n'.repeat(rows)}`),
      'statement lines',
      STATEMENT_IMPORT_MAX_ROWS,
    );
    expect(file.rows).toHaveLength(rows);
    expect(() =>
      readImportFile(
        csv(`name\n${'Deepa\n'.repeat(STATEMENT_IMPORT_MAX_ROWS + 1)}`),
        'statement lines',
        STATEMENT_IMPORT_MAX_ROWS,
      ),
    ).toThrow(
      `Import at most ${STATEMENT_IMPORT_MAX_ROWS} statement lines at a time.`,
    );
  });

  /** A stored (uncompressed) zip with path-like names, which `buildZip` refuses to write. */
  function buildZip(entries: { name: string; content: Buffer }[]): Buffer {
    const locals: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    for (const { name, content } of entries) {
      const nameBytes = Buffer.from(name);
      const crc = crc32(content);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(content.length, 18);
      local.writeUInt32LE(content.length, 22);
      local.writeUInt16LE(nameBytes.length, 26);
      const head = Buffer.alloc(46);
      head.writeUInt32LE(0x02014b50, 0);
      head.writeUInt16LE(20, 4);
      head.writeUInt16LE(20, 6);
      head.writeUInt32LE(crc, 16);
      head.writeUInt32LE(content.length, 20);
      head.writeUInt32LE(content.length, 24);
      head.writeUInt16LE(nameBytes.length, 28);
      head.writeUInt32LE(offset, 42);
      locals.push(local, nameBytes, content);
      central.push(head, nameBytes);
      offset += 30 + nameBytes.length + content.length;
    }
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
  }

  /** A minimal workbook whose first sheet is named by `rid`, with the given rows on sheet1. */
  function crafted(rid: string, relId: string, rows = 1) {
    const sheetRows = Array.from(
      { length: rows },
      (_, i) =>
        `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>${i === 0 ? 'name' : 'Deepa'}</t></is></c></row>`,
    ).join('');
    const utf8 = (text: string) => Buffer.from(text, 'utf8');
    return buildZip([
      {
        name: 'xl/workbook.xml',
        content: utf8(
          `<workbook><sheets><sheet name="S" r:id="${rid}"/></sheets></workbook>`,
        ),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        content: utf8(
          `<Relationships><Relationship Id="${relId}" Target="worksheets/sheet1.xml"/></Relationships>`,
        ),
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: utf8(
          `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`,
        ),
      },
    ]);
  }

  it('never turns the uploaded sheet id into a pattern: odd ids are read as text, fast', () => {
    expect(readImportFile(crafted('rId1', 'rId1', 2)).rows).toHaveLength(1);
    for (const rid of ['(', '(a+)+$', '[', '.*']) {
      const started = Date.now();
      // The id matches no relationship, so the reader falls back to sheet1 and still reads the file.
      expect(readImportFile(crafted(rid, 'rId1', 2)).rows).toHaveLength(1);
      expect(Date.now() - started).toBeLessThan(1000);
    }
    const long = 'a'.repeat(5000);
    const started = Date.now();
    readImportFile(crafted('(a+)+$', long, 2));
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('stops reading an Excel sheet past the row limit and refuses it', () => {
    expect(() =>
      readImportFile(crafted('rId1', 'rId1', CANDIDATE_IMPORT_MAX_ROWS + 50)),
    ).toThrow(IMPORT_TOO_MANY);
    expect(
      readImportFile(crafted('rId1', 'rId1', CANDIDATE_IMPORT_MAX_ROWS + 1))
        .rows,
    ).toHaveLength(CANDIDATE_IMPORT_MAX_ROWS);
  });
});
