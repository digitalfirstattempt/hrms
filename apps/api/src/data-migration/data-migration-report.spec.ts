import {
  purgedReconciliationCsv,
  reconciliationCsv,
} from './data-migration-report.js';

describe('reconciliationCsv', () => {
  it('lists every row with its result and repeats the cells of a failed row', () => {
    const csv = reconciliationCsv(
      ['Id', 'Company'],
      [
        {
          row: 2,
          externalId: 'A1',
          outcome: 'CREATED',
          reason: '',
          person: '',
          cells: [],
        },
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

  it('adds a person column only when some row names one, and reads an old run with no person', () => {
    const row = {
      row: 2,
      externalId: 'A1',
      outcome: 'CREATED' as const,
      reason: '',
      cells: [],
    };
    const withPerson = reconciliationCsv(
      ['Id'],
      [
        { ...row, person: 'Deepa' },
        { ...row, row: 3, person: '' },
      ],
      2,
      'Manager',
    );
    expect(withPerson).toContain('Why,Manager,Id');
    expect(withPerson).toContain('2,A1,Created,,Deepa');
    expect(reconciliationCsv(['Id'], [row])).not.toContain('Person');
  });
});

describe('purgedReconciliationCsv', () => {
  it('keeps the header row and says the details were purged, with the kept counts', () => {
    const csv = purgedReconciliationCsv(
      ['Id', 'Company'],
      new Date('2026-11-08T09:00:00Z'),
      { sourceRows: 10, created: 6, skipped: 3, failed: 1 },
    );
    const lines = csv.replace('\uFEFF', '').split('\r\n');
    expect(lines[0]).toBe('Id,Company');
    expect(lines[1]).toContain('Details purged');
    expect(lines[1]).toContain('2026-11-08');
    expect(lines[1]).toContain(
      '10 source rows, 6 created, 3 skipped, 1 failed',
    );
    expect(lines[1]).not.toContain('Incomplete');
  });
});
