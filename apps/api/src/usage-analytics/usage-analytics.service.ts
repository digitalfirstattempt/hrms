import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ADOPTION_MODULES,
  PLATFORM_AGENCY_ID,
  USAGE_ADOPTION_DAYS,
  USAGE_HISTORY_MONTHS,
  agencyCode,
  type AdoptionModule,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { isPlatformOperator } from '../common/agency.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { LimitsService } from '../limits/limits.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lastMonths, monthKey } from './analytics-math.js';
import type {
  PlatformUsagePage,
  UsageAnalyticsResponse,
} from './dto/usage-analytics.response.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOT_PLATFORM = 'Only the Owner of the platform agency sees every agency.';

/**
 * Usage analytics (T-829, F-096, D-760 to D-764). Everything is derived: figures from `LimitsService` (T-824),
 * monthly calls from `agency_usage`, adoption by counting rows each module created in the last 30 days, activity from
 * `user_sessions.lastSeenAt`. Nothing is written and no page view is tracked. `forAgency` is for the agency passed in
 * (the caller's own); the platform methods start with the operator check (403 before any query).
 */
@Injectable()
export class UsageAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: LimitsService,
  ) {}

  async forAgency(
    agencyId: string,
    now: Date = new Date(),
  ): Promise<UsageAnalyticsResponse> {
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: { id: true, code: true, name: true },
    });
    if (!agency) throw new NotFoundException('Agency not found.');
    const since = new Date(now.getTime() - USAGE_ADOPTION_DAYS * DAY_MS);
    const months = lastMonths(now, USAGE_HISTORY_MONTHS);
    const [snapshot, rows, counts, active] = await Promise.all([
      this.limits.snapshot(agencyId, now),
      this.prisma.agencyUsage.findMany({
        where: {
          agencyId,
          periodStart: { gte: new Date(`${months[0]}-01T00:00:00Z`) },
        },
        select: { kind: true, periodStart: true, count: true },
      }),
      this.adoptionCounts(agencyId, since),
      this.activeIn(agencyId, since),
    ]);
    const history = months.map((month) => {
      const of = (kind: 'AI_CALLS' | 'API_CALLS') =>
        rows
          .filter((r) => r.kind === kind && monthKey(r.periodStart) === month)
          .reduce((sum, r) => sum + r.count, 0);
      return { month, aiCalls: of('AI_CALLS'), apiCalls: of('API_CALLS') };
    });
    const modules = ADOPTION_MODULES.map((module) => ({
      module,
      count: counts[module],
    }));
    return {
      agencyId: agency.id,
      agencyName: agency.name,
      agencyCode: agencyCode(agency.code),
      planCode: snapshot.planCode,
      limits: snapshot.limits,
      usage: snapshot.usage,
      history,
      people: { seats: snapshot.usage.seats, activeInWindow: active },
      adoption: {
        days: USAGE_ADOPTION_DAYS,
        modules,
        modulesInUse: modules.filter((m) => m.count > 0).length,
        modulesTotal: modules.length,
      },
    };
  }

  async platformOne(
    caller: Pick<SessionUser, 'role' | 'agencyId' | 'platformAdmin'>,
    agencyId: string,
  ): Promise<UsageAnalyticsResponse> {
    if (!isPlatformOperator(caller)) throw new ForbiddenException(NOT_PLATFORM);
    return this.forAgency(agencyId);
  }

  /** One page of customer agencies (the platform's own is not a customer) with their headline figures. */
  async platformList(
    caller: Pick<SessionUser, 'role' | 'agencyId' | 'platformAdmin'>,
    query: PaginationQuery,
    now: Date = new Date(),
  ): Promise<PlatformUsagePage> {
    if (!isPlatformOperator(caller)) throw new ForbiddenException(NOT_PLATFORM);
    const where: Prisma.AgencyWhereInput = {
      id: { not: PLATFORM_AGENCY_ID },
      archivedAt: null,
      ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
    };
    const [agencies, total] = await Promise.all([
      this.prisma.agency.findMany({
        where,
        select: { id: true, code: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.agency.count({ where }),
    ]);
    const since = new Date(now.getTime() - USAGE_ADOPTION_DAYS * DAY_MS);
    const items = await Promise.all(
      agencies.map(async (a) => {
        const [snapshot, active] = await Promise.all([
          this.limits.snapshot(a.id, now),
          this.activeIn(a.id, since),
        ]);
        return {
          agencyId: a.id,
          agencyName: a.name,
          agencyCode: agencyCode(a.code),
          planCode: snapshot.planCode,
          limits: snapshot.limits,
          usage: snapshot.usage,
          activeInWindow: active,
        };
      }),
    );
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** Live people of the agency whose session was seen since `since`. */
  private async activeIn(agencyId: string, since: Date): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(DISTINCT s."userId") AS n FROM "user_sessions" s
      JOIN "users" u ON u."id" = s."userId"
      WHERE u."agencyId" = ${agencyId} AND u."archivedAt" IS NULL
        AND s."lastSeenAt" >= ${since}`;
    return Number(row?.n ?? 0);
  }

  /** Records each module created since `since`, reached through the agency roots (`users`, `clients`, `vendors`, `candidates`). */
  private async adoptionCounts(
    agencyId: string,
    since: Date,
  ): Promise<Record<AdoptionModule, number>> {
    const created = { createdAt: { gte: since } };
    const p = this.prisma;
    const viaCandidate = { candidate: { agencyId } };
    const [
      clients,
      requirements,
      candidates,
      submissions,
      interviews,
      joinings,
      invoices,
      attendance,
      payroll,
      tasks,
      leads,
      expenses,
      vendors,
      support,
    ] = await Promise.all([
      p.client.count({ where: { agencyId, ...created } }),
      p.requirement.count({ where: { client: { agencyId }, ...created } }),
      p.candidate.count({ where: { agencyId, ...created } }),
      p.submission.count({ where: { ...viaCandidate, ...created } }),
      p.interview.count({ where: { submission: viaCandidate, ...created } }),
      p.joining.count({ where: { submission: viaCandidate, ...created } }),
      p.invoice.count({ where: { client: { agencyId }, ...created } }),
      p.attendanceDay.count({ where: { user: { agencyId }, ...created } }),
      p.payslip.count({ where: { user: { agencyId }, ...created } }),
      p.task.count({ where: { assignee: { agencyId }, ...created } }),
      p.lead.count({ where: { owner: { agencyId }, ...created } }),
      p.expense.count({ where: { submittedBy: { agencyId }, ...created } }),
      p.vendor.count({ where: { agencyId, ...created } }),
      p.supportRequest.count({ where: { agencyId, ...created } }),
    ]);
    return {
      CLIENTS: clients,
      REQUIREMENTS: requirements,
      CANDIDATES: candidates,
      SUBMISSIONS: submissions,
      INTERVIEWS: interviews,
      JOININGS: joinings,
      INVOICES: invoices,
      ATTENDANCE: attendance,
      PAYROLL: payroll,
      TASKS: tasks,
      LEADS: leads,
      EXPENSES: expenses,
      VENDORS: vendors,
      SUPPORT: support,
    };
  }
}
