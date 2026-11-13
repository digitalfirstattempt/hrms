import {
  epfoEcrFile,
  esicContributionSheet,
  ESIC_SHEET_HEADINGS,
  type StatutoryLayoutRow,
} from './statutory-layouts.js';
import { BadRequestException } from '@nestjs/common';
import { statutoryReturnCsv } from './statutory-csv.js';

const row = (over: Partial<StatutoryLayoutRow> = {}): StatutoryLayoutRow => ({
  name: 'Deepa',
  wagesPaise: 2_000_000,
  unpaidHalfDays: 0,
  pfPaise: 180_000,
  esicPaise: 0,
  employeePfPaise: 180_000,
  uan: '100123456789',
  esicNumber: '1234567890',
  ...over,
});

describe('epfoEcrFile (T-1340)', () => {
  it('writes eleven #~# fields with no header, wages capped at the ceiling', () => {
    // Gross 20,000: EPF/EPS/EDLI wages 15,000, EPF 1,800, EPS 8.33% of 15,000 = 1,250 (1249.5 half up), diff 550.
    const out = epfoEcrFile('2026-10', [row()]);
    expect(out).toBe(
      '100123456789#~#Deepa#~#20000#~#15000#~#15000#~#15000#~#1800#~#1250#~#550#~#0#~#0\r\n',
    );
    expect(out.trim().split('#~#')).toHaveLength(11);
  });

  it('counts unpaid days as NCP days and keeps wages below the ceiling whole', () => {
    const out = epfoEcrFile('2026-10', [
      row({
        wagesPaise: 1_000_050,
        unpaidHalfDays: 3,
        employeePfPaise: 120_006,
      }),
    ]);
    expect(out).toBe(
      '100123456789#~#Deepa#~#10001#~#10001#~#10001#~#10001#~#1200#~#833#~#367#~#2#~#0\r\n',
    );
  });

  it('strips separator characters from names and skips people with no employer PF', () => {
    const out = epfoEcrFile('2026-10', [
      row({ name: 'De#~#epa' }),
      row({ name: 'Esic only', pfPaise: 0, uan: null }),
    ]);
    expect(out.split('\r\n')).toHaveLength(2);
    expect(out).toContain('#~#De epa#~#');
  });

  it('refuses a missing UAN or employee PF share, naming people', () => {
    expect(() => epfoEcrFile('2026-10', [row({ uan: null })])).toThrow(
      /no UAN.*Deepa/,
    );
    expect(() => epfoEcrFile('2026-10', [row({ employeePfPaise: 0 })])).toThrow(
      /Employee PF/,
    );
  });
});

describe('esicContributionSheet (T-1340)', () => {
  it('writes the portal headings and one row per person with ESIC', () => {
    const csv = esicContributionSheet('2026-02', [
      row({ esicPaise: 65_000, wagesPaise: 1_999_999, unpaidHalfDays: 3 }),
      row({ name: 'No esic', esicPaise: 0, esicNumber: null }),
    ]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(ESIC_SHEET_HEADINGS.join(','));
    // February 2026 has 28 days, 2 unpaid (1.5 rounds up), wages 19999.99 -> 20000.
    expect(lines[1]).toBe('1234567890,Deepa,26,20000,0,');
    expect(lines).toHaveLength(3);
  });

  it('refuses a missing or non-10-digit ESIC number', () => {
    expect(() =>
      esicContributionSheet('2026-02', [
        row({ esicPaise: 1, esicNumber: '12345678901234567' }),
      ]),
    ).toThrow(/10-digit/);
    expect(() =>
      esicContributionSheet('2026-02', [
        row({ esicPaise: 1, esicNumber: null }),
      ]),
    ).toThrow(/10-digit/);
  });
});

{
  describe('Payroll: statutory files', () => {
    it('writes the portal files, refusing people the portals would reject, and the statutory returns with and without ids', () => {
      const row = (
        over: Partial<StatutoryLayoutRow> = {},
      ): StatutoryLayoutRow => ({
        name: 'Deepa #One\r\n',
        wagesPaise: 3_000_050,
        unpaidHalfDays: 3,
        pfPaise: 180_000,
        esicPaise: 0,
        employeePfPaise: 180_000,
        uan: '100200300400',
        esicNumber: '1234567890',
        ...over,
      });
      const ecr = epfoEcrFile('2026-03', [
        row(),
        row({ pfPaise: 0, name: 'Skipped' }),
      ]);
      expect(ecr.split('#~#')[0]).toBe('100200300400');
      expect(ecr).toContain('Deepa One');
      expect(ecr.endsWith('\r\n')).toBe(true);
      expect(epfoEcrFile('2026-03', [])).toBe('');
      expect(() => epfoEcrFile('2026-03', [row({ uan: null })])).toThrow(
        BadRequestException,
      );
      expect(() =>
        epfoEcrFile('2026-03', [row({ employeePfPaise: 0 })]),
      ).toThrow(/Employee PF/);
      const many = Array.from({ length: 7 }, (_, i) =>
        row({ name: `Deepa ${i}`, uan: null }),
      );
      expect(() => epfoEcrFile('2026-03', many)).toThrow(/and 2 more/);

      const sheet = esicContributionSheet('2026-03', [
        row({ esicPaise: 5_000 }),
        row({ esicPaise: 5_000, unpaidHalfDays: 70, name: 'Away' }),
        row({ esicPaise: 0, name: 'Out' }),
      ]);
      expect(sheet).toContain('1234567890,"Deepa #One');
      expect(sheet).toMatch(/Away,0,30001,1,/);
      expect(() =>
        esicContributionSheet('2026-03', [
          row({ esicPaise: 1, esicNumber: '12' }),
        ]),
      ).toThrow(/10-digit/);
      expect(() =>
        esicContributionSheet('2026-03', [
          row({ esicPaise: 1, esicNumber: null }),
        ]),
      ).toThrow(/10-digit/);

      const plain = statutoryReturnCsv('2026-03', [
        { name: 'Deepa', email: 'd@example.test', pfPaise: 100, esicPaise: 50 },
      ]);
      expect(plain).not.toContain('UAN');
      expect(plain).toContain('2026-03,Total,,1.00,0.50,1.50');
      const withIds = statutoryReturnCsv(
        '2026-03',
        [
          {
            name: 'Deepa',
            email: 'd@example.test',
            pfPaise: 100,
            esicPaise: 50,
            uan: '1',
            esicNumber: '2',
          },
          {
            name: 'Deepa Two',
            email: 'e@example.test',
            pfPaise: 0,
            esicPaise: 0,
          },
        ],
        true,
      );
      expect(withIds).toContain('UAN,ESIC number');
      expect(withIds).toContain(',1,2,');
    });
  });
}
