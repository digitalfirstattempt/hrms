import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  kolkataMonth,
  monthBounds,
  PAYROLL_RUN_MAX,
  PayrollService,
} from './payroll.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SLIP = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role) => ({ id: ME, role });
const NOTHING = { id: { in: [] } };
/** 10 Oct 2026, 12:00 in India. */
const NOW = new Date('2026-10-10T06:30:00Z');

describe('kolkataMonth', () => {
  it('is the month in India, not in UTC', () => {
    // 31 Oct 2026, 20:00 UTC is already 1 Nov in India.
    expect(kolkataMonth(new Date('2026-10-31T20:00:00Z'))).toBe('2026-11');
    expect(kolkataMonth(NOW)).toBe('2026-10');
  });
});

describe('monthBounds', () => {
  it('gives the first and last day as UTC midnights', () => {
    expect(monthBounds('2024-02')).toEqual({
      first: new Date('2024-02-01T00:00:00.000Z'),
      last: new Date('2024-02-29T00:00:00.000Z'),
    });
    expect(monthBounds('2026-12').last).toEqual(
      new Date('2026-12-31T00:00:00.000Z'),
    );
  });
});

describe('PayrollService', () => {
  const CREATED = new Date('2026-10-10T06:00:00Z');
  const row = {
    id: SLIP,
    code: 3,
    month: new Date('2026-10-01T00:00:00.000Z'),
    grossPaise: 3_500_000,
    createdAt: CREATED,
    user: {
      id: OTHER,
      name: 'Deepa',
      email: 'deepa@example.test',
      role: 'RECRUITER',
      designation: 'Recruiter',
      department: null,
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
      joiningDate: new Date('2026-01-05T00:00:00.000Z'),
    },
    generatedBy: { id: ME, name: 'Deepa', role: 'ACCOUNTS' },
  };
  const response = {
    id: SLIP,
    code: 3,
    month: '2026-10',
    grossPaise: 3_500_000,
    createdAt: CREATED.toISOString(),
    employee: { ...row.user, joiningDate: '2026-01-05' },
    generatedBy: row.generatedBy,
  };

  let prisma: {
    payslip: Record<
      'findMany' | 'count' | 'aggregate' | 'findFirst' | 'createMany',
      ReturnType<typeof vi.fn>
    >;
    user: { findMany: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: PayrollService;

  beforeEach(() => {
    prisma = {
      payslip: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi
          .fn()
          .mockResolvedValue({ _sum: { grossPaise: 3_500_000 } }),
        findFirst: vi.fn().mockResolvedValue(row),
        createMany: vi.fn(),
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    service = new PayrollService(prisma as unknown as PrismaService);
  });

  describe('list', () => {
    it('pages payslips with the total, filtered by month and name or email', async () => {
      const page = await service.list(as('ACCOUNTS'), {
        page: 2,
        pageSize: 10,
        month: '2026-10',
        q: 'deepa',
      });
      const contains = { contains: 'deepa', mode: 'insensitive' };
      const where = {
        AND: [
          {},
          { month: new Date('2026-10-01T00:00:00.000Z') },
          { user: { OR: [{ name: contains }, { email: contains }] } },
        ],
      };
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ month: 'desc' }, { code: 'asc' }],
          skip: 10,
          take: 10,
        }),
      );
      expect(prisma.payslip.count).toHaveBeenCalledWith({ where });
      expect(page).toEqual({
        items: [response],
        total: 1,
        page: 2,
        pageSize: 10,
        totalGrossPaise: 3_500_000,
      });
    });

    it('matches nothing for a role outside payroll, even if a route forgot @Roles', async () => {
      await service.list(as('MANAGER'), { page: 1, pageSize: 10 });
      expect(prisma.payslip.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { AND: [NOTHING] } }),
      );
    });

    it('totals zero when nothing matches', async () => {
      prisma.payslip.findMany.mockResolvedValue([]);
      prisma.payslip.count.mockResolvedValue(0);
      prisma.payslip.aggregate.mockResolvedValue({
        _sum: { grossPaise: null },
      });
      const page = await service.list(as('BOSS'), { page: 1, pageSize: 10 });
      expect(page.totalGrossPaise).toBe(0);
    });
  });

  describe('findOne', () => {
    it('reads the payslip inside the scope', async () => {
      await expect(service.findOne(as('BOSS'), SLIP)).resolves.toEqual(
        response,
      );
      expect(prisma.payslip.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { AND: [{ id: SLIP }, {}] } }),
      );
    });

    it('is 404 when missing or out of scope', async () => {
      prisma.payslip.findFirst.mockResolvedValue(null);
      await expect(service.findOne(as('TL'), SLIP)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('run', () => {
    const person = (id: string, salaryPaise: number | null, paid = false) => ({
      id,
      salaryPaise,
      payslips: paid ? [{ id: SLIP }] : [],
    });

    it('reads active monthly staff who joined by the month end', async () => {
      await service.run(as('ACCOUNTS'), '2026-09', NOW);
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            archivedAt: null,
            paymentFrequency: 'MONTHLY',
            OR: [
              { joiningDate: null },
              { joiningDate: { lte: new Date('2026-09-30T00:00:00.000Z') } },
            ],
          },
          take: PAYROLL_RUN_MAX + 1,
        }),
      );
    });

    it('writes a payslip from each salary, skipping paid and unsalaried people', async () => {
      prisma.user.findMany.mockResolvedValue([
        person('a', 3_500_000),
        person('b', null),
        person('c', 0),
        person('d', 2_000_000, true),
      ]);
      prisma.payslip.createMany.mockResolvedValue({ count: 1 });
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslip.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: 'a',
            month: new Date('2026-10-01T00:00:00.000Z'),
            grossPaise: 3_500_000,
            generatedById: ME,
          },
        ],
        skipDuplicates: true,
      });
      expect(result).toEqual({
        month: '2026-10',
        created: 1,
        alreadyGenerated: 1,
        missingSalary: 2,
      });
    });

    it('counts a payslip written by a racing run as already generated', async () => {
      prisma.user.findMany.mockResolvedValue([
        person('a', 100),
        person('b', 200),
      ]);
      prisma.payslip.createMany.mockResolvedValue({ count: 1 });
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(result).toMatchObject({ created: 1, alreadyGenerated: 1 });
    });

    it('writes nothing when nobody is due', async () => {
      prisma.user.findMany.mockResolvedValue([person('a', 100, true)]);
      const result = await service.run(as('BOSS'), '2026-10', NOW);
      expect(prisma.payslip.createMany).not.toHaveBeenCalled();
      expect(result).toEqual({
        month: '2026-10',
        created: 0,
        alreadyGenerated: 1,
        missingSalary: 0,
      });
    });

    it("refuses a month that hasn't started in India", async () => {
      await expect(
        service.run(as('BOSS'), '2026-11', NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('fails rather than paying only some people past the cap', async () => {
      prisma.user.findMany.mockResolvedValue(
        Array.from({ length: PAYROLL_RUN_MAX + 1 }, (_, i) =>
          person(String(i), 100),
        ),
      );
      await expect(
        service.run(as('BOSS'), '2026-10', NOW),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(prisma.payslip.createMany).not.toHaveBeenCalled();
    });
  });
});
