import { Injectable, NotFoundException } from '@nestjs/common';
import { applyLinkPath, cleanApplicationSource } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { addDays, indiaDayStart } from '../common/date-only.js';
import { requirementScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { newApplyToken } from './apply-token.js';
import type {
  ApplicationSourceCountsQuery,
  ApplyDto,
  ListJobApplicationsQuery,
  SetRemarkDto,
} from './dto/job-applications.dto.js';
import type {
  ApplicationSourceCountsResponse,
  ApplyLinkResponse,
  ApplyReceiptResponse,
  JobApplicationPage,
  JobApplicationResponse,
  PublicJobResponse,
} from './dto/job-applications.response.js';

type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'reportsToId' | 'agencyId' | 'recordScope' | 'branch'
>;

export const JOB_NOT_OPEN = 'This job is not open for applications.';

/**
 * Forms kept per phone per job (T-1716, D-1707). Past it the form still answers like a first one but stores
 * nothing, so the reply never says whether a number applied.
 */
export const MAX_APPLICATIONS_PER_PHONE = 3;

/** Most sources the report lists; a source tag is free text, so the list is cut here and `total` still counts all. */
export const SOURCE_COUNTS_MAX = 50;

export function applicationReference(code: number): string {
  return `APP-${String(code).padStart(4, '0')}`;
}

/** A public job is open while its requirement is open, approved and not archived. */
const OPEN_JOB = {
  archivedAt: null,
  status: 'OPEN',
  approvalStatus: 'APPROVED',
} satisfies Prisma.RequirementWhereInput;

const SELECT = {
  id: true,
  code: true,
  name: true,
  phone: true,
  email: true,
  skills: true,
  note: true,
  source: true,
  utmMedium: true,
  utmCampaign: true,
  viewedAt: true,
  experienceYears: true,
  remark: true,
  remarkedAt: true,
  createdAt: true,
  viewedBy: { select: { id: true, name: true } },
  remarkedBy: { select: { id: true, name: true } },
  requirement: { select: { id: true, code: true, title: true } },
} satisfies Prisma.JobApplicationSelect;

type Row = Prisma.JobApplicationGetPayload<{ select: typeof SELECT }>;

function respond(row: Row): JobApplicationResponse {
  return {
    ...row,
    viewedAt: row.viewedAt?.toISOString() ?? null,
    remarkedAt: row.remarkedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Escapes nothing: Prisma binds the text, `contains` is a plain substring match. */
function words(text: string): string[] {
  return text.split(/\s+/).filter((w) => w.length > 0);
}

/**
 * Public job posting and applications (T-1645, D-1190). The public side holds only a token and never reads a
 * client, candidate or staff record; the staff side reads applications through the requirement's data scope.
 */
@Injectable()
export class JobApplicationsService {
  constructor(private readonly prisma: PrismaService) {}

  // --- public ---

  async publicJob(token: string): Promise<PublicJobResponse> {
    const job = await this.prisma.requirement.findFirst({
      where: { applyToken: token, ...OPEN_JOB },
      select: {
        title: true,
        location: true,
        description: true,
        experienceMinYears: true,
        experienceMaxYears: true,
        qualification: true,
        industry: true,
        showClientName: true,
        client: { select: { name: true } },
      },
    });
    if (!job) throw new NotFoundException(JOB_NOT_OPEN);
    // The client's name only when the requirement shows it (T-2054, D-2151).
    const { showClientName, client, ...shown } = job;
    return { ...shown, clientName: showClientName ? client.name : null };
  }

  async apply(token: string, dto: ApplyDto): Promise<ApplyReceiptResponse> {
    const job = await this.prisma.requirement.findFirst({
      where: { applyToken: token, ...OPEN_JOB },
      select: { id: true },
    });
    if (!job) throw new NotFoundException(JOB_NOT_OPEN);
    const where = { requirementId: job.id, phone: dto.phone };
    // One lock per job and phone, so two forms sent at once cannot both pass the count (T-1716).
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`job_application:${job.id}:${dto.phone}`}))`;
      const sent = await tx.jobApplication.count({ where });
      if (sent >= MAX_APPLICATIONS_PER_PHONE) {
        // Same answer as a first application; the newest form's code stands in for a new one.
        const latest = await tx.jobApplication.findFirstOrThrow({
          where,
          orderBy: { createdAt: 'desc' },
          select: { code: true },
        });
        return { reference: applicationReference(latest.code) };
      }
      const row = await tx.jobApplication.create({
        data: {
          requirementId: job.id,
          name: dto.name,
          phone: dto.phone,
          email: dto.email ?? null,
          skills: dto.skills ?? null,
          experienceYears: dto.experienceYears ?? null,
          note: dto.note ?? null,
          source: cleanApplicationSource(dto.source),
          utmMedium: dto.utmMedium ?? null,
          utmCampaign: dto.utmCampaign ?? null,
        },
        select: { code: true },
      });
      return { reference: applicationReference(row.code) };
    });
  }

  // --- staff: the link ---

  private async writable(caller: Caller, requirementId: string) {
    const requirement = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id: requirementId },
          requirementScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true, applyToken: true },
    });
    if (!requirement) throw new NotFoundException('Requirement not found.');
    return requirement;
  }

  private async linkOf(
    requirementId: string,
    token: string | null,
  ): Promise<ApplyLinkResponse> {
    const applicationCount = await this.prisma.jobApplication.count({
      where: { requirementId },
    });
    return {
      token,
      path: token ? applyLinkPath(token) : null,
      applicationCount,
    };
  }

  async link(
    caller: Caller,
    requirementId: string,
  ): Promise<ApplyLinkResponse> {
    const requirement = await this.prisma.requirement.findFirst({
      where: { AND: [{ id: requirementId }, requirementScope(caller)] },
      select: { id: true, applyToken: true },
    });
    if (!requirement) throw new NotFoundException('Requirement not found.');
    return this.linkOf(requirement.id, requirement.applyToken);
  }

  /** Makes the link if there is none and keeps the one that exists. */
  async enable(
    caller: Caller,
    requirementId: string,
  ): Promise<ApplyLinkResponse> {
    const requirement = await this.writable(caller, requirementId);
    if (requirement.applyToken) {
      return this.linkOf(requirement.id, requirement.applyToken);
    }
    const token = newApplyToken();
    // Guarded on "no token yet", so two clicks at once make one link.
    await this.prisma.requirement.updateMany({
      where: { id: requirement.id, applyToken: null },
      data: { applyToken: token },
    });
    const fresh = await this.prisma.requirement.findUniqueOrThrow({
      where: { id: requirement.id },
      select: { applyToken: true },
    });
    return this.linkOf(requirement.id, fresh.applyToken);
  }

  /** Takes the page down; an old link is a 404 from then on. Applications already sent stay. */
  async disable(
    caller: Caller,
    requirementId: string,
  ): Promise<ApplyLinkResponse> {
    const requirement = await this.writable(caller, requirementId);
    await this.prisma.requirement.update({
      where: { id: requirement.id },
      data: { applyToken: null },
    });
    return this.linkOf(requirement.id, null);
  }

  // --- staff: the Applications tab ---

  /** Scope, job and India-day window: the filters the list and the source counts share. */
  private baseFilters(
    caller: Caller,
    query: Pick<
      ApplicationSourceCountsQuery,
      'requirementId' | 'createdFrom' | 'createdTo'
    >,
  ): Prisma.JobApplicationWhereInput[] {
    const filters: Prisma.JobApplicationWhereInput[] = [
      { requirement: requirementScope(caller) },
    ];
    if (query.requirementId)
      filters.push({ requirementId: query.requirementId });
    if (query.createdFrom || query.createdTo) {
      // Both days inclusive, India days.
      filters.push({
        createdAt: {
          ...(query.createdFrom && { gte: indiaDayStart(query.createdFrom) }),
          ...(query.createdTo && {
            lt: indiaDayStart(addDays(query.createdTo, 1)),
          }),
        },
      });
    }
    return filters;
  }

  /** Applications per source (FLOW-019 reports), under the caller's scope, most first. */
  async sourceCounts(
    caller: Caller,
    query: ApplicationSourceCountsQuery,
  ): Promise<ApplicationSourceCountsResponse> {
    const where: Prisma.JobApplicationWhereInput = {
      AND: this.baseFilters(caller, query),
    };
    const [groups, total] = await this.prisma.$transaction(
      [
        this.prisma.jobApplication.groupBy({
          by: ['source'],
          where,
          _count: { source: true },
          orderBy: [{ _count: { source: 'desc' } }, { source: 'asc' }],
          take: SOURCE_COUNTS_MAX,
        }),
        this.prisma.jobApplication.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: groups.map((g) => ({ source: g.source, count: g._count.source })),
      total,
    };
  }

  /** Writes or clears the staff remark; each real change leaves a row (who, from, to). Same text is a no-op. */
  async setRemark(
    caller: Caller,
    id: string,
    dto: SetRemarkDto,
  ): Promise<JobApplicationResponse> {
    await this.prisma.$transaction(async (tx) => {
      const found = await tx.jobApplication.findFirst({
        where: { AND: [{ id }, { requirement: requirementScope(caller) }] },
        select: { id: true },
      });
      if (!found) throw new NotFoundException('Application not found.');
      // Row lock so two edits at once log the same `from` only once.
      await tx.$executeRaw`SELECT 1 FROM "job_applications" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.jobApplication.findUniqueOrThrow({
        where: { id },
        select: { remark: true },
      });
      const next = dto.remark ?? null;
      if (before.remark === next) return;
      await tx.jobApplication.update({
        where: { id },
        data: {
          remark: next,
          remarkedAt: next === null ? null : new Date(),
          remarkedById: next === null ? null : caller.id,
        },
      });
      await tx.jobApplicationRemarkChange.create({
        data: {
          applicationId: id,
          fromRemark: before.remark,
          toRemark: next,
          changedById: caller.id,
        },
      });
    });
    const row = await this.prisma.jobApplication.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
    return respond(row);
  }

  async list(
    caller: Caller,
    query: ListJobApplicationsQuery,
  ): Promise<JobApplicationPage> {
    const filters = this.baseFilters(caller, query);
    if (query.source)
      filters.push({ source: cleanApplicationSource(query.source) });
    if (query.experienceMin !== undefined)
      filters.push({ experienceYears: { gte: query.experienceMin } });
    if (query.experienceMax !== undefined)
      filters.push({ experienceYears: { lte: query.experienceMax } });
    if (query.unviewed) filters.push({ viewedAt: null });
    for (const word of words(query.skill ?? '')) {
      filters.push({
        OR: [
          { skills: { contains: word, mode: 'insensitive' } },
          { note: { contains: word, mode: 'insensitive' } },
        ],
      });
    }
    if (query.q) {
      filters.push({
        OR: [
          { name: { contains: query.q, mode: 'insensitive' } },
          { phone: { contains: query.q } },
          {
            requirement: { title: { contains: query.q, mode: 'insensitive' } },
          },
        ],
      });
    }
    const where: Prisma.JobApplicationWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.jobApplication.findMany({
          where,
          select: SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.jobApplication.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: rows.map(respond),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Records the first time staff open an application; later opens change nothing. */
  async markViewed(
    caller: Caller,
    id: string,
  ): Promise<JobApplicationResponse> {
    const scope: Prisma.JobApplicationWhereInput = {
      AND: [{ id }, { requirement: requirementScope(caller) }],
    };
    const found = await this.prisma.jobApplication.findFirst({
      where: scope,
      select: { id: true },
    });
    if (!found) throw new NotFoundException('Application not found.');
    await this.prisma.jobApplication.updateMany({
      where: { id, viewedAt: null },
      data: { viewedAt: new Date(), viewedById: caller.id },
    });
    const row = await this.prisma.jobApplication.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
    return respond(row);
  }
}
