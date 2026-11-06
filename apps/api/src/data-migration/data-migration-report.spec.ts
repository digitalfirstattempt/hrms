import { reconciliationCsv } from './data-migration-report.js';

describe('reconciliationCsv', () => {
  it('lists every row with its result and repeats the cells of a failed row', () => {
    const csv = reconciliationCsv(
      ['Id', 'Company'],
      [
        { row: 2, externalId: 'A1', outcome: 'CREATED', reason: '', person: '', cells: [] },
        {
          row: 3,
          externalId: 'A2',
          outcome: 'SKIPPED',
          reason: 'This id was imported before, so nothing was added.',
          person: '',
          cells: [],
        },
        {
          row: 4,
          externalId: 'A3',
          outcome: 'FAILED',
          reason: 'Enter the client name.',
          person: '',
          cells: ['A3', ''],
        },
      ],
    );
    expect(csv).toBe(
      '\uFEFFRow,Id in the old system,Result,Why,Id,Company\r\n' +
        '2,A1,Created,\r\n' +
        '3,A2,Skipped,"This id was imported before, so nothing was added."\r\n' +
        '4,A3,Failed,Enter the client name.,A3,\r\n',
    );
  });

  it('prefixes a formula-looking cell with an apostrophe', () => {
    const csv = reconciliationCsv(
      ['Company'],
      [
        {
          row: 2,
          externalId: '=1+1',
          outcome: 'FAILED',
          reason: 'x',
          person: '',
          cells: ['@SUM(A1)'],
        },
      ],
    );
    expect(csv).toContain("2,'=1+1,Failed,x,'@SUM(A1)");
  });
});
