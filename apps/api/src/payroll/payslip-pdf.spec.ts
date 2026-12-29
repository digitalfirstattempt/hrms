import type { PayslipResponse } from './dto/payslip.response.js';
import { payslipCode, payslipFileName, payslipPdf } from './payslip-pdf.js';

const PAYSLIP: PayslipResponse = {
  id: '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e',
  code: 12,
  month: '2026-10',
  weekStart: null,
  grossPaise: 3_512_345,
  earningsPaise: 0,
  earnings: [],
  totalEarningsPaise: 3_512_345,
  unpaidLeaveDays: 0,
  unpaidLeavePaise: 0,
  deductionsPaise: 0,
  tdsPaise: 0,
  netPaise: 3_512_345,
  deductions: [],
  employerContributionsPaise: 0,
  employerContributions: [],
  createdAt: '2026-10-31T20:00:00.000Z',
  employee: {
    id: '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d',
    name: 'Deepa (Sr.)',
    email: 'deepa@example.test',
    role: 'RECRUITER',
    designation: 'Senior recruiter',
    department: null,
    employeeType: 'FULL_TIME',
    paymentFrequency: 'MONTHLY',
    joiningDate: '2026-01-05',
  },
  generatedBy: {
    id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
    name: 'Deepa',
    role: 'ACCOUNTS',
  },
  replaces: null,
  partMonth: null,
};

describe('payslip helpers', () => {
  it('names the code and the file', () => {
    expect(payslipCode(12)).toBe('PAY-0012');
    expect(payslipFileName(PAYSLIP)).toBe('payslip-PAY-0012-2026-10.pdf');
  });
});

describe('payslipPdf', () => {
  it('prints the employee, the period and the pay', () => {
    const text = payslipPdf(PAYSLIP, 'First Attempt').toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain('(Payslip for October 2026)');
    expect(text).toContain('(PAY-0012)');
    expect(text).toContain('(Deepa \\(Sr.\\))');
    expect(text).toContain('(Senior recruiter)');
    expect(text).toContain('(Recruiter)');
    expect(text).toContain('(5 Jan 2026)');
    expect(text).toContain('(1 Oct 2026 to 31 Oct 2026)');
    expect(text).toContain('(INR 35,123.45)');
    // Generated at 01:30 on 1 Nov in India.
    expect(text).toContain(
      '(Generated on 1 Nov 2026 by Deepa \\(Accounts\\).)',
    );
  });
});

describe('payslipPdf for part of a month (T-2508, D-22508b)', () => {
  it('prints the days it pays and how many of the month they are', () => {
    const text = payslipPdf(
      {
        ...PAYSLIP,
        partMonth: {
          from: '2026-10-19',
          to: '2026-10-31',
          paidDays: 12,
          workingDays: 27,
        },
      },
      'First Attempt',
    ).toString('latin1');
    expect(text).toContain('(19 Oct 2026 to 31 Oct 2026)');
    expect(text).toContain(
      '(12 of 27 working days. The final settlement paid the days before.)',
    );
    expect(text).not.toContain('(1 Oct 2026 to 31 Oct 2026)');
  });

  it('prints no paid days line for a whole month', () => {
    expect(
      payslipPdf(PAYSLIP, 'First Attempt').toString('latin1'),
    ).not.toContain('Paid days');
  });
});

describe('payslipPdf with deductions', () => {
  const WITH_DEDUCTIONS: PayslipResponse = {
    ...PAYSLIP,
    grossPaise: 3_500_000,
    deductionsPaise: 462_000,
    netPaise: 3_038_000,
    deductions: [
      {
        name: 'Provident fund',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: null,
        amountPaise: 420_000,
        tds: false,
      },
      {
        name: 'Professional tax',
        kind: 'FLAT_PAISE',
        value: 42_000,
        capPaise: null,
        amountPaise: 42_000,
        tds: false,
      },
    ],
  };

  it('prints gross, each deduction, the total and net pay', () => {
    const text = payslipPdf(WITH_DEDUCTIONS, 'First Attempt').toString(
      'latin1',
    );
    expect(text).toContain('(INR 35,000.00)');
    expect(text).toContain('(Provident fund)');
    expect(text).toContain('(- INR 4,200.00)');
    expect(text).toContain('(Professional tax)');
    expect(text).toContain('(- INR 420.00)');
    expect(text).toContain('(Total deductions)');
    expect(text).toContain('(- INR 4,620.00)');
    expect(text).toContain('(INR 30,380.00)');
  });

  it('without deductions still prints zero and net equal to gross', () => {
    const text = payslipPdf(PAYSLIP, 'First Attempt').toString('latin1');
    expect(text).toContain('(Deductions)');
    expect(text).toContain('(INR 0.00)');
    expect(text).not.toContain('(Total deductions)');
  });
});

describe('payslipPdf with earnings', () => {
  const WITH_EARNINGS: PayslipResponse = {
    ...PAYSLIP,
    grossPaise: 3_500_000,
    earningsPaise: 190_000,
    totalEarningsPaise: 3_690_000,
    deductionsPaise: 20_000,
    netPaise: 3_670_000,
    earnings: [
      {
        name: 'Conveyance allowance',
        kind: 'FLAT_PAISE',
        value: 160_000,
        capPaise: null,
        amountPaise: 160_000,
        incentive: false,
        overtime: false,
      },
      {
        name: 'Incentive',
        kind: 'PERCENT_OF_GROSS',
        value: 500,
        capPaise: 30_000,
        amountPaise: 30_000,
        incentive: false,
        overtime: false,
      },
    ],
    deductions: [
      {
        name: 'Professional tax',
        kind: 'FLAT_PAISE',
        value: 20_000,
        capPaise: null,
        amountPaise: 20_000,
        tds: false,
      },
    ],
  };

  it('prints each earning, total earnings and net = earnings - deductions', () => {
    const text = payslipPdf(WITH_EARNINGS, 'First Attempt').toString('latin1');
    expect(text).toContain('(Conveyance allowance)');
    expect(text).toContain('(+ INR 1,600.00)');
    expect(text).toContain('(Incentive)');
    expect(text).toContain('(+ INR 300.00)');
    expect(text).toContain('(Total earnings)');
    expect(text).toContain('(INR 36,900.00)');
    expect(text).toContain('(INR 36,700.00)');
  });

  it('without earnings prints no total earnings row', () => {
    expect(
      payslipPdf(PAYSLIP, 'First Attempt').toString('latin1'),
    ).not.toContain('(Total earnings)');
  });

  it('lists employer contributions apart from net pay, and none when there are none', () => {
    expect(
      payslipPdf(PAYSLIP, 'First Attempt').toString('latin1'),
    ).not.toContain('Employer contributions');
    const text = payslipPdf(
      {
        ...PAYSLIP,
        employerContributionsPaise: 421_481,
        employerContributions: [
          {
            name: 'Employer PF',
            kind: 'PERCENT_OF_GROSS',
            value: 1200,
            capPaise: null,
            wageBase: 'GROSS',
            wageCeilingPaise: null,
            ceilingRule: 'CAP_BASE',
            amountPaise: 421_481,
          },
        ],
      },
      'First Attempt',
    ).toString('latin1');
    expect(text).toContain('(Employer PF)');
    expect(text).toContain('(INR 4,214.81)');
    expect(text).toContain('not taken from your pay');
    // Net pay is unchanged.
    expect(text).toContain('(INR 35,123.45)');
  });
});

describe('payslipPdf with unpaid leave', () => {
  const WITH_LEAVE: PayslipResponse = {
    ...PAYSLIP,
    grossPaise: 2_700_000,
    totalEarningsPaise: 2_700_000,
    unpaidLeaveDays: 2.5,
    unpaidLeavePaise: 250_000,
    netPaise: 2_450_000,
  };

  it('prints the unpaid days and the pay taken off, and the net after it', () => {
    const text = payslipPdf(WITH_LEAVE, 'First Attempt').toString('latin1');
    expect(text).toContain('(Unpaid leave \\(2.5 days\\))');
    expect(text).toContain('(- INR 2,500.00)');
    expect(text).toContain('(INR 24,500.00)');
  });

  it('without unpaid leave prints no such row', () => {
    expect(
      payslipPdf(PAYSLIP, 'First Attempt').toString('latin1'),
    ).not.toContain('Unpaid leave');
  });
});

describe('payslipPdf for a week (T-506)', () => {
  const WEEKLY: PayslipResponse = {
    ...PAYSLIP,
    month: '2026-09',
    weekStart: '2026-09-28',
    grossPaise: 900_000,
    totalEarningsPaise: 900_000,
    netPaise: 900_000,
  };

  it('names the week, prints the Monday to Sunday period and the weekly pay', () => {
    const text = payslipPdf(WEEKLY, 'First Attempt').toString('latin1');
    expect(text).toContain('(Payslip for the week of 28 Sept 2026)');
    expect(text).toContain('(28 Sept 2026 to 4 Oct 2026)');
    expect(text).toContain('(INR 9,000.00)');
    expect(text).not.toContain('(Payslip for September 2026)');
  });

  it('files it under the Monday', () => {
    expect(payslipFileName(WEEKLY)).toBe('payslip-PAY-0012-2026-09-28.pdf');
  });
});

describe('payslipPdf week and detail edges (T-506)', () => {
  const WEEKLY: PayslipResponse = {
    ...PAYSLIP,
    month: '2026-12',
    weekStart: '2026-12-28',
    grossPaise: 123_457,
    totalEarningsPaise: 123_457,
    netPaise: 123_457,
  };

  it('prints a week that runs over the year end as Monday to Sunday', () => {
    const text = payslipPdf(WEEKLY, 'First Attempt').toString('latin1');
    expect(text).toContain('(Payslip for the week of 28 Dec 2026)');
    expect(text).toContain('(28 Dec 2026 to 3 Jan 2027)');
    expect(text).toContain('(INR 1,234.57)');
  });

  it('prints a week over a leap day', () => {
    const text = payslipPdf(
      {
        ...WEEKLY,
        month: '2024-02',
        weekStart: '2024-02-26',
      },
      'First Attempt',
    ).toString('latin1');
    expect(text).toContain('(26 Feb 2024 to 3 Mar 2024)');
  });

  it('prints a dash for a missing designation, department and joining date', () => {
    const text = payslipPdf(
      {
        ...WEEKLY,
        employee: {
          ...WEEKLY.employee,
          designation: null,
          department: null,
          joiningDate: null,
        },
      },
      'First Attempt',
    ).toString('latin1');
    expect(text.match(/\(-\)/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('prints a file name by the Monday for a week, by the month otherwise', () => {
    expect(payslipFileName(WEEKLY)).toBe('payslip-PAY-0012-2026-12-28.pdf');
    expect(payslipFileName({ ...WEEKLY, weekStart: null })).toBe(
      'payslip-PAY-0012-2026-12.pdf',
    );
  });

  it('says "1 day" and "0.5 days" for unpaid leave', () => {
    const base = { ...PAYSLIP, unpaidLeavePaise: 10_000 };
    expect(
      payslipPdf({ ...base, unpaidLeaveDays: 1 }, 'First Attempt').toString(
        'latin1',
      ),
    ).toContain('(Unpaid leave \\(1 day\\))');
    expect(
      payslipPdf({ ...base, unpaidLeaveDays: 0.5 }, 'First Attempt').toString(
        'latin1',
      ),
    ).toContain('(Unpaid leave \\(0.5 days\\))');
  });

  it('prints no unpaid leave row when the pay taken off is zero', () => {
    expect(
      payslipPdf(
        {
          ...PAYSLIP,
          unpaidLeaveDays: 0.5,
          unpaidLeavePaise: 0,
        },
        'First Attempt',
      ).toString('latin1'),
    ).not.toContain('Unpaid leave');
  });
});

describe('payslipPdf with TDS', () => {
  const WITH_TDS: PayslipResponse = {
    ...PAYSLIP,
    grossPaise: 3_500_000,
    deductionsPaise: 150_000,
    tdsPaise: 150_000,
    netPaise: 3_350_000,
    deductions: [
      {
        name: 'TDS (new regime)',
        kind: 'FLAT_PAISE',
        value: 150_000,
        capPaise: null,
        amountPaise: 150_000,
        tds: true,
      },
    ],
  };

  it('prints the TDS line by its name and amount in the deductions', () => {
    const text = payslipPdf(WITH_TDS, 'First Attempt').toString('latin1');
    expect(text).toContain('(TDS \\(new regime\\))');
    expect(text).toContain('(- INR 1,500.00)');
  });
});

describe('payslipPdf with agency branding (T-1531)', () => {
  const branding = {
    logo: {
      data: {
        kind: 'jpeg' as const,
        width: 300,
        height: 100,
        components: 3 as const,
        bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      },
      width: 300,
      height: 100,
    },
    accentColor: '#FF0000',
    tagline: null,
    footerNote: 'deepa.example.test | 080 0000 0000',
  };

  it('is the plain payslip without branding', () => {
    expect(
      payslipPdf(PAYSLIP, 'First Attempt', null).equals(
        payslipPdf(PAYSLIP, 'First Attempt'),
      ),
    ).toBe(true);
    expect(
      payslipPdf(PAYSLIP, 'First Attempt').toString('latin1'),
    ).not.toContain('/XObject');
  });

  it('draws the logo and the footer line', () => {
    const pdf = payslipPdf(PAYSLIP, 'First Attempt', branding).toString(
      'latin1',
    );
    expect(pdf).toContain('/XObject << /Im0');
    expect(pdf).toMatch(/q 144 0 0 48 56 \d+ cm \/Im0 Do Q/);
    expect(pdf).toContain('1 0 0 rg');
    expect(pdf).toContain('(deepa.example.test | 080 0000 0000)');
  });
});

describe('payslipPdf for another agency (T-2508d)', () => {
  it('is headed by the name of the agency that paid it, never First Attempt', () => {
    const pdf = payslipPdf(PAYSLIP, 'Deepa Staffing').toString('latin1');
    expect(pdf).toContain('(Deepa Staffing)');
    expect(pdf).not.toContain('First Attempt');
  });

  it('keeps the First Attempt heading on its own payslips', () => {
    expect(payslipPdf(PAYSLIP, 'First Attempt').toString('latin1')).toContain(
      '(First Attempt)',
    );
  });
});
