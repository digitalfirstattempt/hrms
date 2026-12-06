import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isManager, isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { peopleScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TeamsQuery } from './dto/performance.query.js';
import type {
  TeamPage,
  TeamTargetResponse,
} from './dto/performance.response.js';
import type { SetTeamTargetDto } from './dto/set-target.dto.js';
import { monthDate, teamMonthScore } from './performance-counts.js';
import { currentMonth } from './performance.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** The people a Team Lead's team counts: the Team Lead and their active direct reports (D-155). */
function teamOf(teamLeadId: string): Prisma.UserWhereInput {
  return {
    archivedAt: null,
    OR: [{ id: teamLeadId }, { reportsToId: teamLeadId }],
  };
}

/** Team targets (T-817, D-155): a monthly goal per Team Lead team, with the team's counted progress. */
@Injectable()
export class TeamTargetsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * One month's teams of the Team Leads the caller may see (`peopleScope` narrowed to active Team
   * Leads: Owner all, Manager their chain, a TL only their own team), by name, paged on the server.
   * Progress uses the same counts as the leaderboard (`teamMonthScore`) over the whole team.
   */
  async list(
    user: Caller,
    query: TeamsQuery,
    now = new Date(),
  ): Promise<TeamPage> {
    const month = query.month ?? currentMonth(now);
    const where: Prisma.UserWhereInput = {
      AND: [
        peopleScope(user),
        { role: 'TL', archivedAt: null },
        query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
      ],
    };
    const { skip, take } = pageArgs(query);
    return this.prisma.$transaction(async (db) => {
      const [total, leads] = await Promise.all([
        db.user.count({ where }),
        db.user.findMany({
          where,
          select: { id: true, name: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          skip,
          take,
        }),
      ]);
      const targets = await db.performanceTeamTarget.findMany({
        where: {
          teamLeadId: { in: leads.map((l) => l.id) },
          month: monthDate(month),
        },
        select: {
          teamLeadId: true,
          submissionsTarget: true,
          joiningsTarget: true,
        },
      });
      const targetOf = new Map(targets.map((t) => [t.teamLeadId, t]));
      const items = await Promise.all(
        leads.map(async (lead) => {
          const [members, score] = await Promise.all([
            db.user.count({ where: teamOf(lead.id) }),
            teamMonthScore(db, teamOf(lead.id), month),
          ]);
          return {
            teamLead: lead,
            members,
            ...score,
            submissionsTarget: targetOf.get(lead.id)?.submissionsTarget ?? 0,
            joiningsTarget: targetOf.get(lead.id)?.joiningsTarget ?? 0,
          };
        }),
      );
      return {
        items,
        total,
        page: query.page,
        pageSize: query.pageSize,
        month,
      };
    }, READ_TRANSACTION);
  }

  /**
   * Sets a team's targets for a month, this month or later, for the Owner or a Manager. The Team Lead
   * must be active and in the caller's `peopleScope`, else 404. Setting it again replaces both numbers.
   */
  async set(
    user: Caller,
    dto: SetTeamTargetDto,
    now = new Date(),
  ): Promise<TeamTargetResponse> {
    // The route is Owner and Manager only; the rule is kept here too, so a Team Lead (whose `peopleScope`
    // holds their own team) can never set a team goal whatever calls this.
    if (!isOwner(user.role) && !isManager(user.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    if (dto.month < currentMonth(now)) {
      throw new BadRequestException(
        'Targets can be set for this month or a later one.',
      );
    }
    const lead = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: dto.teamLeadId },
          peopleScope(user),
          { role: 'TL', archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!lead) throw new NotFoundException('This team lead was not found.');
    const month = monthDate(dto.month);
    const values = {
      submissionsTarget: dto.submissionsTarget,
      joiningsTarget: dto.joiningsTarget,
      setById: user.id,
    };
    const row = await this.prisma.performanceTeamTarget.upsert({
      where: { teamLeadId_month: { teamLeadId: lead.id, month } },
      create: { teamLeadId: lead.id, month, ...values },
      update: values,
      select: {
        teamLeadId: true,
        submissionsTarget: true,
        joiningsTarget: true,
        setBy: { select: { id: true, name: true } },
        updatedAt: true,
      },
    });
    return { ...row, month: dto.month, updatedAt: row.updatedAt.toISOString() };
  }
}
