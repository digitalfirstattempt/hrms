import { LEAD_IMPORT_MAX_ROWS } from '@fa/shared';
import {
  decodeCsv,
  LEAD_IMPORT_TOO_LARGE,
  LEAD_IMPORT_TOO_MANY,
  LeadCsvError,
  parseCsv,
  parseLeadCsv,
} from './lead-csv.js';

describe('parseCsv', () => {
  it('reads plain rows with LF and CRLF line ends', () => {
    expect(parseCsv('a,b\n1,2\r\n3,4')).toEqual([
      { line: 1, fields: ['a', 'b'] },
      { line: 2, fields: ['1', '2'] },
      { line: 3, fields: ['3', '4'] },
    ]);
  });

  it('reads quoted fields with commas, escaped quotes and line breaks', () => {
    const records = parseCsv('a,b\n"x, ""y""","l1\nl2"\nlast,row');
    expect(records[1].fields).toEqual(['x, "y"', 'l1\nl2']);
    expect(records[2]).toEqual({ line: 4, fields: ['last', 'row'] });
  });

  it('keeps empty fields and skips blank lines but counts them', () => {
    expect(parseCsv('a,b,c\n\n,,\n1,,3\n')).toEqual([
      { line: 1, fields: ['a', 'b', 'c'] },
      { line: 3, fields: ['', '', ''] },
      { line: 4, fields: ['1', '', '3'] },
    ]);
  });

  it('keeps a quoted empty value as a record', () => {
    expect(parseCsv('a\n""')).toEqual([
      { line: 1, fields: ['a'] },
      { line: 2, fields: [''] },
    ]);
  });

  it('refuses a quote that never closes', () => {
    expect(() => parseCsv('a,b\n"open,1')).toThrow(LeadCsvError);
  });
});

describe('decodeCsv', () => {
  it('strips a byte-order mark', () => {
    expect(decodeCsv(Buffer.from('﻿name,phone'))).toBe('name,phone');
  });

  it('refuses NUL bytes and invalid UTF-8', () => {
    expect(() => decodeCsv(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]))).toThrow(
      LeadCsvError,
    );
    expect(() => decodeCsv(Buffer.from([0x61, 0xff, 0xfe]))).toThrow(
      LeadCsvError,
    );
  });
});

describe('parseLeadCsv', () => {
  const csv = (text: string) => Buffer.from(text);

  it('maps columns ignoring case, spacing and unknown columns', () => {
    const [row] = parseLeadCsv(
      csv(
        ' Name , PHONE,Source,Experience Months,Extra\nDeepa,98765 43210,Naukri,12,x\n',
      ),
    );
    expect(row.line).toBe(2);
    expect(row.rawPhone).toBe('98765 43210');
    expect(row.cells).toMatchObject({
      name: 'Deepa',
      source: 'Naukri',
      experience_months: '12',
      email: '',
    });
  });

  it('names the missing required columns', () => {
    expect(() => parseLeadCsv(csv('name,email\nDeepa,d@example.test'))).toThrow(
      'phone, source',
    );
  });

  it('refuses a file with only a header or nothing', () => {
    expect(() => parseLeadCsv(csv('name,phone,source\n'))).toThrow(
      LeadCsvError,
    );
    expect(() => parseLeadCsv(csv(''))).toThrow(LeadCsvError);
  });

  it('refuses more than the row limit', () => {
    const rows = Array.from(
      { length: LEAD_IMPORT_MAX_ROWS + 1 },
      () => 'Deepa,9876543210,Naukri',
    ).join('\n');
    expect(() => parseLeadCsv(csv(`name,phone,source\n${rows}`))).toThrow(
      LEAD_IMPORT_TOO_MANY,
    );
  });
});

describe('import limit sentences', () => {
  it('state the limits from the shared constants', () => {
    expect(LEAD_IMPORT_TOO_LARGE).toBe('The CSV file must be 1 MB or smaller.');
    expect(LEAD_IMPORT_TOO_MANY).toBe(
      `Import at most ${LEAD_IMPORT_MAX_ROWS} leads at a time.`,
    );
  });
});
