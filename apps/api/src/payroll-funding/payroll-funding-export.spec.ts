import type {
  PayrollFundingFigures,
  PayrollFundingRow,
} from './dto/payroll-funding.response.js';
import { payrollFundingCsv } from './payroll-funding-export.js';

const figures = (
  over: Partial<PayrollFundingFigures> = {},
): PayrollFundingFigures => ({
  headcount: 3,
  payslipCount: 1,
  settlementCount: 1,
  weeklyCount: 0,
  unpaidCount: 1,
  netPayPaise: 5_000_050,
  employerCostPaise: 600_000,
  settlementNetPaise: 400_000,
  requiredPaise: 6_000_050,
  advanceBalancePaise: 1_600_000,
  prefundedPaise: 900_000,
  fundsPaise: 2_500_000,
  shortagePaise: 3_500_050,
  surplusPaise: 0,
  disbursedPaise: 700_000,
  exposurePaise: 0,
  shortClients: 1,
  promisedPaise: 0,
  expectedPaise: 0,
  uncoveredPaise: 3_500_050,
  ...over,
});

const row = (over: Partial<PayrollFundingRow> = {}): PayrollFundingRow => ({
  clientId: 'c1',
  clientName: 'Deepa Traders',
  clientCode: 7,
  nextPromiseOn: null,
  ...figures(),
  ...over,
});

describe('payrollFundingCsv', () => {
  it('writes a header, a row per client and the totals, money as rupees', () => {
    const csv = payrollFundingCsv([row()], figures(), 1, false).replace(
      '﻿',
      '',
    );
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'Client,Client code,People deployed,People with a payslip,People settled,People paid weekly,Net pay (INR),Employer contributions (INR),Final settlements (INR),Needed (INR),Advance at month end (INR),Paid for month (INR),Shortage (INR),Surplus (INR),Paid out to staff (INR),Exposure (INR)',
    );
    expect(lines[1]).toBe(
      'Deepa Traders,CLI-0007,3,1,1,0,50000.50,6000.00,4000.00,60000.50,16000.00,9000.00,35000.50,0.00,7000.00,0.00',
    );
    expect(lines[2]).toBe(
      'All 1 clients,,3,1,1,0,50000.50,6000.00,4000.00,60000.50,16000.00,9000.00,35000.50,0.00,7000.00,0.00',
    );
  });

  it('says the totals are not only the rows shown when the shortage filter is on', () => {
    const csv = payrollFundingCsv([row()], figures(), 1, true);
    expect(csv).toContain('\r\nAll clients (not only those shown),,3,1,1,0,');
  });

  it('quotes commas and quotes and defuses a leading formula character', () => {
    const csv = payrollFundingCsv(
      [
        row({ clientName: 'Deepa, "Sons" Ltd' }),
        row({ clientName: '=HYPERLINK("x")' }),
      ],
      figures(),
      2,
      false,
    );
    expect(csv).toContain('"Deepa, ""Sons"" Ltd",CLI-0007');
    expect(csv).toContain('"\'=HYPERLINK(""x"")",CLI-0007');
  });

  it('is only the header and a zero totals row for an empty month', () => {
    const zero = figures({
      headcount: 0,
      payslipCount: 0,
      settlementCount: 0,
      unpaidCount: 0,
      netPayPaise: 0,
      employerCostPaise: 0,
      settlementNetPaise: 0,
      requiredPaise: 0,
      advanceBalancePaise: 0,
      prefundedPaise: 0,
      fundsPaise: 0,
      shortagePaise: 0,
      disbursedPaise: 0,
      shortClients: 0,
    });
    const lines = payrollFundingCsv([], zero, 0, false)
      .replace('﻿', '')
      .trimEnd()
      .split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(
      'All 0 clients,,0,0,0,0,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00',
    );
  });
});
