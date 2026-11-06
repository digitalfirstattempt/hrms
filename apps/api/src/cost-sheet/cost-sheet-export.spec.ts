import { costSheetCsv, costSheetXlsx } from './cost-sheet-export.js';
import type {
  CostSheetFigures,
  CostSheetRow,
} from './dto/cost-sheet.response.js';

const figures = (over: Partial<CostSheetFigures> = {}): CostSheetFigures => ({
  headcount: 2,
  payslipCount: 2,
  approvedTimesheets: 1,
  grossPaise: 5_000_050,
  benefitsPaise: 50_000,
  adjustmentsPaise: -60_005,
  employerContributionsPaise: 600_000,
  totalCostPaise: 5_590_045,
  ...over,
});

const row = (over: Partial<CostSheetRow> = {}): CostSheetRow => ({
  clientId: 'c1',
  clientName: 'Deepa Traders',
  clientCode: 7,
  site: 'Pune',
  ...figures(),
  ...over,
});

describe('costSheetCsv', () => {
  it('writes a header, a row per client site and the totals, money as rupees', () => {
    const csv = costSheetCsv([row()], figures(), 1).replace('﻿', '');
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'Client,Client code,Site,People,People with a payslip,Approved timesheets,Salary (INR),Benefits (INR),Adjustments (INR),Employer contributions (INR),Total cost (INR)',
    );
    expect(lines[1]).toBe(
      'Deepa Traders,CLI-0007,Pune,2,2,1,50000.50,500.00,-600.05,6000.00,55900.45',
    );
    expect(lines[2]).toBe(
      'All 1 client sites,,,2,2,1,50000.50,500.00,-600.05,6000.00,55900.45',
    );
  });

  it('quotes commas and quotes and defuses a leading formula character', () => {
    const csv = costSheetCsv(
      [
        row({ clientName: 'Deepa, "Sons" Ltd', site: '=HYPERLINK("x")' }),
        row({ clientName: '+cmd', site: '@home' }),
      ],
      figures(),
      2,
    );
    expect(csv).toContain(
      '"Deepa, ""Sons"" Ltd",CLI-0007,"\'=HYPERLINK(""x"")"',
    );
    expect(csv).toContain("'+cmd,CLI-0007,'@home");
  });

  it('is only the header and a zero totals row for an empty month', () => {
    const csv = costSheetCsv(
      [],
      figures({
        headcount: 0,
        payslipCount: 0,
        approvedTimesheets: 0,
        grossPaise: 0,
        benefitsPaise: 0,
        adjustmentsPaise: 0,
        employerContributionsPaise: 0,
        totalCostPaise: 0,
      }),
      0,
    );
    expect(csv.trimEnd().split('\r\n')).toHaveLength(2);
    expect(csv).toContain(
      'All 0 client sites,,,0,0,0,0.00,0.00,0.00,0.00,0.00',
    );
  });
});

describe('costSheetXlsx', () => {
  it('is a zip workbook', () => {
    const bytes = costSheetXlsx('2026-10', [row()], figures(), 1);
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
  });
});
