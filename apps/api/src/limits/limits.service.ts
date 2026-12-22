import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  BYTES_PER_MB,
  PLAN_LIMIT_REACHED,
  planLimitMessage,
  type LimitKind,
  type MeteredKind,
} from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PlanLimitsResponse,
  UsageResponse,
} from './dto/usage.response.js';

/** 402: the write would pass the agency's plan. The body carries `code`, the kind, the cap and the use. */
export class PlanLimitException extends HttpException {
  constructor(kind: LimitKind, limit: number, used: number) {
    super(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        error: 'Payment Required',
        code: PLAN_LIMIT_REACHED,
        kind,
        limit,
        used,
        message: planLimitMessage(kind, limit),
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

type Db = Prisma.TransactionClient | PrismaService;

/** The first day of the UTC month of `now`, as the `@db.Date` value of a usage row. */
export function usagePeriod(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Feature and usage limits (T-824, F-091, D-730 to D-734): the one place that says what an agency's plan allows and what
 * it has used. Everything is for the agency passed in (the caller's own, never a request value).
 * - Seats, branches and storage are counted live from the agency's rows. `assertWithin(tx, ...)` takes the agency row
 *   `FOR UPDATE` first, so two writes of one agency that each fit alone cannot both pass; call it inside the
 *   transaction that makes the write.
 * - AI and API calls are metered per UTC month in `agency_usage`. `consume` raises the counter and checks the cap in
 *   one atomic statement.
 * No plan limit (null) or no subscription row means no cap; a lapsed subscription keeps its plan's caps, and whether it may write at all is the access guard's (D-750, D-849).
 */
@Injectable()
export class LimitsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The caps of the agency's plan. Every field null when the agency has no subscription. */
  async limitsOf(
    agencyId: string,
    db: Db = this.prisma,
  ): Promise<PlanLimitsResponse> {
    const row = await db.agencySubscription.findUnique({
      where: { agencyId },
      select: {
        plan: {
          select: {
            maxSeats: true,
            maxBranches: true,
            maxStorageMb: true,
            maxAiCalls: true,
            maxApiCalls: true,
          },
        },
      },
    });
    const plan = row?.plan;
    return {
      seats: plan?.maxSeats ?? null,
      branches: plan?.maxBranches ?? null,
      storageBytes:
        plan?.maxStorageMb == null ? null : plan.maxStorageMb * BYTES_PER_MB,
      aiCalls: plan?.maxAiCalls ?? null,
      apiCalls: plan?.maxApiCalls ?? null,
    };
  }

  /** The page's figures: plan code, caps and use. */
  async snapshot(
    agencyId: string,
    now: Date = new Date(),
  ): Promise<UsageResponse> {
    const [sub, limits, used] = await Promise.all([
      this.prisma.agencySubscription.findUnique({
        where: { agencyId },
        select: { plan: { select: { code: true, name: true } } },
      }),
      this.limitsOf(agencyId),
      this.usageOf(agencyId, now),
    ]);
    return {
      planCode: sub?.plan.code ?? '',
      planName: sub?.plan.name ?? '',
      limits,
      usage: {
        seats: used.SEATS,
        branches: used.BRANCHES,
        storageBytes: used.STORAGE_BYTES,
        aiCalls: used.AI_CALLS,
        apiCalls: used.API_CALLS,
      },
      periodStart: usagePeriod(now).toISOString().slice(0, 10),
    };
  }

  /** What the agency has used now: live counts and this month's counters. */
  async usageOf(
    agencyId: string,
    now: Date = new Date(),
    db: Db = this.prisma,
  ): Promise<Record<LimitKind, number>> {
    const [seats, branches, storage, metered] = await Promise.all([
      this.seats(agencyId, db),
      this.branches(agencyId, db),
      this.storage(agencyId, db),
      db.agencyUsage.findMany({
        where: { agencyId, periodStart: usagePeriod(now) },
        select: { kind: true, count: true },
      }),
    ]);
    const of = (kind: MeteredKind) =>
      metered.find((m) => m.kind === kind)?.count ?? 0;
    return {
      SEATS: seats,
      BRANCHES: branches,
      STORAGE_BYTES: storage,
      AI_CALLS: of('AI_CALLS'),
      API_CALLS: of('API_CALLS'),
    };
  }

  /**
   * Throws a 402 when adding `adding` of a counted kind (`SEATS`, `BRANCHES`, `STORAGE_BYTES`; for storage `adding` is
   * the new bytes) would pass the plan. Must run inside the write's transaction: it locks the agency row first.
   */
  async assertWithin(
    tx: Prisma.TransactionClient,
    agencyId: string,
    kind: Exclude<LimitKind, MeteredKind>,
    adding = 1,
  ): Promise<void> {
    if (adding <= 0) return;
    await tx.$queryRaw`SELECT "id" FROM "agencies" WHERE "id" = ${agencyId} FOR UPDATE`;
    const limits = await this.limitsOf(agencyId, tx);
    const limit = this.capOf(limits, kind);
    if (limit === null) return;
    const used = await this.counted(agencyId, kind, tx);
    if (used + adding > limit) throw new PlanLimitException(kind, limit, used);
  }

  /** Whether `branch` is already used by a live person of the agency (any letter case, as D-591 spells it). */
  async branchInUse(
    tx: Prisma.TransactionClient,
    agencyId: string,
    branch: string,
  ): Promise<boolean> {
    const [row] = await tx.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "users"
      WHERE "agencyId" = ${agencyId} AND "archivedAt" IS NULL
        AND lower("branch") = lower(${branch})`;
    return Number(row?.n ?? 0) > 0;
  }

  /**
   * Counts one metered call for the month, or throws a 402 when the plan's cap is used up. One statement: the upsert
   * raises the row only while it is under the cap, so parallel calls never pass it.
   */
  async consume(
    agencyId: string,
    kind: MeteredKind,
    now: Date = new Date(),
  ): Promise<void> {
    const limits = await this.limitsOf(agencyId);
    const limit = kind === 'AI_CALLS' ? limits.aiCalls : limits.apiCalls;
    const period = usagePeriod(now);
    if (limit === null) {
      await this.prisma.$executeRaw`
        INSERT INTO "agency_usage" ("id", "agencyId", "kind", "periodStart", "count", "updatedAt")
        VALUES (gen_random_uuid()::text, ${agencyId}, ${kind}::"UsageKind", ${period}, 1, now())
        ON CONFLICT ("agencyId", "kind", "periodStart")
        DO UPDATE SET "count" = "agency_usage"."count" + 1, "updatedAt" = now()`;
      return;
    }
    if (limit <= 0) throw new PlanLimitException(kind, limit, 0);
    const taken = await this.prisma.$executeRaw`
      INSERT INTO "agency_usage" ("id", "agencyId", "kind", "periodStart", "count", "updatedAt")
      VALUES (gen_random_uuid()::text, ${agencyId}, ${kind}::"UsageKind", ${period}, 1, now())
      ON CONFLICT ("agencyId", "kind", "periodStart")
      DO UPDATE SET "count" = "agency_usage"."count" + 1, "updatedAt" = now()
      WHERE "agency_usage"."count" < ${limit}`;
    if (taken === 0) throw new PlanLimitException(kind, limit, limit);
  }

  /** `consume` for a caller known only by user id (the assistant's writer): the agency is read from the user row. */
  async consumeForUser(
    userId: string,
    kind: MeteredKind,
    now: Date = new Date(),
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { agencyId: true },
    });
    if (user) await this.consume(user.agencyId, kind, now);
  }

  private capOf(
    limits: PlanLimitsResponse,
    kind: Exclude<LimitKind, MeteredKind>,
  ): number | null {
    switch (kind) {
      case 'SEATS':
        return limits.seats;
      case 'BRANCHES':
        return limits.branches;
      case 'STORAGE_BYTES':
        return limits.storageBytes;
    }
  }

  private counted(
    agencyId: string,
    kind: Exclude<LimitKind, MeteredKind>,
    db: Db,
  ): Promise<number> {
    switch (kind) {
      case 'SEATS':
        return this.seats(agencyId, db);
      case 'BRANCHES':
        return this.branches(agencyId, db);
      case 'STORAGE_BYTES':
        return this.storage(agencyId, db);
    }
  }

  /** A seat is a live (not archived) person of the agency. */
  private seats(agencyId: string, db: Db): Promise<number> {
    return db.user.count({ where: { agencyId, archivedAt: null } });
  }

  /** A branch is one spelling (ignoring case) of the branch a live person works from. */
  private async branches(agencyId: string, db: Db): Promise<number> {
    const [row] = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(DISTINCT lower("branch")) AS n FROM "users"
      WHERE "agencyId" = ${agencyId} AND "archivedAt" IS NULL AND "branch" IS NOT NULL`;
    return Number(row?.n ?? 0);
  }

  /**
   * Bytes of every file the agency keeps (T-1572, D-836): its logo, employee documents (archived ones keep their file),
   * client agreement versions, client GST certificate versions (T-2151c), timesheet evidence, candidate resumes, vendor agreements, vendor ticket evidence, support request files the agency added (T-1542), vendor
   * document request files, client onboarding documents, job application resumes (T-1712), requirement JD files (T-2151), vendor agreement version PDFs, vendor files (T-2461) and finished backups.
   */
  private async storage(agencyId: string, db: Db): Promise<number> {
    const [row] = await db.$queryRaw<{ n: bigint | null }[]>`
      SELECT
        COALESCE((SELECT "logoSize" FROM "agency_brandings" WHERE "agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(d."sizeBytes") FROM "employee_documents" d
            JOIN "users" u ON u."id" = d."employeeId" WHERE u."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(v."sizeBytes") FROM "client_agreement_versions" v
            JOIN "client_agreements" a ON a."id" = v."agreementId"
            JOIN "clients" c ON c."id" = a."clientId" WHERE c."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(g."sizeBytes") FROM "client_gst_certificates" g
            JOIN "clients" c ON c."id" = g."clientId" WHERE c."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(d."sizeBytes") FROM "client_documents" d
            JOIN "clients" c ON c."id" = d."clientId" WHERE c."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(e."sizeBytes") FROM "deployment_timesheet_evidence" e
            JOIN "deployment_timesheets" t ON t."id" = e."timesheetId"
            JOIN "employee_deployments" d ON d."id" = t."deploymentId"
            JOIN "clients" c ON c."id" = d."clientId" WHERE c."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum("resumeSizeBytes") FROM "candidates" WHERE "agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum("agreementSizeBytes") FROM "vendors" WHERE "agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(g."pdfSizeBytes") FROM "vendor_commercial_agreements" g
            JOIN "vendors" v ON v."id" = g."vendorId" WHERE v."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(e."sizeBytes") FROM "vendor_ticket_evidence" e
            JOIN "vendor_tickets" t ON t."id" = e."ticketId"
            JOIN "vendors" v ON v."id" = t."vendorId" WHERE v."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(e."sizeBytes") FROM "support_request_evidence" e
            JOIN "support_requests" r ON r."id" = e."requestId"
            WHERE e."byAgency" AND r."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(f."sizeBytes") FROM "vendor_document_request_files" f
            JOIN "vendor_document_requests" r ON r."id" = f."requestId"
            JOIN "vendors" v ON v."id" = r."vendorId" WHERE v."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum("sizeBytes") FROM "vendor_files" WHERE "agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(o."sizeBytes") FROM "client_onboarding_documents" o
            JOIN "client_onboarding_submissions" s ON s."id" = o."submissionId"
            JOIN "client_onboarding_invites" i ON i."id" = s."inviteId"
            JOIN "users" u ON u."id" = i."createdById" WHERE u."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(j."resumeSizeBytes") FROM "job_applications" j
            JOIN "requirements" r ON r."id" = j."requirementId"
            JOIN "clients" c ON c."id" = r."clientId" WHERE c."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum(r."jdFileSizeBytes") FROM "requirements" r
            JOIN "clients" c ON c."id" = r."clientId" WHERE c."agencyId" = ${agencyId}), 0)
        + COALESCE((SELECT sum("sizeBytes") FROM "data_backups" WHERE "agencyId" = ${agencyId} AND "scope" = 'AGENCY'), 0)
        AS n`;
    return Number(row?.n ?? 0);
  }
}
