import { Injectable, NotFoundException } from '@nestjs/common';
import {
  VENDOR_DOC_REQUEST_EVENT_KINDS,
  VENDOR_ONBOARDING_STATES,
  VENDOR_VERIFICATION_EVENT_KINDS,
  VENDOR_VERIFICATION_STEPS,
  VENDOR_VERIFICATION_STEP_LABEL,
  type VendorDocRequestEventKind,
  type VendorOnboardingEventKind,
  type VendorOnboardingEventSource,
  type VendorOnboardingState,
  type VendorStatus,
  type VendorType,
  type VendorVerificationEventKind,
  type VendorVerificationStep,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { containsPattern } from '../invoices/billable-page.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VENDOR_NOT_FOUND } from '../vendors/vendor-access.js';
import type {
  ListVendorOnboardingQuery,
  VendorOnboardingTimelineQuery,
} from './dto/vendor-onboarding.dto.js';
import type {
  VendorOnboardingDetail,
  VendorOnboardingEventPage,
  VendorOnboardingItem,
  VendorOnboardingPage,
} from './dto/vendor-onboarding.response.js';
import {
  trackerCte,
  VENDOR_ONBOARDING_STATE_SQL,
} from './vendor-onboarding.sql.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

type TrackerRow = {
  kind: 'VENDOR' | 'DRAFT';
  id: string;
  code: number | null;
  name: string;
  city: string | null;
  vendorType: VendorType | null;
  state: VendorOnboardingState;
  ownerName: string;
  startedAt: Date;
  vendorStatus: VendorStatus | null;
  waitingOnVendor: number;
};

type TimelineRow = {
  source: VendorOnboardingEventSource;
  id: string;
  at: Date;
  raw: string;
  subject: string | null;
  note: string | null;
  actorName: string | null;
};

/** The review log's kinds as timeline kinds. */
const REVIEW_KIND: Record<
  VendorVerificationEventKind,
  VendorOnboardingEventKind
> = {
  SUBMITTED: 'SUBMITTED',
  STARTED: 'VERIFICATION_STARTED',
  STEP_VERIFIED: 'STEP_VERIFIED',
  STEP_FAILED: 'STEP_FAILED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  REOPENED: 'REOPENED',
};

/** The document request log's kinds as timeline kinds. */
const DOCUMENT_KIND: Record<
  VendorDocRequestEventKind,
  VendorOnboardingEventKind
> = {
  REQUESTED: 'DOCUMENT_REQUESTED',
  SUBMITTED: 'DOCUMENT_SENT',
  RESUBMITTED: 'DOCUMENT_SENT',
  COMMENTED: 'DOCUMENT_COMMENTED',
  CORRECTION_REQUESTED: 'CORRECTION_ASKED',
  ACCEPTED: 'DOCUMENT_ACCEPTED',
  CANCELLED: 'DOCUMENT_CANCELLED',
};

function pick<K extends string>(
  list: readonly K[],
  raw: string,
  where: string,
): K {
  const found = list.find((k) => k === raw);
  if (!found)
    throw new Error(`Unknown ${where} kind in the onboarding timeline.`);
  return found;
}

/** The timeline kind of one source row; a code the maps do not know is a bug, not a row to skip. */
function timelineKind(row: TimelineRow): VendorOnboardingEventKind {
  switch (row.source) {
    case 'DRAFT':
      return 'DRAFT_STARTED';
    case 'REVIEW':
      return REVIEW_KIND[
        pick(VENDOR_VERIFICATION_EVENT_KINDS, row.raw, 'review')
      ];
    case 'DOCUMENT':
      return DOCUMENT_KIND[
        pick(VENDOR_DOC_REQUEST_EVENT_KINDS, row.raw, 'document')
      ];
    case 'STATUS':
      return pick(['SUSPENDED', 'REINSTATED'] as const, row.raw, 'status');
  }
}

/**
 * Vendor onboarding progress tracker (T-878, F-145, D-402 to D-404). Owns no table: the state is derived on read from
 * `vendors.verificationStatus`, the document requests and the open drafts, and the timeline is the existing logs merged.
 */
@Injectable()
export class VendorOnboardingService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListVendorOnboardingQuery,
  ): Promise<VendorOnboardingPage> {
    const cte = trackerCte(caller, new Date());
    const like = query.q ? containsPattern(query.q) : null;
    const search = like
      ? Prisma.sql`WHERE ("name" ILIKE ${like} OR COALESCE("city", '') ILIKE ${like})`
      : Prisma.empty;
    const filtered = Prisma.sql`${cte}, filtered AS (SELECT * FROM tracker ${search})`;
    const stateFilter = query.state
      ? Prisma.sql`WHERE "state" = ${query.state}`
      : Prisma.empty;
    const skip = (query.page - 1) * query.pageSize;

    const [rows, countRows] = await this.prisma.$transaction(
      [
        this.prisma.$queryRaw<TrackerRow[]>(
          Prisma.sql`${filtered}
            SELECT * FROM filtered ${stateFilter}
            ORDER BY "startedAt" DESC, "id"
            LIMIT ${query.pageSize} OFFSET ${skip}`,
        ),
        this.prisma.$queryRaw<
          { state: VendorOnboardingState; count: number }[]
        >(
          Prisma.sql`${filtered}
            SELECT "state", COUNT(*)::int AS "count" FROM filtered GROUP BY "state"`,
        ),
      ],
      READ_TRANSACTION,
    );

    const counts = VENDOR_ONBOARDING_STATES.map((state) => ({
      state,
      count: countRows.find((c) => c.state === state)?.count ?? 0,
    }));
    const total = query.state
      ? (counts.find((c) => c.state === query.state)?.count ?? 0)
      : counts.reduce((sum, c) => sum + c.count, 0);

    return {
      items: rows.map((r): VendorOnboardingItem => ({
        ...r,
        startedAt: r.startedAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      counts,
    };
  }

  /** One vendor's progress. Archived vendors open too (the history stays readable); outside the scope is a 404. */
  async detail(
    caller: Caller,
    vendorId: string,
  ): Promise<VendorOnboardingDetail> {
    return this.prisma.$transaction(async (tx) => {
      const vendor = await tx.vendor.findFirst({
        where: { AND: [{ id: vendorId }, vendorScope(caller)] },
        select: {
          id: true,
          code: true,
          name: true,
          city: true,
          vendorType: true,
          status: true,
          archivedAt: true,
          createdAt: true,
          owner: { select: { name: true } },
          draft: { select: { createdAt: true } },
          verificationSteps: { select: { step: true, status: true } },
        },
      });
      if (!vendor) throw new NotFoundException(VENDOR_NOT_FOUND);

      const [stateRows, requestCounts, submitted] = await Promise.all([
        tx.$queryRaw<{ state: VendorOnboardingState }[]>(
          Prisma.sql`SELECT ${VENDOR_ONBOARDING_STATE_SQL} AS "state" FROM "vendors" v WHERE v."id" = ${vendorId}`,
        ),
        tx.vendorDocumentRequest.groupBy({
          by: ['status'],
          where: {
            vendorId,
            status: { in: ['REQUESTED', 'SUBMITTED', 'CORRECTION_NEEDED'] },
          },
          orderBy: { status: 'asc' },
          _count: { _all: true },
        }),
        tx.vendorVerificationEvent.findFirst({
          where: { vendorId, kind: 'SUBMITTED' },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
      ]);
      const state = stateRows[0]?.state;
      if (!state) throw new NotFoundException(VENDOR_NOT_FOUND);

      const decided =
        state === 'APPROVED' || state === 'REJECTED'
          ? await tx.vendorVerificationEvent.findFirst({
              where: { vendorId, kind: state },
              orderBy: { createdAt: 'desc' },
              select: { createdAt: true },
            })
          : null;
      const countOf = (
        status: 'REQUESTED' | 'SUBMITTED' | 'CORRECTION_NEEDED',
      ) => requestCounts.find((c) => c.status === status)?._count._all ?? 0;

      return {
        vendorId: vendor.id,
        code: vendor.code,
        name: vendor.name,
        city: vendor.city,
        vendorType: vendor.vendorType,
        state,
        ownerName: vendor.owner.name,
        vendorStatus: vendor.status,
        archived: vendor.archivedAt !== null,
        startedAt: (vendor.draft?.createdAt ?? vendor.createdAt).toISOString(),
        submittedAt: (submitted?.createdAt ?? vendor.createdAt).toISOString(),
        decidedAt: decided?.createdAt.toISOString() ?? null,
        steps: VENDOR_VERIFICATION_STEPS.map((step) => ({
          step,
          status:
            vendor.verificationSteps.find((s) => s.step === step)?.status ??
            'PENDING',
        })),
        openRequests: {
          requested: countOf('REQUESTED'),
          submitted: countOf('SUBMITTED'),
          correctionNeeded: countOf('CORRECTION_NEEDED'),
        },
      };
    }, READ_TRANSACTION);
  }

  /**
   * The vendor's timeline, newest first: the draft that started it, the review log, the document request log and the
   * suspend and reinstate log, as one paged union. Rows with the same time sort by `rank`, the order the steps of one
   * action are written (a review's start before its step decisions), then by source and id, so a page never reshuffles. The vendor is checked against `vendorScope` first (404 outside).
   */
  async timeline(
    caller: Caller,
    vendorId: string,
    query: VendorOnboardingTimelineQuery,
  ): Promise<VendorOnboardingEventPage> {
    const skip = (query.page - 1) * query.pageSize;
    const events = Prisma.sql`
      SELECT 'DRAFT'::text AS "source", d."id", d."createdAt" AS "at", 'STARTED'::text AS "raw",
        NULL::text AS "subject", NULL::text AS "note", d."ownerId" AS "actorId", 0 AS "rank"
      FROM "vendor_onboarding_drafts" d WHERE d."vendorId" = ${vendorId}
      UNION ALL
      SELECT 'REVIEW', e."id", e."createdAt", e."kind"::text, e."step"::text, e."reason", e."actorId",
        CASE e."kind"::text WHEN 'SUBMITTED' THEN 1 WHEN 'STARTED' THEN 2
          WHEN 'STEP_VERIFIED' THEN 3 WHEN 'STEP_FAILED' THEN 3 ELSE 4 END
      FROM "vendor_verification_events" e WHERE e."vendorId" = ${vendorId}
      UNION ALL
      SELECT 'DOCUMENT', e."id", e."createdAt", e."kind"::text, r."label", e."comment", e."actorId",
        CASE e."kind"::text WHEN 'REQUESTED' THEN 1 WHEN 'SUBMITTED' THEN 2 WHEN 'RESUBMITTED' THEN 2
          WHEN 'COMMENTED' THEN 3 WHEN 'CORRECTION_REQUESTED' THEN 4 ELSE 5 END
      FROM "vendor_document_request_events" e
      JOIN "vendor_document_requests" r ON r."id" = e."requestId"
      WHERE e."vendorId" = ${vendorId}
      UNION ALL
      SELECT 'STATUS', c."id", c."createdAt",
        CASE WHEN c."toStatus"::text = 'SUSPENDED' THEN 'SUSPENDED' ELSE 'REINSTATED' END,
        NULL, c."reason", c."changedById", 1
      FROM "vendor_status_changes" c
      WHERE c."vendorId" = ${vendorId}
        AND 'SUSPENDED' IN (c."fromStatus"::text, c."toStatus"::text)`;

    const [rows, totals] = await this.prisma.$transaction(async (tx) => {
      const found = await tx.vendor.findFirst({
        where: { AND: [{ id: vendorId }, vendorScope(caller)] },
        select: { id: true },
      });
      if (!found) throw new NotFoundException(VENDOR_NOT_FOUND);
      return Promise.all([
        tx.$queryRaw<TimelineRow[]>(
          Prisma.sql`SELECT t."source", t."id", t."at", t."raw", t."subject", t."note", a."name" AS "actorName"
              FROM (${events}) t
              LEFT JOIN "users" a ON a."id" = t."actorId"
              ORDER BY t."at" DESC, t."rank" DESC, t."source", t."id"
              LIMIT ${query.pageSize} OFFSET ${skip}`,
        ),
        tx.$queryRaw<{ total: number }[]>(
          Prisma.sql`SELECT COUNT(*)::int AS "total" FROM (${events}) t`,
        ),
      ]);
    }, READ_TRANSACTION);

    return {
      items: rows.map((r) => ({
        id: r.id,
        source: r.source,
        kind: timelineKind(r),
        at: r.at.toISOString(),
        subject: stepLabelOrText(r),
        note: r.note,
        actorName: r.actorName,
      })),
      total: totals[0]?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}

/** A review row's subject is a step code; show its label. A document row's subject is already the request's label. */
function stepLabelOrText(row: TimelineRow): string | null {
  if (row.source !== 'REVIEW' || row.subject === null) return row.subject;
  const step: VendorVerificationStep | undefined =
    VENDOR_VERIFICATION_STEPS.find((s) => s === row.subject);
  return step ? VENDOR_VERIFICATION_STEP_LABEL[step] : row.subject;
}
