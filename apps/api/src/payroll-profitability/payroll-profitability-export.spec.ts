import {
  payrollProfitabilityCsv,
  payrollProfitabilityXlsx,
} from './payroll-profitability-export.js';
import type {
  PayrollProfitabilityFigures,
  PayrollProfitabilityRow,
} from './dto/payroll-profitability.response.js';

const figures = (
  over: Partial<PayrollProfitabilityFigures> = {},
): PayrollProfitabilityFigures => ({
  headcount: 3,
  payslipCount: 1,
  settlementCount: 1,
  weeklyCount: 0,
  unpaidCount: 1,
  invoicedPaise: 1_500_000,
  writtenOffPaise: 100_000,
  noteAdjustmentPaise: -20_000,
  expectedFeePaise: 1_200_000,
  revenuePaise: 1_400_000,
  payrollCostPaise: 5_110_000,
  employerCostPaise: 600_000,
  settlementPaise: 300_000,
  totalCostPaise: 6_010_000,
  extrasCostPaise: 0,
  extrasMarkupPaise: 0,
  feeMarginPaise: -4_610_000,
  marginBasisPoints: -32929,
  outstandingPaise: 1_370_050,
  ...over,
});

const row = (
  over: Partial<PayrollProfitabilityRow> = {},
): PayrollProfitabilityRow => ({
  clientId: 'c1',
  clientName: 'Deepa Traders',
  clientCode: 7,
  sites: 'Nashik, Pune',
  siteCount: 2,
  site: null,
  ...figures(),
  ...over,
});

describe('payrollProfitabilityCsv', () => {
  it('writes a header, a row per client and the totals, money as rupees and the margin as a percent', () => {
    const csv = payrollProfitabilityCsv([row()], figures(), 1).replace('﻿', '');
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'Client,Client code,Sites,People,People with a payslip,People settled,People paid weekly,Invoiced (INR),Written off (INR),Credit and debit notes (INR),Expected fee (INR),Revenue by billing month (INR),Payroll (INR),Employer (INR),Final settlements (INR),Extras cost (INR),Extras markup (INR),Fee margin (INR),Margin (%),Outstanding by billing month (INR)',
    );
    expect(lines[1]).toBe(
      'Deepa Traders,CLI-0007,"Nashik, Pune",3,1,1,0,15000.00,1000.00,-200.00,12000.00,14000.00,51100.00,6000.00,3000.00,0.00,0.00,-46100.00,-329.29,13700.50',
    );
    expect(lines[2]).toBe(
      'All 1 clients,,,3,1,1,0,15000.00,1000.00,-200.00,12000.00,14000.00,51100.00,6000.00,3000.00,0.00,0.00,-46100.00,-329.29,13700.50',
    );
  });

  it('writes the By site rows with their site when asked (CL-6)', () => {
    const csv = payrollProfitabilityCsv(
      [row({ site: 'Pune', sites: '' }), row({ site: '', sites: '' })],
      figures(),
      2,
      true,
    );
    expect(csv).toContain('Deepa Traders,CLI-0007,Pune,');
    expect(csv).toContain('Deepa Traders,CLI-0007,Not site-specific,');
    expect(csv).toContain('All 2 client sites,');
  });

  it('quotes commas and quotes and defuses a leading formula character', () => {
    const csv = payrollProfitabilityCsv(
      [
        row({ clientName: 'Deepa, "Sons" Ltd', sites: '=HYPERLINK("x")' }),
        row({ clientName: '+cmd', sites: '@home' }),
      ],
      figures(),
      2,
    );
    expect(csv).toContain(
      '"Deepa, ""Sons"" Ltd",CLI-0007,"\'=HYPERLINK(""x"")"',
    );
    expect(csv).toContain("'+cmd,CLI-0007,'@home");
  });

  it('leaves the margin empty when there is no revenue', () => {
    const csv = payrollProfitabilityCsv(
      [row({ marginBasisPoints: null })],
      figures({ marginBasisPoints: null }),
      1,
    );
    expect(csv).toContain('-46100.00,,13700.50');
  });

  it('is only the header and a zero totals row for an empty month', () => {
    const zero = figures({
      headcount: 0,
      payslipCount: 0,
      settlementCount: 0,
      unpaidCount: 0,
      invoicedPaise: 0,
      writtenOffPaise: 0,
      noteAdjustmentPaise: 0,
      expectedFeePaise: 0,
      revenuePaise: 0,
      payrollCostPaise: 0,
      employerCostPaise: 0,
      settlementPaise: 0,
      totalCostPaise: 0,
      extrasCostPaise: 0,
      extrasMarkupPaise: 0,
      feeMarginPaise: 0,
      marginBasisPoints: null,
      outstandingPaise: 0,
    });
    const csv = payrollProfitabilityCsv([], zero, 0);
    expect(csv.trimEnd().split('\r\n')).toHaveLength(2);
    expect(csv).toContain(
      'All 0 clients,,,0,0,0,0,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,,0.00',
    );
  });
});

describe('payrollProfitabilityXlsx', () => {
  it('is a zip workbook', () => {
    const bytes = payrollProfitabilityXlsx('2026-10', [row()], figures(), 1);
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
  });
});
