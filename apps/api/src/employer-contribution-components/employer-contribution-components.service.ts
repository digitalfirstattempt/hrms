import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  EMPLOYER_COST_EPOCH,
  EMPLOYER_COST_VERSIONS_MAX,
  EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
  type EmployeeType,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  addDays,
  fromDbDate,
  isRealDay,
  monthEndOf,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import {
  lockPayComponents,
  parsePayComponentFields,
  payComponentFieldsError,
  type PayComponentFields,
} from '../common/pay-component/pay-component.js';
import {
  employerContributionBreakdown,
  type EmployerContributionRule,
} from '../payroll/employer-contributions.js';
import { mondaysOfMonth } from '../payroll/month-share.js';
import { employerCostInForce } from './in-force.js';
import type { ReviseEmployerContributionComponentDto } from './dto/revise-employer-contribution-component.dto.js';
import type { PreviewEmployerCostQuery } from './dto/preview-employer-cost.query.js';
import type { EmployerCostPreviewResponse } from './dto/preview-employer-cost.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateEmployerContributionComponentDto } from './dto/create-employer-contribution-component.dto.js';
import type {
  EmployerContributionComponentPage,
  EmployerContributionComponentResponse,
} from './dto/employer-contribution-component.response.js';
import type { EmployerContributionComponentChangePage } from './dto/employer-contribution-component-change.response.js';
import type { UpdateEmployerContributionComponentDto } from './dto/update-employer-contribution-component.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const SELECT = {
  id: true,
  name: true,
  kind: true,
  value: true,
  capPaise: true,
  category: true,
  effectiveFrom: true,
  effectiveTo: true,
  appliesToEmployeeTypes: true,
  wageCeilingPaise: true,
  ceilingRule: true,
  wageBase: true,
  rounding: true,
  active: true,
  sortOrder: true,
  updatedAt: true,
  _count: { select: { lines: true } },
} satisfies Prisma.EmployerContributionComponentSelect;

type Row = Prisma.EmployerContributionComponentGetPayload<{
  select: typeof SELECT;
}>;

/** The fields an audit row keeps, `from` and `to` alike: the pay component fields and the T-900 terms, dates as `YYYY-MM-DD`. */
type Fields = PayComponentFields & {
  category: Row['category'];
  effectiveFrom: string;
  effectiveTo: string | null;
  appliesToEmployeeTypes: EmployeeType[];
  wageCeilingPaise: number | null;
  ceilingRule: Row['ceilingRule'];
  wageBase: Row['wageBase'];
  rounding: Row['rounding'];
};

const NOT_FOUND = 'This employer contribution was not found.';
const DUPLICATE = 'An employer contribution with this name already exists.';
const OVERLAP =
  'Another version of this contribution is in force on some of these days. Versions of one contribution cannot overlap.';
const IN_USE =
  'A payslip already used this version, so its rates, dates and name are fixed. Add a new version from a date instead.';

/** A row, or fields: the dates are `Date` on a row and `YYYY-MM-DD` on fields. */
type FieldSource = Omit<Fields, 'effectiveFrom' | 'effectiveTo'> & {
  effectiveFrom: Date | string;
  effectiveTo: Date | string | null;
};

function fieldsOf(row: FieldSource): Fields {
  const day = (value: Date | string | null) =>
    value instanceof Date ? fromDbDate(value) : value;
  return {
    name: row.name,
    kind: row.kind,
    value: row.value,
    capPaise: row.capPaise,
    category: row.category,
    effectiveFrom: day(row.effectiveFrom) as string,
    effectiveTo: day(row.effectiveTo),
    appliesToEmployeeTypes: [...row.appliesToEmployeeTypes],
    wageCeilingPaise: row.wageCeilingPaise,
    ceilingRule: row.ceilingRule,
    wageBase: row.wageBase,
    rounding: row.rounding,
    active: row.active,
    sortOrder: row.sortOrder,
  };
}

function toResponse(row: Row): EmployerContributionComponentResponse {
  const { _count, ...rest } = row;
  return {
    ...rest,
    effectiveFrom: fromDbDate(row.effectiveFrom),
    effectiveTo: fromDbDate(row.effectiveTo),
    inUse: _count.lines > 0,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** An audit row's JSON back into fields (a key an older row lacks gets its default, D-357). */
function parseFields(json: Prisma.JsonValue): Fields {
  const raw = json as Partial<Fields>;
  return {
    ...parsePayComponentFields(json),
    category: raw.category ?? 'OTHER',
    effectiveFrom: raw.effectiveFrom ?? EMPLOYER_COST_EPOCH,
    effectiveTo: raw.effectiveTo ?? null,
    appliesToEmployeeTypes: raw.appliesToEmployeeTypes ?? [],
    wageCeilingPaise: raw.wageCeilingPaise ?? null,
    ceilingRule: raw.ceilingRule ?? 'CAP_BASE',
    wageBase: raw.wageBase ?? 'GROSS',
    rounding: raw.rounding ?? 'PAISE_HALF_UP',
  };
}

/** The sentence for fields that can't work together, or null. */
function fieldsError(fields: Fields): string | null {
  const base = payComponentFieldsError(fields);
  if (base) return base;
  if (!isRealDay(fields.effectiveFrom)) return 'Enter a real start day.';
  if (fields.effectiveTo !== null) {
    if (!isRealDay(fields.effectiveTo)) return 'Enter a real end day.';
    if (fields.effectiveTo < fields.effectiveFrom) {
      return 'The end day cannot be before the start day.';
    }
  }
  if (
    fields.kind === 'FLAT_PAISE' &&
    fields.wageCeilingPaise !== null &&
    fields.ceilingRule === 'CAP_BASE'
  ) {
    return 'A flat amount has no wage to cap: choose "Nothing owed above the ceiling", or remove the ceiling.';
  }
  return null;
}

/** The terms a payslip has copied: once one has, only the end day, the order and pausing may change. */
function lockedTermsChanged(from: Fields, next: Fields): boolean {
  return (
    JSON.stringify({
      ...from,
      effectiveTo: null,
      active: true,
      sortOrder: 0,
    }) !==
    JSON.stringify({ ...next, effectiveTo: null, active: true, sortOrder: 0 })
  );
}

/**
 * The payroll employer cost components the Owner defines (T-754, D-086) and their dated versions (T-900, D-357): employer PF,
 * ESIC, gratuity provision, insurance. Owner writes; Accounts reads (the controller's roles). A version is one row with the
 * days it is in force; a change in rates is a new version from a date, never an edit of one a payslip used. Every write
 * puts an audit row in the same transaction, under one advisory lock so two writes at once keep the limits and a clean
 * from/to chain. Payslips copy the version's lines when they are written, so none of this touches an issued payslip.
 */
@Injectable()
export class EmployerContributionComponentsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Versions not archived, in payslip order, newest version of a name first. */
  async list(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<EmployerContributionComponentPage> {
    const where = { agencyId: caller.agencyId, archivedAt: null };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employerContributionComponent.findMany({
        where,
        select: SELECT,
        orderBy: [
          { sortOrder: 'asc' },
          { name: 'asc' },
          { effectiveFrom: 'desc' },
        ],
        ...pageArgs(query),
      }),
      this.prisma.employerContributionComponent.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Every create, edit, new version and archive, newest first, paginated (D-086). */
  async changes(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<EmployerContributionComponentChangePage> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employerContributionComponentChange.findMany({
        where: { agencyId: caller.agencyId },
        select: {
          id: true,
          action: true,
          fromValue: true,
          toValue: true,
          changedBy: { select: { id: true, name: true } },
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.employerContributionComponentChange.count({
        where: { agencyId: caller.agencyId },
      }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        from: row.fromValue === null ? null : parseFields(row.fromValue),
        to: parseFields(row.toValue),
        changedBy: row.changedBy,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * What the agency would pay on top of one person's pay for one month (T-900, D-357): the versions in force on the month's
   * last day, worked out by the same function the payroll run uses. Nothing is written.
   */
  async preview(
    caller: Caller,
    query: PreviewEmployerCostQuery,
  ): Promise<EmployerCostPreviewResponse> {
    const first = `${query.month}-01`;
    if (!isRealDay(first)) {
      throw new BadRequestException('Enter a real month as YYYY-MM.');
    }
    const person = await this.prisma.user.findFirst({
      where: { id: query.userId, ...inAgency(caller), archivedAt: null },
      select: {
        id: true,
        name: true,
        employeeType: true,
        salaryPaise: true,
        basicSalaryPaise: true,
        paymentFrequency: true,
      },
    });
    if (!person) throw new NotFoundException('This person was not found.');
    if (!person.salaryPaise || person.salaryPaise <= 0) {
      throw new UnprocessableEntityException(
        'This person has no salary yet, so there is no cost to preview.',
      );
    }
    const grossPaise =
      person.paymentFrequency === 'WEEKLY'
        ? person.salaryPaise * mondaysOfMonth(first).length
        : person.salaryPaise;
    const basicPaise =
      person.basicSalaryPaise === null
        ? null
        : person.paymentFrequency === 'WEEKLY'
          ? person.basicSalaryPaise * mondaysOfMonth(first).length
          : person.basicSalaryPaise;
    const versions = await this.prisma.employerContributionComponent.findMany({
      where: employerCostInForce(
        caller.agencyId,
        monthEndOf(monthStartOf(first)),
      ),
      select: SELECT,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      take: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
    });
    // Costs the Owner exempted this person from (T-1100, D-1101): the run skips them, so the preview shows them as skipped.
    const exempt = new Set(
      (
        await this.prisma.employerCostExemption.findMany({
          where: {
            agencyId: caller.agencyId,
            userId: person.id,
            archivedAt: null,
          },
          select: { componentName: true },
          take: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
        })
      ).map((row) => row.componentName),
    );
    const lines = versions.map((version) => {
      const rule: EmployerContributionRule = version;
      const { basePaise, amountPaise, skipped } = exempt.has(version.name)
        ? { basePaise: grossPaise, amountPaise: 0, skipped: 'EXEMPT' as const }
        : employerContributionBreakdown(
            rule,
            grossPaise,
            person.employeeType,
            basicPaise,
          );
      return {
        componentId: version.id,
        name: version.name,
        category: version.category,
        effectiveFrom: fromDbDate(version.effectiveFrom),
        wageBase: version.wageBase,
        basePaise,
        amountPaise,
        skipped,
      };
    });
    return {
      userId: person.id,
      name: person.name,
      employeeType: person.employeeType,
      month: query.month,
      grossPaise,
      basicPaise,
      lines,
      totalPaise: lines.reduce((sum, line) => sum + line.amountPaise, 0),
    };
  }

  async create(
    caller: Caller,
    dto: CreateEmployerContributionComponentDto,
  ): Promise<EmployerContributionComponentResponse> {
    const fields: Fields = {
      name: dto.name,
      kind: dto.kind,
      value: dto.value,
      capPaise: dto.capPaise ?? null,
      category: dto.category ?? 'OTHER',
      effectiveFrom: dto.effectiveFrom ?? EMPLOYER_COST_EPOCH,
      effectiveTo: dto.effectiveTo ?? null,
      appliesToEmployeeTypes: dto.appliesToEmployeeTypes ?? [],
      wageCeilingPaise: dto.wageCeilingPaise ?? null,
      ceilingRule: dto.ceilingRule ?? 'CAP_BASE',
      wageBase: dto.wageBase ?? 'GROSS',
      rounding: dto.rounding ?? 'PAISE_HALF_UP',
      active: dto.active ?? true,
      sortOrder: dto.sortOrder ?? 0,
    };
    const message = fieldsError(fields);
    if (message) throw new BadRequestException(message);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, caller.agencyId);
        const names = await tx.employerContributionComponent.groupBy({
          by: ['name'],
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        if (
          !names.some((entry) => entry.name === fields.name) &&
          names.length >= EMPLOYER_CONTRIBUTION_COMPONENTS_MAX
        ) {
          throw new UnprocessableEntityException(
            `You can have at most ${EMPLOYER_CONTRIBUTION_COMPONENTS_MAX} employer contributions. Archive one you no longer use first.`,
          );
        }
        await this.checkRoom(tx, caller.agencyId);
        await this.checkNoOverlap(tx, caller.agencyId, fields, null);
        const created = await tx.employerContributionComponent.create({
          data: {
            ...this.data(fields),
            agencyId: caller.agencyId,
            createdById: caller.id,
          },
          select: SELECT,
        });
        await tx.employerContributionComponentChange.create({
          data: {
            componentId: created.id,
            action: 'CREATED',
            toValue: fieldsOf(created),
            agencyId: caller.agencyId,
            changedById: caller.id,
          },
        });
        return created;
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /**
   * Changes the fields given. An edit that changes nothing writes nothing. A version a payslip used keeps its terms:
   * only its end day, order and pausing change (D-357).
   */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateEmployerContributionComponentDto,
  ): Promise<EmployerContributionComponentResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, caller.agencyId);
        const current = await tx.employerContributionComponent.findFirst({
          where: { id, agencyId: caller.agencyId, archivedAt: null },
          select: SELECT,
        });
        if (!current) throw new NotFoundException(NOT_FOUND);
        const from = fieldsOf(current);
        const next: Fields = {
          name: dto.name ?? from.name,
          kind: dto.kind ?? from.kind,
          value: dto.value ?? from.value,
          capPaise: dto.capPaise === undefined ? from.capPaise : dto.capPaise,
          category: dto.category ?? from.category,
          effectiveFrom: dto.effectiveFrom ?? from.effectiveFrom,
          effectiveTo:
            dto.effectiveTo === undefined ? from.effectiveTo : dto.effectiveTo,
          appliesToEmployeeTypes:
            dto.appliesToEmployeeTypes ?? from.appliesToEmployeeTypes,
          wageCeilingPaise:
            dto.wageCeilingPaise === undefined
              ? from.wageCeilingPaise
              : dto.wageCeilingPaise,
          ceilingRule: dto.ceilingRule ?? from.ceilingRule,
          wageBase: dto.wageBase ?? from.wageBase,
          rounding: dto.rounding ?? from.rounding,
          active: dto.active ?? from.active,
          sortOrder: dto.sortOrder ?? from.sortOrder,
        };
        const message = fieldsError(next);
        if (message) throw new BadRequestException(message);
        if (JSON.stringify(next) === JSON.stringify(from)) return current;
        if (current._count.lines > 0 && lockedTermsChanged(from, next)) {
          throw new ConflictException(IN_USE);
        }
        if (next.name !== from.name)
          await this.checkNameRoom(tx, caller.agencyId, next.name, id);
        await this.checkEndKeepsUse(tx, id, next.effectiveTo);
        await this.checkNoOverlap(tx, caller.agencyId, next, id);
        const saved = await tx.employerContributionComponent.update({
          where: { id },
          data: this.data(next),
          select: SELECT,
        });
        await tx.employerContributionComponentChange.create({
          data: {
            componentId: id,
            action: 'UPDATED',
            fromValue: from,
            toValue: next,
            agencyId: caller.agencyId,
            changedById: caller.id,
          },
        });
        return saved;
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /**
   * A new version from `effectiveFrom` (T-900, D-357): copies the version it follows, applies the fields given, and ends the
   * followed version the day before. Both rows get an audit row. The followed version must have no end day yet.
   */
  async revise(
    caller: Caller,
    id: string,
    dto: ReviseEmployerContributionComponentDto,
  ): Promise<EmployerContributionComponentResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, caller.agencyId);
        const current = await tx.employerContributionComponent.findFirst({
          where: { id, agencyId: caller.agencyId, archivedAt: null },
          select: SELECT,
        });
        if (!current) throw new NotFoundException(NOT_FOUND);
        const from = fieldsOf(current);
        if (!isRealDay(dto.effectiveFrom)) {
          throw new BadRequestException('Enter a real start day.');
        }
        if (dto.effectiveFrom <= from.effectiveFrom) {
          throw new BadRequestException(
            `The new version must start after ${from.effectiveFrom}, the day the version it follows starts.`,
          );
        }
        if (from.effectiveTo !== null) {
          throw new ConflictException(
            'This version already has an end day. Add the new version to the latest version of this contribution.',
          );
        }
        const next: Fields = {
          ...from,
          kind: dto.kind ?? from.kind,
          value: dto.value ?? from.value,
          capPaise: dto.capPaise === undefined ? from.capPaise : dto.capPaise,
          category: dto.category ?? from.category,
          effectiveFrom: dto.effectiveFrom,
          effectiveTo: dto.effectiveTo ?? null,
          appliesToEmployeeTypes:
            dto.appliesToEmployeeTypes ?? from.appliesToEmployeeTypes,
          wageCeilingPaise:
            dto.wageCeilingPaise === undefined
              ? from.wageCeilingPaise
              : dto.wageCeilingPaise,
          ceilingRule: dto.ceilingRule ?? from.ceilingRule,
          wageBase: dto.wageBase ?? from.wageBase,
          rounding: dto.rounding ?? from.rounding,
          active: dto.active ?? from.active,
          sortOrder: dto.sortOrder ?? from.sortOrder,
        };
        const message = fieldsError(next);
        if (message) throw new BadRequestException(message);
        await this.checkRoom(tx, caller.agencyId);
        const ended: Fields = {
          ...from,
          effectiveTo: addDays(dto.effectiveFrom, -1),
        };
        await this.checkEndKeepsUse(tx, id, ended.effectiveTo);
        await this.checkNoOverlap(tx, caller.agencyId, ended, id);
        await this.checkNoOverlap(tx, caller.agencyId, next, id);
        await tx.employerContributionComponent.update({
          where: { id },
          data: { effectiveTo: toDbDate(ended.effectiveTo as string) },
        });
        await tx.employerContributionComponentChange.create({
          data: {
            componentId: id,
            action: 'UPDATED',
            fromValue: from,
            toValue: ended,
            agencyId: caller.agencyId,
            changedById: caller.id,
          },
        });
        const created = await tx.employerContributionComponent.create({
          data: {
            ...this.data(next),
            agencyId: caller.agencyId,
            createdById: caller.id,
          },
          select: SELECT,
        });
        await tx.employerContributionComponentChange.create({
          data: {
            componentId: created.id,
            action: 'REVISED',
            fromValue: ended,
            toValue: fieldsOf(created),
            agencyId: caller.agencyId,
            changedById: caller.id,
          },
        });
        return created;
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /** Archives a version: later payslips skip it, issued ones keep their copy. 404 when it is gone or already archived. */
  async archive(
    caller: Caller,
    id: string,
  ): Promise<EmployerContributionComponentResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller.agencyId);
      const current = await tx.employerContributionComponent.findFirst({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      await tx.employerContributionComponent.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      await tx.employerContributionComponentChange.create({
        data: {
          componentId: id,
          action: 'ARCHIVED',
          fromValue: fieldsOf(current),
          toValue: fieldsOf(current),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
      return current;
    });
    return toResponse(row);
  }

  /** The last day a payslip used this version: the end of its newest payslip's month (D-357). Null when none did. */
  private async lastUsedDay(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<string | null> {
    const newest = await tx.payslipEmployerContribution.findFirst({
      where: { componentId: id },
      orderBy: { payslip: { month: 'desc' } },
      select: { payslip: { select: { month: true } } },
    });
    return newest ? monthEndOf(fromDbDate(newest.payslip.month)) : null;
  }

  /** Refuses an end day before the last day a payslip used the version (409). */
  private async checkEndKeepsUse(
    tx: Prisma.TransactionClient,
    id: string,
    effectiveTo: string | null,
  ) {
    if (effectiveTo === null) return;
    const used = await this.lastUsedDay(tx, id);
    if (used !== null && effectiveTo < used) {
      throw new ConflictException(
        `A payslip already used this version up to ${used}, so it cannot end before then.`,
      );
    }
  }

  /** At most `EMPLOYER_CONTRIBUTION_COMPONENTS_MAX` distinct names; `renamingId` is the version being renamed. */
  private async checkNameRoom(
    tx: Prisma.TransactionClient,
    agencyId: string,
    name: string,
    renamingId: string | null,
  ) {
    const names = new Set(
      (
        await tx.employerContributionComponent.findMany({
          where: {
            agencyId,
            archivedAt: null,
            ...(renamingId && { id: { not: renamingId } }),
          },
          select: { name: true },
          distinct: ['name'],
        })
      ).map((row) => row.name),
    );
    if (
      !names.has(name) &&
      names.size >= EMPLOYER_CONTRIBUTION_COMPONENTS_MAX
    ) {
      throw new UnprocessableEntityException(
        `You can have at most ${EMPLOYER_CONTRIBUTION_COMPONENTS_MAX} employer contributions. Archive one you no longer use first.`,
      );
    }
  }

  /** Column values for a write: the day strings become database dates. */
  private data(fields: Fields) {
    return {
      ...fields,
      effectiveFrom: toDbDate(fields.effectiveFrom),
      effectiveTo:
        fields.effectiveTo === null ? null : toDbDate(fields.effectiveTo),
    };
  }

  private async checkRoom(tx: Prisma.TransactionClient, agencyId: string) {
    const rows = await tx.employerContributionComponent.count({
      where: { agencyId, archivedAt: null },
    });
    if (rows >= EMPLOYER_COST_VERSIONS_MAX) {
      throw new UnprocessableEntityException(
        `At most ${EMPLOYER_COST_VERSIONS_MAX} versions can exist. Archive old ones first.`,
      );
    }
  }

  /** Two versions of one name never share a day (409). `selfId` is the version being changed. */
  private async checkNoOverlap(
    tx: Prisma.TransactionClient,
    agencyId: string,
    fields: Fields,
    selfId: string | null,
  ) {
    const clash = await tx.employerContributionComponent.findFirst({
      where: {
        agencyId,
        archivedAt: null,
        name: fields.name,
        ...(selfId && { id: { not: selfId } }),
        effectiveFrom: {
          lte: toDbDate(fields.effectiveTo ?? '9999-12-31'),
        },
        OR: [
          { effectiveTo: null },
          { effectiveTo: { gte: toDbDate(fields.effectiveFrom) } },
        ],
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(OVERLAP);
  }

  private lock(tx: Prisma.TransactionClient, agencyId: string) {
    return lockPayComponents(tx, agencyId, 'employer_contribution_components');
  }
}
