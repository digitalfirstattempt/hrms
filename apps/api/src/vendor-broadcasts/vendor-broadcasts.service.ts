import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  requirementScope,
  vendorBroadcastScope,
  vendorScope,
} from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type { CreateVendorBroadcastDto } from './dto/create-vendor-broadcast.dto.js';
import type {
  ListBroadcastRecipientsQuery,
  ListVendorBroadcastsQuery,
} from './dto/list-vendor-broadcasts.query.js';
import type {
  VendorBroadcastPage,
  VendorBroadcastRecipientPage,
  VendorBroadcastSummary,
} from './dto/vendor-broadcast.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This broadcast was not found.';
const JOB_NOT_FOUND = 'This requirement was not found.';

const SUMMARY_SELECT = {
  id: true,
  requirementId: true,
  jobTitle: true,
  kind: true,
  message: true,
  createdAt: true,
  sentBy: { select: { name: true } },
} satisfies Prisma.VendorBroadcastSelect;

type SummaryRow = Prisma.VendorBroadcastGetPayload<{
  select: typeof SUMMARY_SELECT;
}>;

function names(rows: { name: string }[]): string {
  return rows.map((r) => r.name).join(', ');
}

interface LockedJob {
  status: string;
  approvalStatus: string;
  archivedAt: Date | null;
  clientArchivedAt: Date | null;
}

interface JobState {
  status: string;
  approvalStatus: string;
  archivedAt: Date | null;
  client: { archivedAt: Date | null };
}

function assertJobState(kind: string, job: JobState): void {
  if (kind === 'JOB_CLOSED') {
    if (job.status !== 'CLOSED' || job.archivedAt) {
      throw new BadRequestException(
        'Only a closed, unarchived job can be announced as closed.',
      );
    }
  } else if (
    job.status !== 'OPEN' ||
    job.archivedAt ||
    job.client.archivedAt ||
    job.approvalStatus !== 'APPROVED'
  ) {
    throw new BadRequestException(
      'Only an open, approved job of an active client can be announced to vendors.',
    );
  }
}

function assertVendorsActive(
  vendors: { name: string; status: string }[],
): void {
  const inactive = vendors.filter((v) => v.status !== 'ACTIVE');
  if (inactive.length > 0) {
    throw new BadRequestException(
      `Only active vendors can be sent a broadcast: ${names(inactive)}.`,
    );
  }
}

/**
 * Notices staff send to vendors about a job (T-890, F-157, D-300 to D-302). A broadcast is written
 * once with one recipient row per vendor; the row is the delivery and `seenAt` the vendor's read
 * receipt (the portal writes it). Nothing is edited or deleted. Rows follow `vendorBroadcastScope`
 * (out of scope or missing = 404); the vendors chosen must be in `vendorScope`.
 */
@Injectable()
export class VendorBroadcastsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VendorVisibilityService,
  ) {}

  async create(
    caller: Caller,
    dto: CreateVendorBroadcastDto,
  ): Promise<VendorBroadcastSummary> {
    const job = await this.prisma.requirement.findFirst({
      where: { AND: [{ id: dto.requirementId }, requirementScope(caller)] },
      select: {
        id: true,
        title: true,
        status: true,
        approvalStatus: true,
        archivedAt: true,
        client: { select: { archivedAt: true } },
        publishedToVendors: true,
        vendorAssignments: {
          where: { vendorId: { in: dto.vendorIds } },
          select: { vendorId: true },
        },
      },
    });
    if (!job) throw new NotFoundException(JOB_NOT_FOUND);
    assertJobState(dto.kind, job);
    const vendors = await this.prisma.vendor.findMany({
      where: {
        AND: [
          { id: { in: dto.vendorIds } },
          vendorScope(caller),
          { archivedAt: null },
        ],
      },
      select: {
        id: true,
        agencyId: true,
        name: true,
        status: true,
        verificationStatus: true,
      },
    });
    if (vendors.length !== dto.vendorIds.length) {
      throw new NotFoundException('A chosen vendor was not found.');
    }
    assertVendorsActive(vendors);
    const assigned = new Set(job.vendorAssignments.map((a) => a.vendorId));
    const unshared = job.publishedToVendors
      ? []
      : vendors.filter((v) => !assigned.has(v.id));
    if (unshared.length > 0) {
      throw new BadRequestException(
        `Share the job with these vendors first: ${names(unshared)}.`,
      );
    }
    // A notice carries the job's title: only vendors who may open the job now get one (D-362). A closure is
    // about a job that is no longer open to anyone, so it is not held back.
    if (dto.kind !== 'JOB_CLOSED') {
      const hidden = await this.visibility.cannotSee(job.id, vendors);
      if (hidden.size > 0) {
        throw new ConflictException(
          `These vendors cannot see this job yet, so they were not sent the notice: ${names(vendors.filter((v) => hidden.has(v.id)))}. Remove them, or show the job to them from its Priority access section.`,
        );
      }
    }
    // The checks above read without a lock. Lock the job and the vendors (FOR SHARE: a close, archive or
    // suspension waits for this commit) and re-check, so none of them changes between the check and the send.
    const row = await this.prisma.$transaction(async (tx) => {
      const [lockedJob] = await tx.$queryRaw<LockedJob[]>`
        SELECT r."status", r."approvalStatus", r."archivedAt", c."archivedAt" AS "clientArchivedAt"
        FROM "requirements" r JOIN "clients" c ON c."id" = r."clientId"
        WHERE r."id" = ${job.id} FOR SHARE OF r`;
      if (!lockedJob) throw new NotFoundException(JOB_NOT_FOUND);
      assertJobState(dto.kind, {
        status: lockedJob.status,
        approvalStatus: lockedJob.approvalStatus,
        archivedAt: lockedJob.archivedAt,
        client: { archivedAt: lockedJob.clientArchivedAt },
      });
      const lockedVendors = await tx.$queryRaw<
        { id: string; name: string; status: string }[]
      >`SELECT "id", "name", "status"::text AS "status" FROM "vendors"
        WHERE "id" IN (${Prisma.join(vendors.map((v) => v.id))}) AND "archivedAt" IS NULL FOR SHARE`;
      if (lockedVendors.length !== vendors.length) {
        throw new NotFoundException('A chosen vendor was not found.');
      }
      assertVendorsActive(lockedVendors);
      return tx.vendorBroadcast.create({
        data: {
          requirementId: job.id,
          kind: dto.kind,
          jobTitle: job.title,
          message: dto.message ?? null,
          sentById: caller.id,
          recipients: { create: vendors.map((v) => ({ vendorId: v.id })) },
        },
        select: SUMMARY_SELECT,
      });
    });
    return this.summary(row, vendors.length, 0);
  }

  async list(
    caller: Caller,
    query: ListVendorBroadcastsQuery,
  ): Promise<VendorBroadcastPage> {
    const filters: Prisma.VendorBroadcastWhereInput[] = [
      vendorBroadcastScope(caller),
    ];
    if (query.kind) filters.push({ kind: query.kind });
    if (query.requirementId)
      filters.push({ requirementId: query.requirementId });
    if (query.q) {
      filters.push({ jobTitle: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.VendorBroadcastWhereInput = { AND: filters };
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.vendorBroadcast.findMany({
        where,
        select: SUMMARY_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      });
      const total = await tx.vendorBroadcast.count({ where });
      const counts = await tx.vendorBroadcastRecipient.groupBy({
        by: ['broadcastId'],
        where: { broadcastId: { in: rows.map((r) => r.id) } },
        orderBy: { broadcastId: 'asc' },
        _count: { _all: true, seenAt: true },
      });
      return {
        items: rows.map((row) => {
          const c = counts.find((x) => x.broadcastId === row.id);
          return this.summary(row, c?._count._all ?? 0, c?._count.seenAt ?? 0);
        }),
        total,
        page: query.page,
        pageSize: query.pageSize,
      };
    }, READ_TRANSACTION);
  }

  async findOne(caller: Caller, id: string): Promise<VendorBroadcastSummary> {
    const row = await this.prisma.vendorBroadcast.findFirst({
      where: { AND: [{ id }, vendorBroadcastScope(caller)] },
      select: SUMMARY_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const [recipients, seen] = await this.prisma.$transaction([
      this.prisma.vendorBroadcastRecipient.count({
        where: { broadcastId: id },
      }),
      this.prisma.vendorBroadcastRecipient.count({
        where: { broadcastId: id, seenAt: { not: null } },
      }),
    ]);
    return this.summary(row, recipients, seen);
  }

  async recipients(
    caller: Caller,
    id: string,
    query: ListBroadcastRecipientsQuery,
  ): Promise<VendorBroadcastRecipientPage> {
    const found = await this.prisma.vendorBroadcast.findFirst({
      where: { AND: [{ id }, vendorBroadcastScope(caller)] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.VendorBroadcastRecipientWhereInput = {
      broadcastId: id,
      ...(query.delivery === 'SEEN' ? { seenAt: { not: null } } : {}),
      ...(query.delivery === 'SENT' ? { seenAt: null } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorBroadcastRecipient.findMany({
        where,
        select: {
          vendorId: true,
          seenAt: true,
          vendor: { select: { code: true, name: true } },
        },
        orderBy: [{ vendor: { name: 'asc' } }, { vendorId: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorBroadcastRecipient.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        vendorId: r.vendorId,
        vendorCode: r.vendor.code,
        vendorName: r.vendor.name,
        delivery: r.seenAt ? 'SEEN' : 'SENT',
        seenAt: r.seenAt,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private summary(
    row: SummaryRow,
    recipientCount: number,
    seenCount: number,
  ): VendorBroadcastSummary {
    const { sentBy, ...rest } = row;
    return { ...rest, sentByName: sentBy.name, recipientCount, seenCount };
  }
}
