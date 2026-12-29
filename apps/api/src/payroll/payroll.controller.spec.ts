import type { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import 'reflect-metadata';
import { BadRequestException, StreamableFile } from '@nestjs/common';
import { SALARY_ROLES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import { MyPayslipsController } from './my-payslips.controller.js';
import { PayrollController } from './payroll.controller.js';
import type { PayrollService } from './payroll.service.js';
import type { PayslipResponse } from './dto/payslip.response.js';

const USER: SessionUser = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.test',
  role: 'ACCOUNTS',
  reportsToId: null,
};
const ID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const RUN = { created: 1 };
const WEEKLY = {
  id: ID,
  code: 491,
  month: '2026-10',
  weekStart: '2026-10-26',
  grossPaise: 900_000,
  earningsPaise: 0,
  earnings: [],
  totalEarningsPaise: 900_000,
  unpaidLeaveDays: 0,
  unpaidLeavePaise: 0,
  deductionsPaise: 0,
  deductions: [],
  employerContributions: [],
  employerContributionsPaise: 0,
  netPaise: 900_000,
  createdAt: '2026-10-31T20:00:00.000Z',
  employee: {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ID,
    name: 'Deepa Weekly',
    email: 'deepa@example.test',
    role: 'RECRUITER',
    designation: null,
    department: null,
    employeeType: 'FULL_TIME',
    paymentFrequency: 'WEEKLY',
    joiningDate: null,
  },
  generatedBy: {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: USER.id,
    name: 'Deepa',
    role: 'ACCOUNTS',
  },
  replaces: null,
} as unknown as PayslipResponse;

const BRANDING = {
  invoiceBranding: vi.fn().mockResolvedValue(null),
  agencyName: vi.fn().mockResolvedValue('Deepa Staffing'),
} as unknown as AgencyBrandingService;

/** The payslip is headed by the caller's agency, not by First Attempt (T-2508d). */
async function expectAgencyName(file: StreamableFile): Promise<void> {
  const pdf = Buffer.concat(await file.getStream().toArray()).toString(
    'latin1',
  );
  expect(pdf).toContain('(Deepa Staffing)');
  expect(pdf).not.toContain('First Attempt');
}

describe('PayrollController (T-506)', () => {
  let run: ReturnType<typeof vi.fn>;
  let runWeekly: ReturnType<typeof vi.fn>;
  let findOne: ReturnType<typeof vi.fn>;
  let controller: PayrollController;

  beforeEach(() => {
    run = vi.fn().mockResolvedValue(RUN);
    runWeekly = vi.fn().mockResolvedValue(RUN);
    findOne = vi.fn().mockResolvedValue(WEEKLY);
    controller = new PayrollController(
      {
        run,
        runWeekly,
        findOne,
      } as unknown as PayrollService,
      BRANDING,
    );
  });

  it('is closed to every role but the Owner and Accounts, through the permission builder', () => {
    expect([...SALARY_ROLES].sort()).toEqual(['ACCOUNTS', 'BOSS']);
    // No `@Roles` anywhere: every route names its module and action.
    expect(Reflect.getMetadata(ROLES_KEY, PayrollController)).toBeUndefined();
    const expected: Record<string, string> = {
      list: 'view',
      costReport: 'view',
      findOne: 'view',
      pdf: 'view',
      statutoryExport: 'export',
      run: 'create',
      void: 'delete',
    };
    for (const [name, action] of Object.entries(expected)) {
      const handler =
        PayrollController.prototype[name as keyof PayrollController];
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSION_KEY, handler)).toMatchObject({
        module: 'payroll',
        action,
      });
    }
  });

  it('sends a month to the monthly run, with the caller', async () => {
    await expect(controller.run(USER, { month: '2026-10' })).resolves.toBe(RUN);
    expect(run).toHaveBeenCalledWith(USER, '2026-10');
    expect(runWeekly).not.toHaveBeenCalled();
  });

  it('sends a week to the weekly run, with the caller', async () => {
    await expect(controller.run(USER, { week: '2026-10-05' })).resolves.toBe(
      RUN,
    );
    expect(runWeekly).toHaveBeenCalledWith(USER, '2026-10-05');
    expect(run).not.toHaveBeenCalled();
  });

  it.each([{}, { month: '2026-10', week: '2026-10-05' }])(
    'refuses %j: exactly one of month and week (400), and runs nothing',
    (body) => {
      expect(() => controller.run(USER, body)).toThrow(BadRequestException);
      expect(() => controller.run(USER, body)).toThrow(
        'Choose a month or a week to run.',
      );
      expect(run).not.toHaveBeenCalled();
      expect(runWeekly).not.toHaveBeenCalled();
    },
  );

  it('hands the list, the cost report, one payslip and a void to the service with the caller', async () => {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      costReport: vi.fn().mockResolvedValue('cost'),
      findOne: vi.fn().mockResolvedValue('one'),
      void: vi.fn().mockResolvedValue('voided'),
    };
    const c = new PayrollController(
      service as unknown as PayrollService,
      BRANDING,
    );
    const query = { page: 1, pageSize: 20, month: '2026-10' };
    await expect(c.list(USER, query)).resolves.toBe('page');
    expect(service.list).toHaveBeenCalledWith(USER, query);
    await expect(c.costReport(USER, { month: '2026-10' })).resolves.toBe(
      'cost',
    );
    expect(service.costReport).toHaveBeenCalledWith(USER, '2026-10');
    await expect(c.findOne(USER, ID)).resolves.toBe('one');
    expect(service.findOne).toHaveBeenCalledWith(USER, ID);
    await expect(c.void(USER, ID, { reason: 'Wrong week.' })).resolves.toBe(
      'voided',
    );
    expect(service.void).toHaveBeenCalledWith(USER, ID, 'Wrong week.');
  });

  it('downloads a weekly payslip named by its Monday', async () => {
    const file = await controller.pdf(USER, ID);
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders().type).toBe('application/pdf');
    expect(file.getHeaders().disposition).toContain(
      'filename="payslip-PAY-0491-2026-10-26.pdf"',
    );
    expect(findOne).toHaveBeenCalledWith(USER, ID);
    await expectAgencyName(file);
  });
});

describe('MyPayslipsController (T-506)', () => {
  it("has no @Roles of its own and downloads the caller's own weekly payslip by the Monday", async () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, MyPayslipsController),
    ).toBeUndefined();
    const findOwn = vi.fn().mockResolvedValue(WEEKLY);
    const controller = new MyPayslipsController(
      {
        findOwn,
      } as unknown as PayrollService,
      BRANDING,
    );
    const file = await controller.pdf(USER, ID);
    expect(file.getHeaders().disposition).toContain(
      'filename="payslip-PAY-0491-2026-10-26.pdf"',
    );
    expect(findOwn).toHaveBeenCalledWith(USER, ID);
    await expectAgencyName(file);
  });

  it('reads the status and the list for the caller only', async () => {
    const service = {
      selfServiceOpen: vi.fn().mockResolvedValue(false),
      listOwn: vi.fn().mockResolvedValue('page'),
    };
    const controller = new MyPayslipsController(
      service as unknown as PayrollService,
      BRANDING,
    );
    await expect(controller.status(USER)).resolves.toEqual({ enabled: false });
    expect(service.selfServiceOpen).toHaveBeenCalledWith(USER);
    const query = { page: 1, pageSize: 20 };
    await expect(controller.list(USER, query)).resolves.toBe('page');
    expect(service.listOwn).toHaveBeenCalledWith(USER, query);
  });
});
