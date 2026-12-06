import {
  purgedReconciliationCsv,
  reconciliationCsv,
} from './data-migration-report.js';

const row = (over: Record<string, unknown> = {}) => ({
  row: 2,
  externalId: 'A1',
  outcome: 'CREATED' as const,
  reason: '',
  cells: [] as string[],
  ...over,
});

describe('reconciliationCsv: edges', () => {
  const incomplete = (recorded: number, source: number) =>
    `Incomplete: only ${recorded} of ${source} source rows were recorded. The import stopped early; send the file again to finish.`;

  it('adds the Incomplete line when fewer rows were recorded than the file had', () => {
    const csv = reconciliationCsv(['Id'], [row(), row({ row: 3 })], 5);
    expect(csv.endsWith(`${incomplete(2, 5)}\r\n`)).toBe(true);
  });

  it('adds the Incomplete line when more rows than the file had were recorded', () => {
    const csv = reconciliationCsv(['Id'], [row(), row({ row: 3 })], 1);
    expect(csv).toContain(incomplete(2, 1));
  });

  it('has no Incomplete line when the counts match, or when the source count is left out', () => {
    expect(reconciliationCsv(['Id'], [row()], 1)).not.toContain('Incomplete');
    expect(reconciliationCsv(['Id'], [row()])).not.toContain('Incomplete');
  });

  it('with no rows and a source count, only the header and the Incomplete line', () => {
    const csv = reconciliationCsv(['Id'], [], 3).replace('\uFEFF', '');
    expect(csv.split('\r\n')).toEqual([
      'Row,Id in the old system,Result,Why,Id',
      incomplete(0, 3),
      '',
    ]);
  });

  it('names the person column Person by default and the given word otherwise', () => {
    const named = [row({ person: 'Deepa' })];
    expect(reconciliationCsv(['Id'], named)).toContain('Why,Person,Id');
    expect(reconciliationCsv(['Id'], named, 1, 'Owner')).toContain(
      'Why,Owner,Id',
    );
  });

  it('keeps the person column blank for a row with no person or an empty one', () => {
    const csv = reconciliationCsv(
      ['Id'],
      [row({ person: '' }), row({ row: 3, person: 'Deepa' }), row({ row: 4 })],
    );
    const lines = csv.replace('\uFEFF', '').split('\r\n');
    expect(lines[1]).toBe('2,A1,Created,,');
    expect(lines[2]).toBe('3,A1,Created,,Deepa');
    expect(lines[3]).toBe('4,A1,Created,,');
  });

  it('quotes a reason with a comma and keeps UTF-8 names intact', () => {
    const csv = reconciliationCsv(
      ['Name'],
      [row({ outcome: 'FAILED', reason: 'a, b', cells: ['Zoë'] })],
    );
    expect(csv).toContain('2,A1,Failed,"a, b",Zoë');
  });
});

describe('purgedReconciliationCsv: edges', () => {
  const counts = { sourceRows: 10, created: 6, skipped: 3, failed: 1 };

  it('mentions updated rows only when there are some', () => {
    const at = new Date('2026-11-08T09:00:00Z');
    expect(
      purgedReconciliationCsv(['Id'], at, { ...counts, updated: 2 }),
    ).toContain('6 created, 2 updated, 3 skipped');
    expect(
      purgedReconciliationCsv(['Id'], at, { ...counts, updated: 0 }),
    ).not.toContain('updated');
    expect(purgedReconciliationCsv(['Id'], at, counts)).not.toContain(
      'updated',
    );
  });

  it('shows the purge day as the India day, not the UTC day', () => {
    // 20:00 UTC on 30 Nov is 01:30 IST on 1 Dec.
    const csv = purgedReconciliationCsv(
      ['Id'],
      new Date('2026-11-30T20:00:00Z'),
      counts,
    );
    expect(csv).toContain('cleared on 2026-12-01 under');
    expect(csv).not.toContain('2026-11-30');
  });

  it('shows the same day for a purge late in the India day', () => {
    // 18:29 UTC is 23:59 IST the same day.
    const csv = purgedReconciliationCsv(
      ['Id'],
      new Date('2026-11-30T18:29:00Z'),
      counts,
    );
    expect(csv).toContain('cleared on 2026-11-30 under');
  });

  it('writes the headers quoted as csv fields and a BOM', () => {
    const csv = purgedReconciliationCsv(
      ['Id', 'Company, Ltd'],
      new Date('2026-11-08T09:00:00Z'),
      counts,
    );
    expect(csv.startsWith('\uFEFFId,"Company, Ltd"\r\n')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});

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
