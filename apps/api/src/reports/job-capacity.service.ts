import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canManage, jobCapacityOf, workloadLevel } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { assignableScope } from '../requirements/requirements.service.js';
import type {
  AssignablePeopleQuery,
  AssignablePeoplePage,
  AssigneeLoadResponse,
  JobCapacityResponse,
} from './dto/job-capacity.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This person was not found.';

/**
 * Workload capacity (T-2070, D-2300): how many open jobs one team lead or recruiter is meant to work at once.
 * The agency's number is the `reports.recruiterJobCapacity` setting; the Owner or the person's Manager may give
 * one person their own (`users.jobCapacity`), each change audited in `job_capacity_changes`.
 */
@Injectable()
export class JobCapacityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  /** The agency's capacity, for everyone without their own. */
  agencyCapacity(agencyId: string): Promise<number> {
    return this.settings.get('reports.recruiterJobCapacity', agencyId);
  }

  /**
   * Owner and Manager only, for a team lead or recruiter they may assign (`assignableScope`: the Owner anyone in
   * the agency, a Manager their own line); anyone else is 404. Writes nothing when the value does not change.
   */
  async set(
    caller: Caller,
    userId: string,
    capacity: number | null,
  ): Promise<JobCapacityResponse> {
    if (!canManage(caller.role)) {
      throw new ForbiddenException(
        'Only the Owner or a Manager can set a capacity.',
      );
    }
    const own = await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "users"
        WHERE "id" = ${userId} AND "agencyId" = ${caller.agencyId}
        FOR UPDATE`;
      const person = row
        ? await tx.user.findFirst({
            where: { AND: [{ id: userId }, assignableScope(caller)] },
            select: { jobCapacity: true },
          })
        : null;
      if (!person) throw new NotFoundException(NOT_FOUND);
      if (person.jobCapacity === capacity) return capacity;
      await tx.user.update({
        where: { id: userId },
        data: { jobCapacity: capacity },
      });
      await tx.jobCapacityChange.create({
        data: {
          userId,
          fromCapacity: person.jobCapacity,
          toCapacity: capacity,
          changedById: caller.id,
        },
      });
      return capacity;
    });
    const agency = await this.agencyCapacity(caller.agencyId);
    return { userId, capacity: jobCapacityOf(own, agency), ownCapacity: own };
  }

  /**
   * Load of the asked-for people the caller may assign (active team leads and recruiters in `assignableScope`),
   * in the order asked; anyone else is left out. `openJobs` counts every open, unarchived job the person is on,
   * not only the caller's: capacity is about the person's whole load (Owner has not confirmed, D-2300).
   */
  async assigneeLoad(
    caller: Caller,
    userIds: string[],
  ): Promise<AssigneeLoadResponse> {
    const people = await this.prisma.user.findMany({
      where: {
        AND: [
          { id: { in: userIds } },
          { archivedAt: null },
          assignableScope(caller),
        ],
      },
      select: { id: true, jobCapacity: true },
    });
    if (people.length === 0) return { items: [] };
    const [jobs, agency] = await Promise.all([
      this.prisma.requirementAssignment.groupBy({
        by: ['userId'],
        where: {
          userId: { in: people.map((p) => p.id) },
          requirement: { status: 'OPEN', archivedAt: null },
        },
        _count: { _all: true },
      }),
      this.agencyCapacity(caller.agencyId),
    ]);
    const jobsOf = new Map(jobs.map((r) => [r.userId, r._count._all]));
    const capacityOf = new Map(people.map((p) => [p.id, p.jobCapacity]));
    const items = userIds
      .filter((id) => capacityOf.has(id))
      .map((id) => {
        const openJobs = jobsOf.get(id) ?? 0;
        const capacity = jobCapacityOf(capacityOf.get(id) ?? null, agency);
        return {
          userId: id,
          openJobs,
          capacity,
          level: workloadLevel(openJobs, capacity),
        };
      });
    return { items };
  }

  /**
   * One page of the active team leads and recruiters the caller may assign (`assignableScope`), by name, with each one's
   * open jobs against capacity (T-2454, T-2444aa). `excludeRequirementId` leaves out the people already on that job, so
   * the picker lists only who can still be added. The load is counted for the page only, not the whole list.
   */
  async assignablePeople(
    caller: Caller,
    query: AssignablePeopleQuery,
  ): Promise<AssignablePeoplePage> {
    const filters: Prisma.UserWhereInput[] = [
      { archivedAt: null },
      assignableScope(caller),
    ];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { name: contains },
          { email: contains },
          { designation: contains },
        ],
      });
    }
    if (query.excludeRequirementId) {
      filters.push({
        requirementAssignments: {
          none: { requirementId: query.excludeRequirementId },
        },
      });
    }
    const where: Prisma.UserWhereInput = { AND: filters };
    const [people, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          name: true,
          role: true,
          designation: true,
          jobCapacity: true,
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    const [jobs, agency] =
      people.length === 0
        ? [[], 0]
        : await Promise.all([
            this.prisma.requirementAssignment.groupBy({
              by: ['userId'],
              where: {
                userId: { in: people.map((p) => p.id) },
                requirement: { status: 'OPEN', archivedAt: null },
              },
              _count: { _all: true },
            }),
            this.agencyCapacity(caller.agencyId),
          ]);
    const jobsOf = new Map(jobs.map((r) => [r.userId, r._count._all]));
    return {
      items: people.map((p) => {
        const openJobs = jobsOf.get(p.id) ?? 0;
        const capacity = jobCapacityOf(p.jobCapacity, agency);
        return {
          id: p.id,
          name: p.name,
          role: p.role as 'TL' | 'RECRUITER',
          designation: p.designation,
          openJobs,
          capacity,
          level: workloadLevel(openJobs, capacity),
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
