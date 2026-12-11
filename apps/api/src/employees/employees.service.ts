import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  canAssignRole,
  canManage,
  canSeeSalary,
  canSetRecordScope,
  canSetSalaryOf,
  isManager,
  isOwner,
  REPORTS_TO,
  type AttendanceStatus,
  hasRecordScope,
  type RecordScope,
  ROLE_LABEL,
  ROLES,
  type Role,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  EMAIL_HELD_TOO_WIDELY,
  STAFF_EMAIL_IS_VENDOR_LOGIN,
  emailHoldersFull,
  isVendorLoginEmail,
} from '../auth/login-identity.js';
import { hashPassword } from '../auth/password.js';
import { formatShiftTime, parseShiftTime } from '../auth/shift.js';
import {
  attendanceDay,
  attendanceStatus,
  isHalfOn,
} from '../attendance/attendance-day.js';
import { attendancePeopleScope, userEditScope } from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LimitsService } from '../limits/limits.service.js';
import { PresenceService } from '../presence/presence.service.js';
import {
  recordSensitiveListRead,
  recordSensitiveRead,
} from '../common/sensitive-read.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateEmployeeDto } from './dto/create-employee.dto.js';
import type { EmployeeChangePage } from './dto/employee-change.response.js';
import type {
  EmployeePage,
  EmployeeResponse,
  OrgNode,
} from './dto/employee.response.js';
import type { ListEmployeesQuery } from './dto/list-employees.query.js';
import type { SalaryRuleResponse } from './dto/salary-rule.response.js';
import type { SetRecordAccessDto } from './dto/set-record-access.dto.js';
import type { SetSalaryDto } from './dto/set-salary.dto.js';
import type { UpdateEmployeeDto } from './dto/update-employee.dto.js';
import { notifyActivity } from '../common/activity-notice.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/**
 * The fields of `EmployeeResponse` every role may read. Never add `passwordHash` here.
 * `salaryPaise` is added per caller by `employeeSelect`.
 */
const EMPLOYEE_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  reportsTo: { select: { id: true, name: true, role: true } },
  joiningDate: true,
  department: true,
  designation: true,
  branch: true,
  employeeType: true,
  paymentFrequency: true,
  shiftStartMinute: true,
  shiftEndMinute: true,
  archivedAt: true,
} satisfies Prisma.UserSelect;

/**
 * What this caller may read about a person: `EMPLOYEE_SELECT`, plus `salaryPaise` for
 * `SALARY_ROLES` only (T-406, D-014). Not selected means the key is absent from the response.
 */
export function employeeSelect(caller: Pick<Caller, 'role'>) {
  return {
    ...EMPLOYEE_SELECT,
    salaryPaise: canSeeSalary(caller.role),
    noticePeriodDays: canSeeSalary(caller.role),
    basicSalaryPaise: canSeeSalary(caller.role),
    recordScope: canSetRecordScope(caller.role),
  } satisfies Prisma.UserSelect;
}

type EmployeeRow = Prisma.UserGetPayload<{
  select: ReturnType<typeof employeeSelect>;
}>;

/**
 * Upper bound on the org tree (D-013). The tree needs every active person in one query; the
 * agency has tens of staff, so this is never reached in practice. If it is, the request fails
 * loudly instead of drawing a partial tree, and the tree must move to per-branch loading.
 */
export const ORG_TREE_MAX = 2000;

const LAST_PLATFORM_ADMIN =
  'This person is the last platform admin. Make another Owner a platform admin first.';

/** How far up a reporting chain the loop check walks. The role ladder is 4 levels deep. */
const MAX_CHAIN_DEPTH = 10;

const HAS_REPORTS =
  "Move this person's reports to someone else first, then try again.";

/**
 * A client's manager and a vendor's owner own the records created under them (the vendor portal
 * submits candidates for `vendors.ownerId`), so they stay in place while either is in use (T-711).
 */
const OWNS_CLIENTS_OR_VENDORS =
  "Give this person's clients and vendors to someone else first, then try again.";

const EMAIL_TAKEN = 'Someone with this email already exists.';

const PERSON = { select: { id: true, name: true, role: true } } as const;

export type LineManager = { id: string; role: Role; archivedAt: Date | null };

/**
 * Why a reporting line is invalid, as a sentence for the user, or `null` when it is valid.
 * `person.id` is absent when creating. `managerChain` is the ids above `manager`
 * (their manager, that person's manager, …).
 */
export function reportingLineError(
  person: { id?: string; role: Role },
  manager: LineManager | null,
  managerChain: readonly string[],
): string | null {
  const expected = REPORTS_TO[person.role];
  if (expected === null) {
    return manager ? `The ${ROLE_LABEL[person.role]} reports to no one.` : null;
  }
  const mustReport = `A ${ROLE_LABEL[person.role]} must report to a ${ROLE_LABEL[expected]}.`;
  if (!manager) return mustReport;
  if (
    person.id &&
    (manager.id === person.id || managerChain.includes(person.id))
  ) {
    return "Someone can't report to themselves or to one of their own reports.";
  }
  if (manager.archivedAt) {
    return 'That reporting manager has been archived. Choose someone active.';
  }
  if (manager.role !== expected) return mustReport;
  return null;
}

/**
 * Builds the org tree from a flat list of active people. Roots are people with no manager, or
 * whose manager is not in the list (archived). Siblings sort by role (ladder order), then name.
 */
export function buildOrgTree(
  rows: readonly {
    id: string;
    name: string;
    role: Role;
    designation: string | null;
    reportsToId: string | null;
  }[],
): OrgNode[] {
  const nodes = new Map<string, OrgNode>();
  for (const row of rows) {
    nodes.set(row.id, {
      id: row.id,
      name: row.name,
      role: row.role,
      designation: row.designation,
      reports: [],
    });
  }
  const roots: OrgNode[] = [];
  for (const row of rows) {
    const node = nodes.get(row.id);
    if (!node) continue;
    const parent = row.reportsToId ? nodes.get(row.reportsToId) : undefined;
    if (parent) parent.reports.push(node);
    else roots.push(node);
  }
  const order = (a: OrgNode, b: OrgNode) =>
    ROLES.indexOf(a.role) - ROLES.indexOf(b.role) ||
    a.name.localeCompare(b.name);
  for (const node of nodes.values()) node.reports.sort(order);
  return roots.sort(order);
}

function toResponse(row: EmployeeRow): EmployeeResponse {
  const { shiftStartMinute, shiftEndMinute, ...rest } = row;
  return {
    ...rest,
    joiningDate: fromDbDate(row.joiningDate),
    shiftStart:
      shiftStartMinute === null ? null : formatShiftTime(shiftStartMinute),
    shiftEnd: shiftEndMinute === null ? null : formatShiftTime(shiftEndMinute),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * The shift columns to write for `shiftStart` / `shiftEnd` (T-106, D-028): `{}` when both are
 * left out, both `null` to clear, both minutes to set. 400 when only one is given or they match.
 */
export function shiftData(dto: {
  shiftStart?: string | null;
  shiftEnd?: string | null;
}): { shiftStartMinute?: number | null; shiftEndMinute?: number | null } {
  const { shiftStart, shiftEnd } = dto;
  if (shiftStart === undefined && shiftEnd === undefined) return {};
  // Clearing needs both sides sent empty: one side empty and the other left out is a half shift (400),
  // not a silent clear of the stored time.
  if (
    shiftStart !== undefined &&
    shiftEnd !== undefined &&
    !shiftStart &&
    !shiftEnd
  ) {
    return { shiftStartMinute: null, shiftEndMinute: null };
  }
  if (!shiftStart || !shiftEnd) {
    throw new BadRequestException(
      'Enter both the shift start and end times, or leave both empty.',
    );
  }
  if (shiftStart === shiftEnd) {
    throw new BadRequestException(
      "A shift can't start and end at the same time.",
    );
  }
  return {
    shiftStartMinute: parseShiftTime(shiftStart),
    shiftEndMinute: parseShiftTime(shiftEnd),
  };
}

/** A Manager may only give out the TL and Recruiter roles; the Owner any role. */
function assertCanAssignRole(caller: Caller, role: Role) {
  if (canAssignRole(caller.role, role)) return;
  throw new ForbiddenException(
    'Managers can only add or edit team leads and recruiters.',
  );
}

@Injectable()
export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly presence: PresenceService,
    private readonly limits: LimitsService,
  ) {}

  /**
   * The directory: active people, everyone can read it. `archived` swaps it for the archived
   * people the caller may edit (`userEditScope`: the Owner all, a Manager their chain, others
   * none), so their History can be opened (T-451).
   */
  async list(caller: Caller, query: ListEmployeesQuery): Promise<EmployeePage> {
    const filters: Prisma.UserWhereInput[] = query.archived
      ? [{ archivedAt: { not: null } }, userEditScope(caller)]
      : [{ archivedAt: null }, inAgency(caller)];
    if (query.role) filters.push({ role: query.role });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { name: contains },
          { email: contains },
          { designation: contains },
          { department: contains },
        ],
      });
    }
    const where: Prisma.UserWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: employeeSelect(caller),
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    // A page that carries other people's salaries is one read the Owner can trace (T-2211, D-22211): one row with the
    // page's count and the filters, never a row per person. A role without salary, or a page of only oneself, writes none.
    if (canSeeSalary(caller.role) && rows.some((row) => row.id !== caller.id)) {
      await recordSensitiveListRead(
        this.prisma,
        caller.id,
        'EMPLOYEE_LIST',
        rows.length,
        query,
      );
    }
    const [live, presence] = await Promise.all([
      this.liveStatus(caller, rows),
      this.presence.statuses(
        caller,
        rows.map((row) => row.id),
      ),
    ]);
    return {
      items: rows.map((row) => ({
        ...toResponse(row),
        attendanceStatus: live.get(row.id) ?? null,
        presence: presence.get(row.id)?.status ?? null,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Today's attendance status for the people on one directory page (T-417, F-049, D-033), keyed
   * by user id. Only people in the caller's `attendancePeopleScope` are in the map: everyone
   * can read the directory, but whether someone came in is attendance data and follows that
   * scope. "Today" is each person's business day, so someone on an overnight shift at 02:00
   * still counts for the day they started. One query for the whole page.
   */
  private async liveStatus(
    caller: Caller,
    rows: readonly {
      id: string;
      shiftStartMinute: number | null;
      shiftEndMinute: number | null;
    }[],
    now = new Date(),
  ): Promise<Map<string, AttendanceStatus>> {
    const result = new Map<string, AttendanceStatus>();
    if (rows.length === 0) return result;
    const today = indiaDay(now);
    const yesterday = addDays(today, -1);
    const people = await this.prisma.user.findMany({
      where: {
        AND: [
          { id: { in: rows.map((r) => r.id) } },
          attendancePeopleScope(caller),
        ],
      },
      select: {
        id: true,
        attendanceDays: {
          where: { day: { in: [toDbDate(yesterday), toDbDate(today)] } },
          select: { day: true, checkOutAt: true },
        },
        leaveRequests: {
          where: {
            status: 'APPROVED',
            startDate: { lte: toDbDate(today) },
            endDate: { gte: toDbDate(yesterday) },
          },
          select: {
            startDate: true,
            endDate: true,
            startHalf: true,
            endHalf: true,
          },
        },
      },
    });
    const shifts = new Map(rows.map((r) => [r.id, r]));
    for (const person of people) {
      const shift = shifts.get(person.id) ?? {
        shiftStartMinute: null,
        shiftEndMinute: null,
      };
      const day = toDbDate(attendanceDay(shift, now));
      const record = person.attendanceDays.find(
        (d) => d.day.getTime() === day.getTime(),
      );
      // Half-day leave is not "on leave": the person is expected the other half (T-760, D-078).
      const onLeave = person.leaveRequests.some(
        (l) => l.startDate <= day && l.endDate >= day && !isHalfOn(l, day),
      );
      result.set(person.id, attendanceStatus(record ?? null, onLeave));
    }
    return result;
  }

  /**
   * One person by id. Active people are readable by every role, as in the list. An archived
   * person is hidden like they are in the list, with two exceptions (T-416, D-061): the Owner
   * reads any, and a Manager reads those in their own `userEditScope` chain. Everyone else, and
   * a Manager outside their chain, gets the same 404 as for an id that does not exist.
   */
  async findOne(caller: Caller, id: string): Promise<EmployeeResponse> {
    const row = await this.prisma.user.findFirst({
      where: { AND: [{ id }, this.readableArchive(caller)] },
      select: employeeSelect(caller),
    });
    if (!row) throw new NotFoundException('This person was not found.');
    // Someone else's pay on the screen is a read the Owner can trace (T-2154, D-22154b); one's own is not logged.
    if (
      id !== caller.id &&
      (row.salaryPaise != null || row.basicSalaryPaise != null)
    ) {
      await recordSensitiveRead(this.prisma, caller.id, 'EMPLOYEE_SALARY', {
        employeeId: id,
      });
    }
    return toResponse(row);
  }

  /** The archived-people rule of `findOne` as a filter. Branches on the role: a builder never goes inside `OR`. */
  private readableArchive(caller: Caller): Prisma.UserWhereInput {
    if (isOwner(caller.role)) return inAgency(caller);
    if (isManager(caller.role)) {
      return {
        AND: [
          inAgency(caller),
          { OR: [{ archivedAt: null }, userEditScope(caller)] },
        ],
      };
    }
    return { archivedAt: null, ...inAgency(caller) };
  }

  /**
   * A person's role, reporting-line and archive log, newest first, paginated (T-450, D-069). Only
   * people the caller may edit (`userEditScope`: the Owner everyone, a Manager their own chain),
   * archived ones too; anyone else is the same 404 as a missing id. `@Roles` already 403s the rest.
   */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<EmployeeChangePage> {
    const person = await this.prisma.user.findFirst({
      where: { AND: [{ id }, userEditScope(caller)] },
      select: { id: true },
    });
    if (!person) throw new NotFoundException('This person was not found.');
    const where: Prisma.UserChangeWhereInput = { userId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.userChange.findMany({
        where,
        select: {
          id: true,
          kind: true,
          fromRole: true,
          toRole: true,
          fromReportsTo: PERSON,
          toReportsTo: PERSON,
          changedBy: PERSON,
          createdAt: true,
        },
        // One edit's ROLE and REPORTING_LINE rows share `createdAt` (the transaction's start):
        // the enum order puts ROLE first, so the pair always reads the same way.
        orderBy: [{ createdAt: 'desc' }, { kind: 'asc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.userChange.count({ where }),
    ]);
    return {
      items: rows.map(({ createdAt, ...row }) => ({
        ...row,
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Every active person, as a tree. The one full list in the API (D-013, `ORG_TREE_MAX`). */
  async orgTree(caller: Caller): Promise<OrgNode[]> {
    const rows = await this.prisma.user.findMany({
      where: { archivedAt: null, ...inAgency(caller) },
      select: {
        id: true,
        name: true,
        role: true,
        designation: true,
        reportsToId: true,
      },
      orderBy: { name: 'asc' },
      take: ORG_TREE_MAX + 1,
    });
    if (rows.length > ORG_TREE_MAX) {
      // A business limit, not a server fault: 422, and a warning so ops sees the growth coming.
      this.logger.warn(
        `Org tree refused: more than ${ORG_TREE_MAX} active people (read ${rows.length}).`,
      );
      throw new UnprocessableEntityException(
        'The org tree is too large to show at once.',
      );
    }
    return buildOrgTree(rows);
  }

  async create(
    caller: Caller,
    dto: CreateEmployeeDto,
  ): Promise<EmployeeResponse> {
    assertCanAssignRole(caller, dto.role);
    await this.assertEmailFree(caller, dto.email);
    await this.assertValidLine(caller, { role: dto.role }, dto.reportsToId);
    const { password, joiningDate, shiftStart, shiftEnd, ...fields } = dto;
    const shift = shiftData({ shiftStart, shiftEnd });
    const passwordHash = await hashPassword(password);
    try {
      // The seat is counted and the person written in one transaction under the agency lock (T-824, D-732).
      const row = await this.prisma.$transaction(async (tx) => {
        await this.limits.assertWithin(tx, caller.agencyId, 'SEATS');
        const created = await tx.user.create({
          data: {
            ...fields,
            ...shift,
            agencyId: caller.agencyId,
            reportsToId: dto.reportsToId ?? null,
            joiningDate: toDbDate(joiningDate),
            passwordHash,
          },
          select: employeeSelect(caller),
        });
        // The Owners and the new person's manager are told (T-2452, D-22452).
        await notifyActivity(tx, caller, {
          kind: 'EMPLOYEE_CREATED',
          message: (by) =>
            `${by} added ${created.name} as ${ROLE_LABEL[created.role]}.`,
          userIds: [dto.reportsToId],
        });
        return created;
      });
      return toResponse(row);
    } catch (error) {
      // A write racing the email pre-check hits the unique index; email is the only unique column.
      if (isUniqueViolation(error)) throw new ConflictException(EMAIL_TAKEN);
      throw error;
    }
  }

  /** Edits a profile, role or reporting line (moving a recruiter is `{ reportsToId }`). */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateEmployeeDto,
  ): Promise<EmployeeResponse> {
    const target = await this.editable(caller, id);
    const role = dto.role ?? target.role;
    const reportsToId =
      dto.reportsToId === undefined ? target.reportsToId : dto.reportsToId;
    const roleChanged = role !== target.role;
    const clearsBranch = roleChanged && !hasRecordScope(role);
    const lineChanged = roleChanged || reportsToId !== target.reportsToId;

    if (dto.role !== undefined) assertCanAssignRole(caller, dto.role);
    if (lineChanged && target.id === caller.id) {
      throw new BadRequestException(
        "You can't change your own role or reporting line.",
      );
    }
    if (roleChanged && target.activeReports > 0) {
      throw new BadRequestException(HAS_REPORTS);
    }
    // Only a role outside Owner and Manager breaks "owner of live clients and vendors" (T-711).
    const losesOwnership = roleChanged && !canManage(role);
    if (losesOwnership && target.activeOwned > 0) {
      throw new BadRequestException(OWNS_CLIENTS_OR_VENDORS);
    }
    if (lineChanged) {
      await this.assertValidLine(caller, { id, role }, reportsToId);
    }
    if (dto.email !== undefined)
      await this.assertEmailFree(caller, dto.email, id);

    const { joiningDate, shiftStart, shiftEnd, ...fields } = dto;
    const shift = shiftData({ shiftStart, shiftEnd });
    const changes: Prisma.UserChangeCreateManyInput[] = [];
    if (roleChanged) {
      changes.push({
        userId: id,
        kind: 'ROLE',
        fromRole: target.role,
        toRole: role,
        changedById: caller.id,
      });
    }
    if (reportsToId !== target.reportsToId) {
      changes.push({
        userId: id,
        kind: 'REPORTING_LINE',
        fromReportsToId: target.reportsToId,
        toReportsToId: reportsToId,
        changedById: caller.id,
      });
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Admin-set lock first, then the person's row: the order `PlatformAdminsService.set` uses (T-1610).
        if (roleChanged && role !== 'BOSS')
          await this.assertNotLastPlatformAdmin(tx, id);
        if (changes.length > 0) await this.lockUnchanged(tx, id, target);
        if (losesOwnership) await this.assertOwnsNothing(tx, id);
        // A record scope belongs to a TL or Recruiter; a new role starts from its default, and a role with no
        // record scope drops the branch too, so no stray branch widens anyone's view (T-865, D-591).
        const scopeBefore = roleChanged
          ? await tx.user.findUnique({
              where: { id },
              select: { recordScope: true, branch: true },
            })
          : null;
        const row = await tx.user.update({
          where: { id },
          data: {
            ...fields,
            ...shift,
            ...(roleChanged ? { recordScope: null } : {}),
            ...(clearsBranch ? { branch: null } : {}),
            joiningDate: toDbDate(joiningDate),
          },
          select: employeeSelect(caller),
        });
        if (
          scopeBefore &&
          (scopeBefore.recordScope || (clearsBranch && scopeBefore.branch))
        ) {
          await tx.recordScopeChange.create({
            data: {
              userId: id,
              fromScope: scopeBefore.recordScope,
              toScope: null,
              fromBranch: scopeBefore.branch,
              toBranch: clearsBranch ? null : scopeBefore.branch,
              changedById: caller.id,
            },
          });
        }
        // Role, line and archive decide data scope, so each change is logged (T-414, D-060).
        if (changes.length > 0)
          await tx.userChange.createMany({ data: changes });
        if (roleChanged) await this.clearPermissionOverrides(tx, id, caller.id);
        return toResponse(row);
      });
    } catch (error) {
      // A write racing the email pre-check hits the unique index; email is the only unique column.
      if (isUniqueViolation(error)) throw new ConflictException(EMAIL_TAKEN);
      throw error;
    }
  }

  /**
   * A person's own permission overrides were chosen for their old role (D-661), so a role change drops them, each with
   * a `permission_changes` row (before: the effect, after: the default) in the same transaction. The Owner can set new
   * ones. Role-level overrides belong to the role and stay.
   */
  private async clearPermissionOverrides(
    tx: Prisma.TransactionClient,
    userId: string,
    changedById: string,
  ) {
    const rows = await tx.permissionOverride.findMany({
      where: { userId },
      select: { id: true, module: true, action: true, effect: true },
    });
    if (rows.length === 0) return;
    await tx.permissionOverride.deleteMany({
      where: { id: { in: rows.map((r) => r.id) } },
    });
    await tx.permissionChange.createMany({
      data: rows.map((r) => ({
        userId,
        module: r.module,
        action: r.action,
        fromEffect: r.effect,
        toEffect: null,
        changedById,
      })),
    });
  }

  /** Archives a person (never deletes) and logs it (`user_changes`). Their sessions stop working at once (D-007). */
  async archive(caller: Caller, id: string): Promise<EmployeeResponse> {
    const target = await this.editable(caller, id);
    if (target.id === caller.id) {
      throw new BadRequestException("You can't archive yourself.");
    }
    if (target.activeReports > 0) throw new BadRequestException(HAS_REPORTS);
    if (target.activeOwned > 0) {
      throw new BadRequestException(OWNS_CLIENTS_OR_VENDORS);
    }
    return this.prisma.$transaction(async (tx) => {
      await this.assertNotLastPlatformAdmin(tx, id);
      await this.lockUnchanged(tx, id, target);
      const reports = await tx.user.count({
        where: { reportsToId: id, archivedAt: null },
      });
      if (reports > 0) throw new BadRequestException(HAS_REPORTS);
      await this.assertOwnsNothing(tx, id);
      const row = await tx.user.update({
        where: { id },
        data: { archivedAt: new Date() },
        select: employeeSelect(caller),
      });
      await tx.userChange.create({
        data: { userId: id, kind: 'ARCHIVE', changedById: caller.id },
      });
      return toResponse(row);
    });
  }

  /**
   * 409 when the person is the last active platform admin (T-1610): archiving or demoting them would leave the platform
   * with no operator. The admin rows are locked `FOR UPDATE` (ordered by id) and counted in the same transaction, like
   * `PlatformAdminsService.set`. Call it before `lockUnchanged` so every path takes the admin-set lock before a person's row.
   */
  private async assertNotLastPlatformAdmin(
    tx: Prisma.TransactionClient,
    id: string,
  ) {
    const isAdmin = await tx.user.count({
      where: { id, platformAdmin: true, archivedAt: null },
    });
    if (!isAdmin) return;
    const admins = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "users"
      WHERE "platformAdmin" = true AND "archivedAt" IS NULL
      ORDER BY "id" FOR UPDATE`;
    if (admins.length <= 1) {
      throw new ConflictException(LAST_PLATFORM_ADMIN);
    }
  }

  /**
   * 400 while the person still manages an active client or owns an active vendor. Counted inside
   * the transaction after `lockUnchanged` has the row locked: a client or vendor row being written
   * for this person holds a key-share lock on it, so that write finishes first and is counted here.
   */
  private async assertOwnsNothing(tx: Prisma.TransactionClient, id: string) {
    const clients = await tx.client.count({
      where: { managerId: id, archivedAt: null },
    });
    const vendors = await tx.vendor.count({
      where: { ownerId: id, archivedAt: null },
    });
    if (clients + vendors > 0) {
      throw new BadRequestException(OWNS_CLIENTS_OR_VENDORS);
    }
  }

  /**
   * Locks an active person's row and 409s when their role or reporting line moved since `expected`
   * was read, so the `from` of the change log is always what was really there (the pattern of
   * `setSalary`). A person archived in between is a 404.
   */
  private async lockUnchanged(
    tx: Prisma.TransactionClient,
    id: string,
    expected: { role: Role; reportsToId: string | null },
  ) {
    const [current] = await tx.$queryRaw<
      { role: Role; reportsToId: string | null }[]
    >`
      SELECT "role", "reportsToId" FROM "users"
      WHERE "id" = ${id} AND "archivedAt" IS NULL
      FOR UPDATE`;
    if (!current) throw new NotFoundException('This person was not found.');
    if (
      current.role !== expected.role ||
      current.reportsToId !== expected.reportsToId
    ) {
      throw new ConflictException(
        'This person was changed by someone else. Reload and try again.',
      );
    }
  }

  /** The Owner's rule for Accounts, for the web app to hide the control (T-111, D-073). */
  async salaryRule(
    caller: Pick<Caller, 'agencyId'>,
  ): Promise<SalaryRuleResponse> {
    return {
      accountsMayTarget: await this.settings.get(
        'salary.accountsMayTarget',
        caller.agencyId,
      ),
    };
  }

  /**
   * Sets or clears an active person's salary and logs the change (`salary_changes`), in one
   * transaction. Only `SALARY_ROLES` reach this (`@Roles` on the route). Everyone but the Owner is
   * refused their own salary, so Accounts can't raise their own pay. Whose salary Accounts may set
   * is the Owner's `salary.accountsMayTarget` rule (T-111, D-073); outside it is a 403.
   */
  async setSalary(
    caller: Caller,
    id: string,
    dto: SetSalaryDto,
  ): Promise<EmployeeResponse> {
    if (id === caller.id && !isOwner(caller.role)) {
      throw new BadRequestException("You can't change your own salary.");
    }
    const rule = await this.settings.get(
      'salary.accountsMayTarget',
      caller.agencyId,
    );
    return this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two edits at once would otherwise log the
      // same `fromPaise` twice and the audit chain would not line up.
      const [current] = await tx.$queryRaw<
        {
          salaryPaise: number | null;
          basicSalaryPaise: number | null;
          noticePeriodDays: number | null;
          role: Role;
        }[]
      >`
        SELECT "salaryPaise", "basicSalaryPaise", "noticePeriodDays", "role" FROM "users"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!current) throw new NotFoundException('This person was not found.');
      if (!canSetSalaryOf(caller.role, current.role, rule)) {
        throw new ForbiddenException(
          "You can't set this person's salary. Ask the Owner.",
        );
      }
      // Basic is part of the salary (T-1101, D-1120): left out = kept, cleared with the salary, never above it.
      const basicSalaryPaise =
        dto.salaryPaise === null
          ? null
          : dto.basicSalaryPaise === undefined
            ? current.basicSalaryPaise
            : dto.basicSalaryPaise;
      if (
        basicSalaryPaise !== null &&
        dto.salaryPaise !== null &&
        basicSalaryPaise > dto.salaryPaise
      ) {
        throw new BadRequestException(
          "The basic wage can't be more than the salary.",
        );
      }
      const row = await tx.user.update({
        where: { id },
        data: {
          salaryPaise: dto.salaryPaise,
          basicSalaryPaise,
          ...(dto.noticePeriodDays === undefined
            ? {}
            : { noticePeriodDays: dto.noticePeriodDays }),
        },
        select: employeeSelect(caller),
      });
      if (
        current.salaryPaise !== dto.salaryPaise ||
        current.basicSalaryPaise !== basicSalaryPaise
      ) {
        await tx.salaryChange.create({
          data: {
            userId: id,
            fromPaise: current.salaryPaise,
            toPaise: dto.salaryPaise,
            fromBasicPaise: current.basicSalaryPaise,
            toBasicPaise: basicSalaryPaise,
            changedById: caller.id,
          },
        });
      }
      if (
        dto.noticePeriodDays !== undefined &&
        current.noticePeriodDays !== dto.noticePeriodDays
      ) {
        await tx.noticePeriodChange.create({
          data: {
            userId: id,
            fromDays: current.noticePeriodDays,
            toDays: dto.noticePeriodDays,
            changedById: caller.id,
          },
        });
      }
      return toResponse(row);
    });
  }

  /**
   * Sets a TL's or Recruiter's record scope and branch and logs the change (`record_scope_changes`), in one
   * transaction (T-865, D-591). Owner only (`@Roles` on the route). Anyone else's role is refused: only a TL or
   * Recruiter has a record scope. BRANCH needs a branch. `recordScope: null` goes back to the role's default.
   */
  async setRecordAccess(
    caller: Caller,
    id: string,
    dto: SetRecordAccessDto,
  ): Promise<EmployeeResponse> {
    const { recordScope, branch } = dto;
    if (recordScope === 'BRANCH' && !branch) {
      throw new BadRequestException(
        'Enter the branch to give branch-wide access.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<
        { role: Role; recordScope: RecordScope | null; branch: string | null }[]
      >`
        SELECT "role", "recordScope", "branch" FROM "users"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!current) throw new NotFoundException('This person was not found.');
      if (
        (recordScope !== null || branch !== null) &&
        !hasRecordScope(current.role)
      ) {
        throw new BadRequestException(
          'Only a Team Lead or a Recruiter has a record scope or a branch.',
        );
      }
      // One spelling per branch: a name that matches an existing one ignoring case takes its spelling (D-591).
      const spelled = branch
        ? await this.canonicalBranch(tx, caller.agencyId, branch)
        : null;
      // A branch nobody in the agency works from yet is a new branch: it must fit the plan (T-824, D-732).
      if (
        spelled &&
        !(await this.limits.branchInUse(tx, caller.agencyId, spelled))
      ) {
        await this.limits.assertWithin(tx, caller.agencyId, 'BRANCHES');
      }
      const row = await tx.user.update({
        where: { id },
        data: { recordScope, branch: spelled },
        select: employeeSelect(caller),
      });
      if (current.recordScope !== recordScope || current.branch !== spelled) {
        await tx.recordScopeChange.create({
          data: {
            userId: id,
            fromScope: current.recordScope,
            toScope: recordScope,
            fromBranch: current.branch,
            toBranch: spelled,
            changedById: caller.id,
          },
        });
      }
      return toResponse(row);
    });
  }

  /** The stored spelling of a branch that equals `branch` ignoring case, else `branch` itself (D-591). */
  private async canonicalBranch(
    tx: Prisma.TransactionClient,
    agencyId: string,
    branch: string,
  ): Promise<string> {
    const [known] = await tx.$queryRaw<{ branch: string }[]>`
      SELECT "branch" FROM "users"
      WHERE "agencyId" = ${agencyId} AND lower("branch") = lower(${branch})
      ORDER BY "createdAt" ASC, "id" ASC LIMIT 1`;
    return known?.branch ?? branch;
  }

  /** An active person the caller may change, or 404 (out of scope looks like missing). */
  private async editable(caller: Caller, id: string) {
    const row = await this.prisma.user.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, userEditScope(caller)] },
      select: {
        id: true,
        role: true,
        reportsToId: true,
        _count: {
          select: {
            reports: { where: { archivedAt: null } },
            managedClients: { where: { archivedAt: null } },
            ownedVendors: { where: { archivedAt: null } },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('This person was not found.');
    return {
      id: row.id,
      role: row.role,
      reportsToId: row.reportsToId,
      activeReports: row._count.reports,
      activeOwned: row._count.managedClients + row._count.ownedVendors,
    };
  }

  /** An email is unique per agency (T-1502, D-800); the same one may belong to a person of another agency. */
  private async assertEmailFree(
    caller: Caller,
    email: string,
    exceptId?: string,
  ) {
    const taken = await this.prisma.user.findFirst({
      where: {
        email,
        ...inAgency(caller),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new ConflictException(EMAIL_TAKEN);
    if (await emailHoldersFull(this.prisma, email, exceptId)) {
      throw new ConflictException(EMAIL_HELD_TOO_WIDELY);
    }
    if (await isVendorLoginEmail(this.prisma, email)) {
      throw new ConflictException(STAFF_EMAIL_IS_VENDOR_LOGIN);
    }
  }

  /**
   * 400 unless `reportsToId` is a valid manager for this person. The manager must be someone the
   * caller may place people under: the Owner may use anyone; a Manager, themselves or a person in
   * their own chain (`userEditScope`). The role and loop rules are `reportingLineError`.
   */
  private async assertValidLine(
    caller: Caller,
    person: { id?: string; role: Role },
    reportsToId: string | null | undefined,
  ) {
    let manager: (LineManager & { reportsToId: string | null }) | null = null;
    if (reportsToId) {
      // The Owner's scope matches everyone in the agency; a Manager's is inside the `OR`.
      const assignable: Prisma.UserWhereInput = isOwner(caller.role)
        ? inAgency(caller)
        : { OR: [{ id: caller.id }, userEditScope(caller)] };
      manager = await this.prisma.user.findFirst({
        where: { AND: [{ id: reportsToId }, assignable] },
        select: { id: true, role: true, archivedAt: true, reportsToId: true },
      });
      if (!manager) {
        throw new BadRequestException(
          isOwner(caller.role)
            ? 'That reporting manager was not found.'
            : 'Choose yourself or one of your own team leads as the reporting manager.',
        );
      }
    }
    const chain = manager ? await this.chainAbove(manager.reportsToId) : [];
    const error = reportingLineError(person, manager, chain);
    if (error) throw new BadRequestException(error);
  }

  /** Ids up the reporting line from `startId`, bounded by `MAX_CHAIN_DEPTH`. */
  private async chainAbove(startId: string | null): Promise<string[]> {
    const chain: string[] = [];
    let next = startId;
    while (next && chain.length < MAX_CHAIN_DEPTH && !chain.includes(next)) {
      chain.push(next);
      const row = await this.prisma.user.findFirst({
        where: { id: next },
        select: { reportsToId: true },
      });
      next = row?.reportsToId ?? null;
    }
    return chain;
  }
}
