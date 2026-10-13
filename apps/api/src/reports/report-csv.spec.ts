import { csvField, reportCsv } from './report-csv.js';

describe('csvField', () => {
  it('writes numbers as they are and null as empty', () => {
    expect(csvField(12)).toBe('12');
    expect(csvField(33.3)).toBe('33.3');
    expect(csvField(null)).toBe('');
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(csvField('Deepa, Textiles')).toBe('"Deepa, Textiles"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('a\nb')).toBe('"a\nb"');
  });

  it('defuses a text value a spreadsheet would run as a formula', () => {
    expect(csvField('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvField('+91 98765')).toBe("'+91 98765");
    expect(csvField('-Deepa')).toBe("'-Deepa");
    expect(csvField('@Deepa')).toBe("'@Deepa");
  });

  it('leaves a negative number alone', () => {
    expect(csvField(-3)).toBe('-3');
  });
});

describe('reportCsv', () => {
  it('has the labels, the rows and the totals, with CRLF and a byte-order mark', () => {
    const csv = reportCsv(
      [
        { key: 'name', label: 'Recruiter', format: 'TEXT' },
        { key: 'joinings', label: 'Joinings', format: 'COUNT' },
        { key: 'success', label: 'Success %', format: 'PERCENT' },
      ],
      [
        ['Deepa', 2, 50],
        ['Deepa Two', 0, null],
      ],
      ['Total', 2, 40],
    );
    expect(csv).toBe(
      '﻿Recruiter,Joinings,Success %\r\nDeepa,2,50\r\nDeepa Two,0,\r\nTotal,2,40\r\n',
    );
  });
});
