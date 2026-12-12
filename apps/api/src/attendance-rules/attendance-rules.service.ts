import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ATTENDANCE_OVERTIME_FIELDS,
  ATTENDANCE_RULE_FIELDS,
  ATTENDANCE_RULE_OVERRIDES_MAX,
  ATTENDANCE_RULE_SETTING,
  isEmployeeType,
  resolveOvertimeScoped,
  resolveScoped,
  type AttendanceOvertimeField,
  type AttendanceRuleField,
  type PolicySubject,
  type ScopedValue,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { pageArgs } from '../common/pagination.query.js';
import {
  POLICY_SUBJECT_SELECT,
  scopesWhere,
  storedScope,
} from '../common/policy-scope.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AttendanceRuleQuery,
  EffectiveAttendanceRulesQuery,
} from './dto/attendance-rule.query.js';
import type {
  AttendanceRulePage,
  AttendanceRuleResponse,
  EffectiveAttendanceRulesResponse,
} from './dto/attendance-rule.response.js';
import type { CreateAttendanceRuleDto } from './dto/create-attendance-rule.dto.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

/** The attendance values a person works under (T-2149), each with the scope it came from. */
export type AttendanceRules = Record<AttendanceRuleField, ScopedValue<number>>;

const SELECT = {
  id: true,
  scopeKind: true,
  scopeValue: true,
  scopeLabel: true,
  scopeUser: { select: { id: true, name: true } },
  activeHoursTargetMinutes: true,
  lunchAllowanceMinutes: true,
  teaAllowanceMinutes: true,
  lateGraceMinutes: true,
  halfDayThresholdMinutes: true,
  idleMinutes: true,
  overtimeStandardMinutes: true,
  overtimeMultiplierBp: true,
  reason: true,
  createdAt: true,
  createdBy: { select: { name: true } },
  archivedAt: true,
  archivedBy: { select: { name: true } },
} satisfies Prisma.AttendanceRuleOverrideSelect;

type Row = Prisma.AttendanceRuleOverrideGetPayload<{ select: typeof SELECT }>;

const RESOLVE_SELECT = {
  scopeKind: true,
  scopeValue: true,
  activeHoursTargetMinutes: true,
  lunchAllowanceMinutes: true,
  teaAllowanceMinutes: true,
  lateGraceMinutes: true,
  halfDayThresholdMinutes: true,
  idleMinutes: true,
  overtimeStandardMinutes: true,
  overtimeMultiplierBp: true,
} satisfies Prisma.AttendanceRuleOverrideSelect;

const RACE = 'These rules changed at the same time. Try again.';

function toResponse(row: Row): AttendanceRuleResponse {
  return {
    id: row.id,
    scopeKind: row.scopeKind,
    department: row.scopeKind === 'DEPARTMENT' ? row.scopeLabel : null,
    employeeType:
      row.scopeKind === 'EMPLOYEE_TYPE' && isEmployeeType(row.scopeValue)
        ? row.scopeValue
        : null,
    person: row.scopeUser,
    activeHoursTargetMinutes: row.activeHoursTargetMinutes,
    lunchAllowanceMinutes: row.lunchAllowanceMinutes,
    teaAllowanceMinutes: row.teaAllowanceMinutes,
    lateGraceMinutes: row.lateGraceMinutes,
    halfDayThresholdMinutes: row.halfDayThresholdMinutes,
    idleMinutes: row.idleMinutes,
    overtimeStandardMinutes: row.overtimeStandardMinutes,
    overtimeMultiplierBp: row.overtimeMultiplierBp,
    reason: row.reason,
    createdByName: row.createdBy.name,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    archivedByName: row.archivedBy?.name ?? null,
  };
}

/**
 * Attendance rules scoped to a department, an employee group (employee type) or one employee (T-2149, D-2149, ORG-058,
 * ORG-061, NEW-018). The agency-wide values stay the `attendance.*` settings; a scope sets only the values it names, and per
 * value the most specific scope that sets it wins (`resolveScoped`: employee > group > department > agency). `rulesFor` is the
 * one read the attendance service uses for targets, break allowances, the late mark grace and the half-day threshold
 * (T-2190, D-22190).
 */
@Injectable()
export class AttendanceRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  async list(
    caller: Caller,
    query: AttendanceRuleQuery,
  ): Promise<AttendanceRulePage> {
    const where: Prisma.AttendanceRuleOverrideWhereInput = {
      agencyId: caller.agencyId,
      archivedAt: query.archived ? { not: null } : null,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.attendanceRuleOverride.findMany({
        where,
        select: SELECT,
        orderBy: query.archived
          ? [{ archivedAt: 'desc' }, { id: 'asc' }]
          : [{ scopeKind: 'asc' }, { scopeValue: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.attendanceRuleOverride.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Sets a scope's rules: the live set of the same scope is archived (by the caller, now) and the new one written in one
   * transaction, so the archived rows are the history. Whole-agency values are the settings (400 here).
   */
  async create(
    caller: Caller,
    dto: CreateAttendanceRuleDto,
  ): Promise<AttendanceRuleResponse> {
    if ((dto.scopeKind ?? 'AGENCY') === 'AGENCY') {
      throw new BadRequestException(
        'Whole-agency attendance rules are set in the attendance settings.',
      );
    }
    if (
      [...ATTENDANCE_RULE_FIELDS, ...ATTENDANCE_OVERTIME_FIELDS].every(
        (f) => (dto[f] ?? null) === null,
      )
    ) {
      throw new BadRequestException('Set at least one rule for this scope.');
    }
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // One create at a time per agency, so concurrent creates cannot both pass the cap check.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`attendance_rules:${caller.agencyId}`}))`;
        const scope = await storedScope(tx, caller, dto);
        // Archive the scope's own live set first: replacing it does not grow the count, so a full agency can still
        // replace a set and is refused only for a new scope. The throw below rolls the archive back.
        await tx.attendanceRuleOverride.updateMany({
          where: {
            agencyId: caller.agencyId,
            scopeKind: scope.scopeKind,
            scopeValue: scope.scopeValue,
            archivedAt: null,
          },
          data: { archivedAt: new Date(), archivedById: caller.id },
        });
        const live = await tx.attendanceRuleOverride.count({
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        if (live >= ATTENDANCE_RULE_OVERRIDES_MAX) {
          throw new ConflictException(
            `An agency can hold at most ${ATTENDANCE_RULE_OVERRIDES_MAX} rule sets. Remove one first.`,
          );
        }
        return tx.attendanceRuleOverride.create({
          data: {
            agencyId: caller.agencyId,
            ...scope,
            activeHoursTargetMinutes: dto.activeHoursTargetMinutes ?? null,
            lunchAllowanceMinutes: dto.lunchAllowanceMinutes ?? null,
            teaAllowanceMinutes: dto.teaAllowanceMinutes ?? null,
            lateGraceMinutes: dto.lateGraceMinutes ?? null,
            halfDayThresholdMinutes: dto.halfDayThresholdMinutes ?? null,
            idleMinutes: dto.idleMinutes ?? null,
            overtimeStandardMinutes: dto.overtimeStandardMinutes ?? null,
            overtimeMultiplierBp: dto.overtimeMultiplierBp ?? null,
            reason: dto.reason,
            createdById: caller.id,
          },
          select: SELECT,
        });
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(RACE);
      throw error;
    }
  }

  /** Removes a live rule set (the scope falls back to the next one); 404 when it is not live in the caller's agency. */
  async archive(caller: Caller, id: string): Promise<AttendanceRuleResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const done = await tx.attendanceRuleOverride.updateMany({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        data: { archivedAt: new Date(), archivedById: caller.id },
      });
      if (done.count === 0) {
        throw new NotFoundException('This rule set was not found.');
      }
      return tx.attendanceRuleOverride.findFirstOrThrow({
        where: { id, agencyId: caller.agencyId },
        select: SELECT,
      });
    });
    return toResponse(row);
  }

  /** The rules one active person of the caller's agency works under, and where each value comes from. */
  async effective(
    caller: Caller,
    query: EffectiveAttendanceRulesQuery,
  ): Promise<EffectiveAttendanceRulesResponse> {
    const person = await this.prisma.user.findFirst({
      where: { id: query.userId, ...inAgency(caller), archivedAt: null },
      select: { ...POLICY_SUBJECT_SELECT, name: true },
    });
    if (!person) throw new NotFoundException('This person was not found.');
    const rules = (await this.rulesFor(caller.agencyId, [person])).get(
      person.id,
    );
    if (!rules) throw new NotFoundException('This person was not found.');
    const overtime = (await this.overtimeFor(caller.agencyId, [person])).get(
      person.id,
    );
    return {
      person: { id: person.id, name: person.name },
      ...rules,
      overtimeStandardMinutes: overtime?.overtimeStandardMinutes ?? null,
      overtimeMultiplierBp: overtime?.overtimeMultiplierBp ?? null,
    };
  }

  /**
   * The rules of each of `subjects` (all of agency `agencyId`): one read of the agency settings and one of the live rule sets
   * that can reach them.
   */
  async rulesFor(
    agencyId: string,
    subjects: readonly PolicySubject[],
  ): Promise<Map<string, AttendanceRules>> {
    const out = new Map<string, AttendanceRules>();
    if (subjects.length === 0) return out;
    const [target, lunch, tea, grace, halfDay, idle, rows] = await Promise.all([
      this.settings.get(
        ATTENDANCE_RULE_SETTING.activeHoursTargetMinutes,
        agencyId,
      ),
      this.settings.get(
        ATTENDANCE_RULE_SETTING.lunchAllowanceMinutes,
        agencyId,
      ),
      this.settings.get(ATTENDANCE_RULE_SETTING.teaAllowanceMinutes, agencyId),
      this.settings.get(ATTENDANCE_RULE_SETTING.lateGraceMinutes, agencyId),
      this.settings.get(
        ATTENDANCE_RULE_SETTING.halfDayThresholdMinutes,
        agencyId,
      ),
      this.settings.get(ATTENDANCE_RULE_SETTING.idleMinutes, agencyId),
      this.liveRows(agencyId, subjects),
    ]);
    const agency = {
      activeHoursTargetMinutes: target,
      lunchAllowanceMinutes: lunch,
      teaAllowanceMinutes: tea,
      lateGraceMinutes: grace,
      halfDayThresholdMinutes: halfDay,
      idleMinutes: idle,
    };
    for (const subject of subjects) {
      out.set(
        subject.id,
        resolveScoped(ATTENDANCE_RULE_FIELDS, agency, rows, subject),
      );
    }
    return out;
  }

  private liveRows(agencyId: string, subjects: readonly PolicySubject[]) {
    return this.prisma.attendanceRuleOverride.findMany({
      where: { agencyId, archivedAt: null, OR: scopesWhere(subjects) },
      select: RESOLVE_SELECT,
      take: ATTENDANCE_RULE_OVERRIDES_MAX,
    });
  }

  /**
   * The scoped overtime values of each of `subjects` (T-2331, D-22331): per value the most specific scope that sets it, or
   * null where none does and the payroll cycle policy decides. One read of the live rule sets that can reach them.
   */
  async overtimeFor(
    agencyId: string,
    subjects: readonly PolicySubject[],
  ): Promise<Map<string, Record<AttendanceOvertimeField, number | null>>> {
    const out = new Map<
      string,
      Record<AttendanceOvertimeField, number | null>
    >();
    if (subjects.length === 0) return out;
    const rows = await this.liveRows(agencyId, subjects);
    for (const subject of subjects) {
      out.set(subject.id, resolveOvertimeScoped(rows, subject));
    }
    return out;
  }

  /** One person's rules, read by id within agency `agencyId` (404 when the person is not there). */
  async rulesOf(agencyId: string, userId: string): Promise<AttendanceRules> {
    const person = await this.prisma.user.findFirst({
      where: { id: userId, ...inAgency({ agencyId }) },
      select: POLICY_SUBJECT_SELECT,
    });
    const rules = person
      ? (await this.rulesFor(agencyId, [person])).get(userId)
      : undefined;
    if (!rules) throw new NotFoundException('This person was not found.');
    return rules;
  }
}
