import { statutoryReturnCsv } from './statutory-csv.js';

describe('statutoryReturnCsv (T-1102)', () => {
  it('writes rupees per person, a totals row, and defuses formulas', () => {
    const csv = statutoryReturnCsv('2026-10', [
      {
        name: '=Deepa',
        email: 'a@example.test',
        pfPaise: 180_000,
        esicPaise: 5,
      },
      {
        name: 'Deepa',
        email: 'b@example.test',
        pfPaise: 0,
        esicPaise: 162_550,
      },
    ]);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe(
      'Month,Name,Email,Employer PF (INR),Employer ESIC (INR),Total (INR)',
    );
    expect(lines[1]).toBe(
      "2026-10,'=Deepa,a@example.test,1800.00,0.05,1800.05",
    );
    expect(lines[2]).toBe('2026-10,Deepa,b@example.test,0.00,1625.50,1625.50');
    expect(lines[3]).toBe('2026-10,Total,,1800.00,1625.55,3425.55');
    expect(lines[4]).toBe('');
  });

  it('adds the UAN and ESIC number columns only with `withIds` (T-1180)', () => {
    const rows = [
      {
        name: 'Deepa',
        email: 'a@example.test',
        pfPaise: 180_000,
        esicPaise: 5,
        uan: '100123456789',
        esicNumber: '1234567890',
      },
      { name: 'Deepa', email: 'b@example.test', pfPaise: 100, esicPaise: 0 },
    ];
    const withIds = statutoryReturnCsv('2026-10', rows, true)
      .slice(1)
      .split('\r\n');
    expect(withIds[0]).toBe(
      'Month,Name,Email,UAN,ESIC number,Employer PF (INR),Employer ESIC (INR),Total (INR)',
    );
    expect(withIds[1]).toBe(
      '2026-10,Deepa,a@example.test,100123456789,1234567890,1800.00,0.05,1800.05',
    );
    expect(withIds[2]).toBe('2026-10,Deepa,b@example.test,,,1.00,0.00,1.00');
    expect(withIds[3]).toBe('2026-10,Total,,,,1801.00,0.05,1801.05');

    const without = statutoryReturnCsv('2026-10', rows);
    expect(without).not.toContain('UAN');
    expect(without).not.toContain('100123456789');
    expect(without).not.toContain('1234567890');
  });
});
