import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import { payslipScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListPayslipsQuery } from './dto/list-payslips.query.js';
import type {
  PayrollRunResponse,
  PayslipPage,
  PayslipResponse,
} from './dto/payslip.response.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

/**
 * Most people one payroll run reads at once. The agency has tens of staff; past this the run fails
 * instead of paying only some, and must move to batches (D-024, like `ORG_TREE_MAX` in D-013).
 */
export const PAYROLL_RUN_MAX = 2000;

const PAYSLIP_SELECT = {
  id: true,
  code: true,
  month: true,
  grossPaise: true,
  createdAt: true,
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      designation: true,
      department: true,
      employeeType: true,
      paymentFrequency: true,
      joiningDate: true,
    },
  },
  generatedBy: { select: PERSON_SELECT },
} satisfies Prisma.PayslipSelect;

type PayslipRow = Prisma.PayslipGetPayload<{ select: typeof PAYSLIP_SELECT }>;

const NOT_FOUND = 'This payslip was not found.';

const KOLKATA_MONTH = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
});

/** The current month in India, `YYYY-MM`. */
export function kolkataMonth(now: Date = new Date()): string {
  return KOLKATA_MONTH.format(now).slice(0, 7);
}

/** `YYYY-MM` as the `@db.Date` values of its first and last day. */
export function monthBounds(month: string): { first: Date; last: Date } {
  const first = toDbDate(`${month}-01`) as Date;
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  );
  return { first, last };
}

function toResponse(row: PayslipRow): PayslipResponse {
  const { user, month, createdAt, ...fields } = row;
  return {
    ...fields,
    month: month.toISOString().slice(0, 7),
    createdAt: createdAt.toISOString(),
    employee: { ...user, joiningDate: fromDbDate(user.joiningDate) },
  };
}

@Injectable()
export class PayrollService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: ListPayslipsQuery): Promise<PayslipPage> {
    const filters: Prisma.PayslipWhereInput[] = [payslipScope(caller)];
    if (query.month) {
      filters.push({ month: monthBounds(query.month).first });
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ user: { OR: [{ name: contains }, { email: contains }] } });
    }
    const where: Prisma.PayslipWhereInput = { AND: filters };
    const [rows, total, sum] = await this.prisma.$transaction([
      this.prisma.payslip.findMany({
        where,
        select: PAYSLIP_SELECT,
        orderBy: [{ month: 'desc' }, { code: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.payslip.count({ where }),
      this.prisma.payslip.aggregate({ where, _sum: { grossPaise: true } }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalGrossPaise: sum._sum.grossPaise ?? 0,
    };
  }

  /** A payslip in the caller's scope, or 404. */
  async findOne(caller: Caller, id: string): Promise<PayslipResponse> {
    const row = await this.prisma.payslip.findFirst({
      where: { AND: [{ id }, payslipScope(caller)] },
      select: PAYSLIP_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  /**
   * Writes the month's payslips (D-024): one for every active person paid monthly who joined by the
   * month's last day (or has no joining date) and has a salary above zero, unless they already
   * have one for that month. The amount is their salary now. Running it again only adds the
   * people still missing, so it is safe to repeat (also when two runs race: duplicates are skipped).
   */
  async run(
    caller: Caller,
    month: string,
    now: Date = new Date(),
  ): Promise<PayrollRunResponse> {
    if (month > kolkataMonth(now)) {
      throw new BadRequestException(
        "You can't run payroll for a month that hasn't started.",
      );
    }
    const { first, last } = monthBounds(month);
    const people = await this.prisma.user.findMany({
      where: {
        archivedAt: null,
        paymentFrequency: 'MONTHLY',
        OR: [{ joiningDate: null }, { joiningDate: { lte: last } }],
      },
      select: {
        id: true,
        salaryPaise: true,
        payslips: { where: { month: first }, select: { id: true } },
      },
      orderBy: { id: 'asc' },
      take: PAYROLL_RUN_MAX + 1,
    });
    if (people.length > PAYROLL_RUN_MAX) {
      throw new InternalServerErrorException(
        'Too many people to run payroll at once.',
      );
    }

    let alreadyGenerated = 0;
    let missingSalary = 0;
    const data: Prisma.PayslipCreateManyInput[] = [];
    for (const person of people) {
      if (person.payslips.length > 0) alreadyGenerated += 1;
      else if (!person.salaryPaise || person.salaryPaise <= 0)
        missingSalary += 1;
      else
        data.push({
          userId: person.id,
          month: first,
          grossPaise: person.salaryPaise,
          generatedById: caller.id,
        });
    }
    const { count } =
      data.length > 0
        ? await this.prisma.payslip.createMany({ data, skipDuplicates: true })
        : { count: 0 };
    // A payslip another run wrote in the meantime was skipped: it already exists.
    alreadyGenerated += data.length - count;
    return { month, created: count, alreadyGenerated, missingSalary };
  }
}
