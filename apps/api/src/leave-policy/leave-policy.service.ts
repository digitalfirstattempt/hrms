import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DEFAULT_WEEKLY_OFF_DAYS,
  departmentKey,
  EMPLOYEE_TYPES,
  WEEKDAY_LABEL,
  WEEKLY_OFF_OVERRIDES_MAX,
  type EmployeeType,
  type PolicySubject,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { fromDbDate, sentenceDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateHolidayDto, ListHolidaysQuery } from './dto/holiday.dto.js';
import type {
  CreateLeaveTypeDto,
  ListLeaveTypesQuery,
  UpdateLeaveTypeDto,
} from './dto/leave-type.dto.js';
import type {
  HolidayPage,
  HolidayResponse,
  LeavePolicyChangePage,
  LeaveTypePage,
  LeaveTypeResponse,
  WeeklyOffsResponse,
} from './dto/leave-policy.response.js';
import { actionOf, describeChange } from './change-lines.js';
import { lockLeaveTypes } from './type-lock.js';
import type { ListLeavePolicyChangesQuery } from './dto/leave-policy-change.query.js';
import {
  dayRulesFor,
  type AgencyDayRules,
  type DayRules,
} from './working-days.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

const TYPE_SELECT = {
  id: true,
  name: true,
  paid: true,
  yearlyAllowanceDays: true,
  carryForwardDays: true,
  prorateFirstYear: true,
  appliesToEmployeeTypes: true,
  compOff: true,
  active: true,
} satisfies Prisma.LeaveTypeSelect;

const HOLIDAY_SELECT = {
  id: true,
  date: true,
  name: true,
  departments: true,
} satisfies Prisma.HolidaySelect;

const NO_TYPE = 'This leave type was not found.';

/** The Owner's leave rules, as the audit rows store them. */
function typeValue(type: LeaveTypeResponse): Prisma.InputJsonObject {
  return {
    name: type.name,
    paid: type.paid,
    yearlyAllowanceDays: type.yearlyAllowanceDays,
    carryForwardDays: type.carryForwardDays,
    prorateFirstYear: type.prorateFirstYear,
    appliesToEmployeeTypes: type.appliesToEmployeeTypes,
    compOff: type.compOff,
    active: type.active,
  };
}

/** The allowance rules need an allowance to work on (the database CHECKs say the same). */
function assertExtras(type: LeaveTypeResponse): void {
  // A comp-off type's allowance is the credits earned (T-2190, D-22190), so it has no yearly number of its own.
  if (
    type.compOff &&
    (!type.paid ||
      type.yearlyAllowanceDays !== null ||
      type.carryForwardDays > 0 ||
      type.prorateFirstYear)
  ) {
    throw new BadRequestException(
      'A comp-off leave type is paid and has no yearly allowance, carry-forward or pro-rating: its days are the comp-off credits earned.',
    );
  }
  if (
    type.yearlyAllowanceDays === null &&
    (type.carryForwardDays > 0 || type.prorateFirstYear)
  ) {
    throw new BadRequestException(
      'Carry-forward and pro-rating need a yearly allowance. Set one, or turn them off.',
    );
  }
  if (
    type.yearlyAllowanceDays !== null &&
    type.carryForwardDays > type.yearlyAllowanceDays
  ) {
    throw new BadRequestException(
      'Carry-forward can not be more than the yearly allowance.',
    );
  }
}

/** Employee types in the order of `EMPLOYEE_TYPES`, so the same set always compares and stores the same. */
function sortedTypes(types: readonly EmployeeType[]): EmployeeType[] {
  return EMPLOYEE_TYPES.filter((t) => types.includes(t));
}

function holidayResponse(row: {
  id: string;
  date: Date;
  name: string;
  departments: string[];
}): HolidayResponse {
  return {
    id: row.id,
    date: fromDbDate(row.date),
    name: row.name,
    departments: row.departments,
  };
}

/** The departments as typed, each once by `departmentKey`, first spelling kept (T-2190). */
function uniqueDepartments(departments: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const d of departments) {
    const key = departmentKey(d);
    if (key && !byKey.has(key)) byKey.set(key, d);
  }
  return [...byKey.values()];
}

/** What a holiday's audit row keeps; `departments` only when it is not for everyone (older rows have none). */
function holidayValue(h: HolidayResponse): Prisma.InputJsonObject {
  return h.departments.length === 0
    ? { date: h.date, name: h.name }
    : { date: h.date, name: h.name, departments: h.departments };
}

const COMP_OFF_TAKEN =
  'There is already a comp-off leave type. Turn it off there first.';

/**
 * The leave policy the Owner maintains in Settings (T-419, D-078): leave types, holidays and the
 * weekly offs. Routes are Owner only (the controller's `@Roles`). Every edit writes a
 * `leave_policy_changes` row in the same transaction. `rules` is what leave requests read to
 * count days.
 */
@Injectable()
export class LeavePolicyService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- leave types ----

  async listTypes(
    caller: Caller,
    query: ListLeaveTypesQuery,
  ): Promise<LeaveTypePage> {
    const where: Prisma.LeaveTypeWhereInput = { agencyId: caller.agencyId };
    if (query.active !== undefined) where.active = query.active;
    if (query.q) where.name = { contains: query.q, mode: 'insensitive' };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.leaveType.findMany({
        where,
        select: TYPE_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.leaveType.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async createType(
    caller: Caller,
    dto: CreateLeaveTypeDto,
  ): Promise<LeaveTypeResponse> {
    const allowance = dto.yearlyAllowanceDays ?? null;
    this.assertAllowance(dto.paid, allowance);
    const extras = {
      carryForwardDays: dto.carryForwardDays ?? 0,
      prorateFirstYear: dto.prorateFirstYear ?? false,
      appliesToEmployeeTypes: sortedTypes(dto.appliesToEmployeeTypes ?? []),
      compOff: dto.compOff ?? false,
    };
    assertExtras({
      id: '',
      name: dto.name,
      paid: dto.paid,
      yearlyAllowanceDays: allowance,
      active: true,
      ...extras,
    });
    return this.prisma.$transaction(async (tx) => {
      await this.lockTypes(tx);
      await this.assertNameFree(tx, caller, dto.name, null);
      if (extras.compOff) await this.assertCompOffFree(tx, caller, null);
      const created = await tx.leaveType.create({
        data: {
          agencyId: caller.agencyId,
          name: dto.name,
          paid: dto.paid,
          yearlyAllowanceDays: allowance,
          ...extras,
        },
        select: TYPE_SELECT,
      });
      await tx.leavePolicyChange.create({
        data: {
          subject: 'LEAVE_TYPE',
          subjectId: created.id,
          label: created.name,
          fromValue: undefined,
          toValue: typeValue(created),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
      return created;
    });
  }

  /** Changes the given fields. 404 for an unknown type, 400 for an allowance on an unpaid type, 409 for a name taken. A change that alters nothing writes nothing. */
  async updateType(
    caller: Caller,
    id: string,
    dto: UpdateLeaveTypeDto,
  ): Promise<LeaveTypeResponse> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockTypes(tx);
      const current = await tx.leaveType.findUnique({
        where: { id, agencyId: caller.agencyId },
        select: TYPE_SELECT,
      });
      if (!current) throw new NotFoundException(NO_TYPE);
      // Making a type unpaid drops its cap unless the same edit sets one (which is then refused).
      const allowance =
        dto.yearlyAllowanceDays !== undefined
          ? dto.yearlyAllowanceDays
          : dto.paid === false
            ? null
            : current.yearlyAllowanceDays;
      // Without a cap there is nothing to carry or pro-rate, so they go with it unless the edit sets them (then refused).
      const capless = allowance === null;
      const next: LeaveTypeResponse = {
        name: dto.name ?? current.name,
        paid: dto.paid ?? current.paid,
        yearlyAllowanceDays: allowance,
        // `null` clears (0, off, every type); a field left out keeps its value.
        carryForwardDays:
          dto.carryForwardDays !== undefined
            ? (dto.carryForwardDays ?? 0)
            : capless
              ? 0
              : current.carryForwardDays,
        prorateFirstYear:
          dto.prorateFirstYear !== undefined
            ? (dto.prorateFirstYear ?? false)
            : capless
              ? false
              : current.prorateFirstYear,
        appliesToEmployeeTypes: sortedTypes(
          dto.appliesToEmployeeTypes !== undefined
            ? (dto.appliesToEmployeeTypes ?? [])
            : current.appliesToEmployeeTypes,
        ),
        compOff: dto.compOff ?? current.compOff,
        active: dto.active ?? current.active,
        id,
      };
      this.assertAllowance(next.paid, next.yearlyAllowanceDays);
      assertExtras(next);
      if (
        JSON.stringify(typeValue(next)) === JSON.stringify(typeValue(current))
      ) {
        return current;
      }
      if (next.name !== current.name) {
        await this.assertNameFree(tx, caller, next.name, id);
      }
      if (next.compOff && !current.compOff) {
        await this.assertCompOffFree(tx, caller, id);
      }
      const saved = await tx.leaveType.update({
        where: { id, agencyId: caller.agencyId },
        data: {
          name: next.name,
          paid: next.paid,
          yearlyAllowanceDays: next.yearlyAllowanceDays,
          carryForwardDays: next.carryForwardDays,
          prorateFirstYear: next.prorateFirstYear,
          appliesToEmployeeTypes: next.appliesToEmployeeTypes,
          compOff: next.compOff,
          active: next.active,
        },
        select: TYPE_SELECT,
      });
      await tx.leavePolicyChange.create({
        data: {
          subject: 'LEAVE_TYPE',
          subjectId: id,
          label: saved.name,
          fromValue: typeValue(current),
          toValue: typeValue(saved),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
      return saved;
    });
  }

  private assertAllowance(paid: boolean, allowance: number | null): void {
    if (!paid && allowance !== null) {
      throw new BadRequestException(
        'Unpaid leave has no yearly allowance. Leave the allowance empty.',
      );
    }
  }

  /** Two edits at once can't both pass the name check; leave requests hold the shared side while they read a type. */
  private async lockTypes(tx: Tx): Promise<void> {
    await lockLeaveTypes(tx, 'exclusive');
  }

  /** One comp-off type per agency (the partial unique index backs it; the type lock is held). */
  private async assertCompOffFree(
    tx: Tx,
    caller: Caller,
    exceptId: string | null,
  ): Promise<void> {
    const taken = await tx.leaveType.findFirst({
      where: {
        agencyId: caller.agencyId,
        compOff: true,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new ConflictException(COMP_OFF_TAKEN);
  }

  private async assertNameFree(
    tx: Tx,
    caller: Caller,
    name: string,
    exceptId: string | null,
  ): Promise<void> {
    const taken = await tx.leaveType.findFirst({
      where: {
        agencyId: caller.agencyId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException(
        'A leave type with this name already exists. Choose another name.',
      );
    }
  }

  // ---- holidays ----

  async listHolidays(
    caller: Caller,
    query: ListHolidaysQuery,
  ): Promise<HolidayPage> {
    const where: Prisma.HolidayWhereInput = { agencyId: caller.agencyId };
    if (query.year !== undefined) {
      where.date = {
        gte: toDbDate(`${query.year}-01-01`),
        lte: toDbDate(`${query.year}-12-31`),
      };
    }
    if (query.q) where.name = { contains: query.q, mode: 'insensitive' };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.holiday.findMany({
        where,
        select: HOLIDAY_SELECT,
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.holiday.count({ where }),
    ]);
    return {
      items: rows.map(holidayResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** 409 when the date already has a holiday (the unique column also covers two requests at once). */
  async createHoliday(
    caller: Caller,
    dto: CreateHolidayDto,
  ): Promise<HolidayResponse> {
    const date = toDbDate(dto.date);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`holidays:${caller.agencyId}`}))`;
      const existing = await tx.holiday.findUnique({
        where: { agencyId_date: { agencyId: caller.agencyId, date } },
        select: { name: true },
      });
      if (existing) {
        throw new ConflictException(
          `${sentenceDay(dto.date)} is already a holiday (${existing.name}).`,
        );
      }
      const created = await tx.holiday.create({
        data: {
          agencyId: caller.agencyId,
          date,
          name: dto.name,
          departments: uniqueDepartments(dto.departments ?? []),
        },
        select: HOLIDAY_SELECT,
      });
      const response = holidayResponse(created);
      await tx.leavePolicyChange.create({
        data: {
          subject: 'HOLIDAY',
          subjectId: created.id,
          label: `${sentenceDay(response.date)}: ${response.name}`,
          toValue: holidayValue(response),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
      return response;
    });
  }

  /** Removes a holiday (404 if it is gone). Leave already counted keeps its days. */
  async deleteHoliday(caller: Caller, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.holiday.findUnique({
        where: { id, agencyId: caller.agencyId },
        select: HOLIDAY_SELECT,
      });
      if (!row) throw new NotFoundException('This holiday was not found.');
      const { count } = await tx.holiday.deleteMany({
        where: { id, agencyId: caller.agencyId },
      });
      if (count === 0) {
        throw new NotFoundException('This holiday was not found.');
      }
      const response = holidayResponse(row);
      await tx.leavePolicyChange.create({
        data: {
          subject: 'HOLIDAY',
          subjectId: id,
          label: `${sentenceDay(response.date)}: ${response.name}`,
          fromValue: holidayValue(response),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
    });
  }

  // ---- weekly offs ----

  async getWeeklyOffs(caller: Caller): Promise<WeeklyOffsResponse> {
    const row = await this.prisma.leavePolicy.findUnique({
      where: {
        agencyId_singleton: { agencyId: caller.agencyId, singleton: true },
      },
      select: {
        weeklyOffDays: true,
        updatedAt: true,
        updatedBy: { select: PERSON_SELECT },
      },
    });
    return row
      ? {
          days: [...row.weeklyOffDays].sort((a, b) => a - b),
          updatedAt: row.updatedAt.toISOString(),
          updatedBy: row.updatedBy,
        }
      : {
          days: [...DEFAULT_WEEKLY_OFF_DAYS],
          updatedAt: null,
          updatedBy: null,
        };
  }

  /** Sets the weekly offs. A set that equals the one in force writes nothing. */
  async setWeeklyOffs(
    caller: Caller,
    days: number[],
  ): Promise<WeeklyOffsResponse> {
    const next = [...days].sort((a, b) => a - b);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave_policy:${caller.agencyId}`}))`;
      const row = await tx.leavePolicy.findUnique({
        where: {
          agencyId_singleton: { agencyId: caller.agencyId, singleton: true },
        },
        select: { weeklyOffDays: true },
      });
      const from = row
        ? [...row.weeklyOffDays].sort((a, b) => a - b)
        : [...DEFAULT_WEEKLY_OFF_DAYS];
      if (from.join() === next.join() && row) return;
      await tx.leavePolicy.upsert({
        where: {
          agencyId_singleton: { agencyId: caller.agencyId, singleton: true },
        },
        create: {
          agencyId: caller.agencyId,
          singleton: true,
          weeklyOffDays: next,
          updatedById: caller.id,
        },
        update: { weeklyOffDays: next, updatedById: caller.id },
      });
      if (from.join() !== next.join()) {
        await tx.leavePolicyChange.create({
          data: {
            subject: 'WEEKLY_OFF',
            label: 'Weekly offs',
            fromValue: { days: from, names: from.map((d) => WEEKDAY_LABEL[d]) },
            toValue: { days: next, names: next.map((d) => WEEKDAY_LABEL[d]) },
            agencyId: caller.agencyId,
            changedById: caller.id,
          },
        });
      }
    });
    return this.getWeeklyOffs(caller);
  }

  // ---- the change log ----

  /** Every edit of a type, a holiday or the weekly offs, newest first (T-762, D-087); `subject` keeps one kind. */
  async changes(
    caller: Caller,
    query: ListLeavePolicyChangesQuery,
  ): Promise<LeavePolicyChangePage> {
    const where: Prisma.LeavePolicyChangeWhereInput = {
      agencyId: caller.agencyId,
    };
    if (query.subject) where.subject = query.subject;
    if (query.q) where.label = { contains: query.q, mode: 'insensitive' };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.leavePolicyChange.findMany({
        where,
        select: {
          id: true,
          subject: true,
          label: true,
          fromValue: true,
          toValue: true,
          changedBy: { select: PERSON_SELECT },
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.leavePolicyChange.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        subject: row.subject,
        action: actionOf(row.fromValue, row.toValue),
        label: row.label,
        details: describeChange(row.subject, row.fromValue, row.toValue),
        changedBy: row.changedBy,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  // ---- what leave requests read ----

  /**
   * The weekly offs and the holidays from `from` to `to` (`YYYY-MM-DD`, both included) for `person`: the weekly offs of
   * their most specific scope, else the agency's (T-2331a, D-22331a), and the holidays for everyone and for their
   * department (T-2190, D-22190). Read per request, never cached.
   */
  async rules(
    agencyId: string,
    from: string,
    to: string,
    person: PolicySubject,
    tx?: Tx,
  ): Promise<DayRules> {
    return dayRulesFor(await this.agencyRules(agencyId, from, to, tx), person);
  }

  /** The scoped weekly offs in force and every holiday of the range with its departments, for a caller that narrows them per person (the export, the sweep). */
  async agencyRules(
    agencyId: string,
    from: string,
    to: string,
    tx?: Tx,
  ): Promise<AgencyDayRules> {
    const db = tx ?? this.prisma;
    const [policy, scopes, holidays] = await Promise.all([
      db.leavePolicy.findUnique({
        where: { agencyId_singleton: { agencyId, singleton: true } },
        select: { weeklyOffDays: true },
      }),
      db.weeklyOffOverride.findMany({
        where: { agencyId, archivedAt: null },
        select: { scopeKind: true, scopeValue: true, weeklyOffDays: true },
        take: WEEKLY_OFF_OVERRIDES_MAX,
      }),
      db.holiday.findMany({
        where: { agencyId, date: { gte: toDbDate(from), lte: toDbDate(to) } },
        select: { date: true, name: true, departments: true },
      }),
    ]);
    return {
      weeklyOffs: policy ? policy.weeklyOffDays : DEFAULT_WEEKLY_OFF_DAYS,
      weeklyOffScopes: scopes.map(({ weeklyOffDays, ...scope }) => ({
        ...scope,
        days: weeklyOffDays,
      })),
      holidays: new Map(
        holidays.map((h) => [
          fromDbDate(h.date),
          { name: h.name, departments: h.departments },
        ]),
      ),
    };
  }
}
