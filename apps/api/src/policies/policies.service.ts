import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canManagePolicies } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { createNotifications } from '../common/create-notifications.js';
import {
  policyAudienceScope,
  reportingAudience,
} from '../common/data-scope.js';
import { audienceIds } from '../common/notification-audience.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreatePolicyDto } from './dto/create-policy.dto.js';
import type { ListPoliciesQuery } from './dto/list-policies.query.js';
import type {
  PolicyChangePage,
  PolicyPage,
  PolicyPendingPage,
  PolicyResponse,
} from './dto/policy.response.js';
import type { AcknowledgePolicyDto } from './dto/acknowledge-policy.dto.js';
import type { RevisePolicyDto } from './dto/revise-policy.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Author = Caller & Pick<SessionUser, 'name'>;

const NOT_FOUND = 'This policy was not found.';
const REVISED_SINCE_READ =
  'This policy was revised. Reload it and read the new version.';

/** The fields of `PolicyResponse`; `acknowledgements` holds only the caller's own ticks. */
function policySelect(user: Caller) {
  return {
    id: true,
    title: true,
    body: true,
    version: true,
    createdBy: { select: PERSON_SELECT },
    createdAt: true,
    updatedAt: true,
    archivedAt: true,
    acknowledgements: {
      where: { userId: user.id },
      select: { version: true, createdAt: true },
    },
  } satisfies Prisma.PolicySelect;
}

type PolicyRow = Prisma.PolicyGetPayload<{
  select: ReturnType<typeof policySelect>;
}>;

/** People in the caller's scope still owing the current version of a policy. Archived people owe nothing. */
function pendingWhere(
  user: Caller,
  policy: { id: string; version: number },
): Prisma.UserWhereInput {
  return {
    AND: [
      policyAudienceScope(user),
      { archivedAt: null },
      {
        policyAcknowledgements: {
          none: { policyId: policy.id, version: policy.version },
        },
      },
    ],
  };
}

function toResponse(
  row: PolicyRow,
  pendingCount: number | null,
): PolicyResponse {
  const mine = row.acknowledgements.find((ack) => ack.version === row.version);
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    version: row.version,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    acknowledgedAt: mine?.createdAt.toISOString() ?? null,
    pendingCount,
  };
}

@Injectable()
export class PoliciesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Live policies, A to Z. Every role reads them all; only the Owner and Managers get `pendingCount`. */
  async list(user: Caller, query: ListPoliciesQuery): Promise<PolicyPage> {
    const filters: Prisma.PolicyWhereInput[] = [
      { archivedAt: null },
      { createdBy: inAgency(user) },
    ];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ OR: [{ title: contains }, { body: contains }] });
    }
    const where: Prisma.PolicyWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.policy.findMany({
        where,
        select: policySelect(user),
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.policy.count({ where }),
    ]);
    const counts = await this.pendingCounts(user, rows);
    return {
      items: rows.map((row) => toResponse(row, counts.get(row.id) ?? null)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** A new version asks everyone to acknowledge it again; the people who report up to its author get a bell notice (T-804). */
  private async notifyAudience(
    tx: Prisma.TransactionClient,
    author: Author,
    message: string,
  ): Promise<void> {
    const recipients = await audienceIds(tx, author, reportingAudience(author));
    await createNotifications(
      tx,
      recipients.map((userId) => ({
        userId,
        kind: 'POLICY_PUBLISHED' as const,
        message,
      })),
    );
  }

  /** Publishes version 1 and writes the first log row with it. */
  async publish(user: Author, dto: CreatePolicyDto): Promise<PolicyResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.policy.create({
        data: { title: dto.title, body: dto.body, createdById: user.id },
        select: policySelect(user),
      });
      await tx.policyChange.create({
        data: {
          policyId: created.id,
          fromVersion: null,
          toVersion: created.version,
          title: dto.title,
          body: dto.body,
          changedById: user.id,
        },
      });
      await this.notifyAudience(
        tx,
        user,
        `${user.name} published a policy: ${dto.title}. Please read it and confirm.`,
      );
      return created;
    });
    return toResponse(row, await this.pendingCount(user, row));
  }

  /**
   * Publishes the next version, which asks everyone to acknowledge again (acknowledgements are per
   * version). The row is locked first so two revisions at once cannot log the same version; one
   * edited from an older version is a 409, and one that changes nothing is a 400.
   */
  async revise(
    user: Author,
    id: string,
    dto: RevisePolicyDto,
  ): Promise<PolicyResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE (same reason as `ClientsService.update`).
      const [before] = await tx.$queryRaw<
        { title: string; body: string; version: number }[]
      >`
        SELECT "title", "body", "version" FROM "policies"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
          AND "createdById" IN (SELECT "id" FROM "users" WHERE "agencyId" = ${user.agencyId})
        FOR UPDATE`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      if (before.version !== dto.version) {
        throw new ConflictException(REVISED_SINCE_READ);
      }
      if (before.title === dto.title && before.body === dto.body) {
        throw new BadRequestException(
          'Change the title or the text to publish a new version.',
        );
      }
      const toVersion = before.version + 1;
      const updated = await tx.policy.update({
        where: { id },
        data: { title: dto.title, body: dto.body, version: toVersion },
        select: policySelect(user),
      });
      await tx.policyChange.create({
        data: {
          policyId: id,
          fromVersion: before.version,
          toVersion,
          title: dto.title,
          body: dto.body,
          changedById: user.id,
        },
      });
      await this.notifyAudience(
        tx,
        user,
        `${user.name} published version ${toVersion} of ${dto.title}. Please read it and confirm again.`,
      );
      return updated;
    });
    return toResponse(row, await this.pendingCount(user, row));
  }

  /**
   * Records the caller's "I have read" for the version they had on screen. Doing it twice, also
   * at once, keeps the first tick (unique per policy, user and version). A version that is no
   * longer current is a 409, so a revision published in between is never ticked unread.
   */
  async acknowledge(
    user: Caller,
    id: string,
    dto: AcknowledgePolicyDto,
  ): Promise<PolicyResponse> {
    const found = await this.prisma.policy.findFirst({
      where: { id, archivedAt: null, createdBy: inAgency(user) },
      select: { version: true },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
    if (found.version !== dto.version) {
      throw new ConflictException(REVISED_SINCE_READ);
    }
    await this.prisma.policyAcknowledgement.createMany({
      data: [{ policyId: id, userId: user.id, version: dto.version }],
      skipDuplicates: true,
    });
    return this.read(user, id);
  }

  /** Hides a policy from every list (never deletes). Its acknowledgements and log stay. */
  async archive(user: Caller, id: string): Promise<PolicyResponse> {
    const { count } = await this.prisma.policy.updateMany({
      where: { id, archivedAt: null, createdBy: inAgency(user) },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    return this.read(user, id);
  }

  /** The people in the caller's scope who have not acknowledged the current version, A to Z. */
  async pending(
    user: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<PolicyPendingPage> {
    const policy = await this.prisma.policy.findFirst({
      where: { id, archivedAt: null, createdBy: inAgency(user) },
      select: { id: true, version: true },
    });
    if (!policy) throw new NotFoundException(NOT_FOUND);
    const where = pendingWhere(user, policy);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: PERSON_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** The version log, newest first. An archived policy's log stays readable. */
  async changes(
    user: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<PolicyChangePage> {
    const policy = await this.prisma.policy.findFirst({
      where: { id, createdBy: inAgency(user) },
      select: { id: true },
    });
    if (!policy) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.PolicyChangeWhereInput = { policyId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.policyChange.findMany({
        where,
        select: {
          id: true,
          fromVersion: true,
          toVersion: true,
          title: true,
          body: true,
          changedBy: { select: PERSON_SELECT },
          createdAt: true,
        },
        orderBy: [{ toVersion: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.policyChange.count({ where }),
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

  /** Re-reads one policy for the response of a write (archived included). */
  private async read(user: Caller, id: string): Promise<PolicyResponse> {
    const row = await this.prisma.policy.findFirst({
      where: { id, createdBy: inAgency(user) },
      select: policySelect(user),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row, await this.pendingCount(user, row));
  }

  /**
   * `pendingCount` for a whole page in two queries: the people in the caller's scope, minus those of them who
   * ticked each policy's current version. Empty (no query) for an empty page or a role that may not see counts.
   */
  private async pendingCounts(
    user: Caller,
    rows: Pick<PolicyRow, 'id' | 'version'>[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (rows.length === 0 || !canManagePolicies(user.role)) return counts;
    const audience: Prisma.UserWhereInput = {
      AND: [policyAudienceScope(user), { archivedAt: null }],
    };
    const [everyone, ticked] = await Promise.all([
      this.prisma.user.count({ where: audience }),
      this.prisma.policyAcknowledgement.groupBy({
        by: ['policyId'],
        where: {
          OR: rows.map((row) => ({
            policyId: row.id,
            version: row.version,
          })),
          user: audience,
        },
        _count: { _all: true },
      }),
    ]);
    const done = new Map(ticked.map((t) => [t.policyId, t._count._all]));
    for (const row of rows) {
      counts.set(row.id, Math.max(0, everyone - (done.get(row.id) ?? 0)));
    }
    return counts;
  }

  /** `null` unless the caller may see who is pending, so other roles' counts are never read. */
  private async pendingCount(
    user: Caller,
    row: Pick<PolicyRow, 'id' | 'version'>,
  ): Promise<number | null> {
    if (!canManagePolicies(user.role)) return null;
    return this.prisma.user.count({ where: pendingWhere(user, row) });
  }
}
