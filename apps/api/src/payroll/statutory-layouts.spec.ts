import {
  epfoEcrFile,
  esicContributionSheet,
  ESIC_SHEET_HEADINGS,
  type StatutoryLayoutRow,
} from './statutory-layouts.js';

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
