import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { requirementScope, vendorScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorPerformanceQuery } from '../vendors/dto/vendor-performance.query.js';
import {
  VendorPerformanceService,
  vendorScores,
} from '../vendors/vendor-performance.service.js';
import {
  type ClearVisibilityOverrideDto,
  type SetVisibilityOverrideDto,
  type VendorRankingQuery,
  VisibilityOverridesQuery,
} from './dto/vendor-visibility.dto.js';
import type {
  JobVisibilityResponse,
  VendorRankingPage,
  VendorVisibilityRule,
  VisibilityOverrideRow,
} from './dto/vendor-visibility.response.js';
import { cutoffFor, tierOf } from './vendor-tier.js';
import { type VendorAccess, sharedAndOpen, visibleTo } from './visible-to.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This requirement was not found.';
const VENDOR_NOT_FOUND = 'This vendor was not found.';
const NOT_PUBLISHED =
  'Overrides apply to a job published to every vendor. Publish it first.';

const OVERRIDE_SELECT = {
  vendorId: true,
  mode: true,
  reason: true,
  createdAt: true,
  vendor: { select: { code: true, name: true } },
  createdBy: { select: { name: true } },
} satisfies Prisma.VendorVisibilityOverrideSelect;

type OverrideRow = Prisma.VendorVisibilityOverrideGetPayload<{
  select: typeof OVERRIDE_SELECT;
}>;

function toRow(row: OverrideRow): VisibilityOverrideRow {
  return {
    vendorId: row.vendorId,
    vendorCode: row.vendor?.code ?? null,
    vendorName: row.vendor?.name ?? null,
    mode: row.mode,
    reason: row.reason,
    setByName: row.createdBy.name,
    setAt: row.createdAt.toISOString(),
  };
}

/**
 * Performance-based job visibility (T-883, F-150, D-360 to D-362). The Owner's rule lives in the
 * `vendorVisibility.*` settings; staff overrides live here. `visibleWhere` is the one door the
 * portal reads through: every portal read of a job (list, one job, JD, respond, submit, broadcasts)
 * takes its `where` from it, so the rule is enforced in the API and the vendor never learns a tier,
 * a rank, a window or another vendor.
 */
@Injectable()
export class VendorVisibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly performance: VendorPerformanceService,
  ) {}

  async rule(agencyId: string): Promise<VendorVisibilityRule> {
    const [enabled, headStartHours, minSuccessPercent, minSupplied] =
      await Promise.all([
        this.settings.get('vendorVisibility.enabled', agencyId),
        this.settings.get('vendorVisibility.headStartHours', agencyId),
        this.settings.get('vendorVisibility.minSuccessPercent', agencyId),
        this.settings.get('vendorVisibility.minSupplied', agencyId),
      ]);
    return { enabled, headStartHours, minSuccessPercent, minSupplied };
  }

  /** The rule applied to one vendor now. With the rule off no score is read. */
  async accessFor(
    vendor: Pick<VendorSession, 'id' | 'agencyId'>,
    now = new Date(),
  ): Promise<VendorAccess> {
    const rule = await this.rule(vendor.agencyId);
    if (!rule.enabled) return { cutoff: null };
    const scores = await vendorScores(this.prisma, [vendor.id]);
    return {
      cutoff: cutoffFor(rule, tierOf(rule, scores.get(vendor.id)), now),
    };
  }

  /** The `where` of the jobs this vendor may see right now (`visibleTo` with its access). */
  async visibleWhere(
    vendor: Pick<VendorSession, 'id' | 'agencyId' | 'verificationStatus'>,
  ): Promise<Prisma.RequirementWhereInput> {
    return visibleTo(vendor, await this.accessFor(vendor));
  }

  /**
   * The vendors, of those given, that cannot see this job right now under `visibleTo` (rule, overrides, review
   * status). Used before a broadcast so a notice never names a job the vendor may not open (D-362).
   */
  async cannotSee(
    requirementId: string,
    vendors: {
      id: string;
      agencyId: string;
      verificationStatus: VendorSession['verificationStatus'];
    }[],
  ): Promise<Set<string>> {
    // The vendors of one job all belong to the agency that owns it, and the visibility rule is that agency's own setting.
    const agencyId = vendors[0]?.agencyId;
    if (agencyId === undefined) return new Set();
    const rule = await this.rule(agencyId);
    const scores = rule.enabled
      ? await vendorScores(
          this.prisma,
          vendors.map((v) => v.id),
        )
      : new Map();
    const now = new Date();
    const hidden = new Set<string>();
    for (const vendor of vendors) {
      const cutoff = rule.enabled
        ? cutoffFor(rule, tierOf(rule, scores.get(vendor.id)), now)
        : null;
      const found = await this.prisma.requirement.findFirst({
        where: { AND: [{ id: requirementId }, visibleTo(vendor, { cutoff })] },
        select: { id: true },
      });
      if (!found) hidden.add(vendor.id);
    }
    return hidden;
  }

  /**
   * Of these jobs, the ones this vendor is shared with and that are open and approved but that the visibility rule
   * hides from it now (a hold, or the head start). A closed or withdrawn job is not "held": its notice may still show.
   */
  async heldJobIds(
    vendor: Pick<VendorSession, 'id' | 'agencyId' | 'verificationStatus'>,
    jobIds: string[],
  ): Promise<Set<string>> {
    if (jobIds.length === 0) return new Set();
    const base = sharedAndOpen(vendor);
    const [shared, visible] = await Promise.all([
      this.prisma.requirement.findMany({
        where: { AND: [{ id: { in: jobIds } }, base] },
        select: { id: true },
      }),
      this.prisma.requirement.findMany({
        where: {
          AND: [{ id: { in: jobIds } }, await this.visibleWhere(vendor)],
        },
        select: { id: true },
      }),
    ]);
    const open = new Set(visible.map((r) => r.id));
    return new Set(shared.map((r) => r.id).filter((id) => !open.has(id)));
  }

  /**
   * Vendors in the caller's scope by success rate, best first, each with its tier under the
   * current rule (shown even while the rule is off: what turning it on would do). The numbers are
   * the performance page's (`VendorPerformanceService`), all time. Equal success rates are ordered by
   * name then id (the performance page's order, so the page is stable) and each vendor gets its own
   * rank: the rank is the position in that list, never shared.
   */
  async ranking(
    caller: Caller,
    query: VendorRankingQuery,
  ): Promise<VendorRankingPage> {
    const rule = await this.rule(caller.agencyId);
    const perf = Object.assign(new VendorPerformanceQuery(), {
      page: query.page,
      pageSize: query.pageSize,
      q: query.q,
      sort: '-successPercent' as const,
    });
    const page = await this.performance.list(caller, perf);
    const first = (query.page - 1) * query.pageSize;
    return {
      items: page.items.map((row, i) => ({
        rank: first + i + 1,
        id: row.id,
        code: row.code,
        name: row.name,
        supplied: row.supplied,
        placed: row.placed,
        successPercent: row.successPercent,
        tier: tierOf(rule, row),
      })),
      total: page.total,
      page: page.page,
      pageSize: page.pageSize,
      rule,
    };
  }

  async forJob(
    caller: Caller,
    id: string,
    query: VisibilityOverridesQuery,
  ): Promise<JobVisibilityResponse> {
    const rule = await this.rule(caller.agencyId);
    return this.prisma.$transaction(async (db) => {
      const job = await db.requirement.findFirst({
        where: { AND: [{ id }, requirementScope(caller)] },
        select: { id: true, publishedToVendors: true, publishedAt: true },
      });
      if (!job) throw new NotFoundException(NOT_FOUND);
      const vendorRows = { requirementId: id, vendorId: { not: null } };
      // One connection runs the transaction: queries go one after the other.
      const jobWide = await db.vendorVisibilityOverride.findFirst({
        where: { requirementId: id, vendorId: null },
        select: OVERRIDE_SELECT,
      });
      const rows = await db.vendorVisibilityOverride.findMany({
        where: vendorRows,
        select: OVERRIDE_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      });
      const total = await db.vendorVisibilityOverride.count({
        where: vendorRows,
      });
      const standardFromAt =
        rule.enabled && job.publishedToVendors && job.publishedAt
          ? new Date(
              job.publishedAt.getTime() + rule.headStartHours * 3_600_000,
            )
          : null;
      return {
        requirementId: id,
        published: job.publishedToVendors,
        publishedAt: job.publishedAt?.toISOString() ?? null,
        rule,
        standardFromAt: standardFromAt?.toISOString() ?? null,
        jobOverride: jobWide ? toRow(jobWide) : null,
        items: rows.map(toRow),
        total,
        page: query.page,
        pageSize: query.pageSize,
      };
    }, READ_TRANSACTION);
  }

  /**
   * Sets or changes the override of a published job, for one vendor or the whole job. The job is
   * read through `requirementScope` (404 outside it), the vendor through `vendorScope` (404). The
   * job row is locked, so a publication change cannot slip between the check and the write.
   */
  async set(
    caller: Caller,
    id: string,
    dto: SetVisibilityOverrideDto,
  ): Promise<JobVisibilityResponse> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockPublished(tx, caller, id, dto.vendorId);
      const vendorId = dto.vendorId ?? null;
      const current = await tx.vendorVisibilityOverride.findFirst({
        where: { requirementId: id, vendorId },
        select: { id: true, mode: true },
      });
      if (current?.mode === dto.mode) {
        throw new ConflictException('This override is already in place.');
      }
      if (current) {
        await tx.vendorVisibilityOverride.update({
          where: { id: current.id },
          data: { mode: dto.mode, reason: dto.reason, createdById: caller.id },
        });
      } else {
        await tx.vendorVisibilityOverride.create({
          data: {
            requirementId: id,
            vendorId,
            mode: dto.mode,
            reason: dto.reason,
            createdById: caller.id,
          },
        });
      }
      await tx.vendorVisibilityChange.create({
        data: {
          requirementId: id,
          vendorId,
          fromMode: current?.mode ?? null,
          toMode: dto.mode,
          reason: dto.reason,
          changedById: caller.id,
        },
      });
    });
    return this.forJob(caller, id, new VisibilityOverridesQuery());
  }

  async clear(
    caller: Caller,
    id: string,
    dto: ClearVisibilityOverrideDto,
  ): Promise<JobVisibilityResponse> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockPublished(tx, caller, id, dto.vendorId);
      const vendorId = dto.vendorId ?? null;
      const current = await tx.vendorVisibilityOverride.findFirst({
        where: { requirementId: id, vendorId },
        select: { id: true, mode: true },
      });
      if (!current)
        throw new ConflictException('There is no override to clear.');
      await tx.vendorVisibilityOverride.delete({ where: { id: current.id } });
      await tx.vendorVisibilityChange.create({
        data: {
          requirementId: id,
          vendorId,
          fromMode: current.mode,
          toMode: null,
          reason: dto.reason,
          changedById: caller.id,
        },
      });
    });
    return this.forJob(caller, id, new VisibilityOverridesQuery());
  }

  /** Locks the job (in scope, not archived, published) and checks the vendor, if any, is in scope. */
  private async lockPublished(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    vendorId: string | undefined,
  ): Promise<void> {
    const job = await tx.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller), { archivedAt: null }] },
      select: { id: true },
    });
    if (!job) throw new NotFoundException(NOT_FOUND);
    await tx.$queryRaw`SELECT "id" FROM "requirements" WHERE "id" = ${id} FOR UPDATE`;
    const locked = await tx.requirement.findFirst({
      where: { id, publishedToVendors: true },
      select: { id: true },
    });
    if (!locked) throw new ConflictException(NOT_PUBLISHED);
    if (vendorId) {
      const vendor = await tx.vendor.findFirst({
        where: {
          AND: [{ id: vendorId }, vendorScope(caller), { archivedAt: null }],
        },
        select: { id: true },
      });
      if (!vendor) throw new NotFoundException(VENDOR_NOT_FOUND);
    }
  }
}
