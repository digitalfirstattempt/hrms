import {
  ALERT_ITEMS_MAX,
  ALERTS,
  alertsForRole,
  clientAlertHref,
  type AlertKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  clientEscalationScope,
  clientScope,
  dailyFeedbackScope,
  interviewTotalsScope,
  vendorPayoutScope,
} from '../common/data-scope.js';
import { countContractsToRenew } from '../clients/contract-worklist.js';
import { readyToPropose } from '../clients/client-rate-escalations.service.js';
import { decidablePendingRevision } from '../clients/fee-revisions.js';
import { addDays, fromDbDate, sentenceDay } from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { pendingInterviewWhere } from '../common/interview-outcome.js';
import { fundingShortages } from '../payroll-funding/funding-alert.js';
import { liabilityToRecordWhere } from '../vendor-payouts/payout-liability.js';
import { joiningsTotalsReach } from '../joinings/joinings-reach.js';
import { joiningsWhere } from '../joinings/joinings.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { billableTotal } from '../invoices/billable-page.js';
import { billingDueTotal } from '../invoices/billing-due-page.js';
import type {
  DashboardAlert,
  DashboardAlertItem,
} from './dto/dashboard.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Db = Prisma.TransactionClient;

/** What an alert counts against: the moment of the request and today's India day (`YYYY-MM-DD`). */
export type AlertContext = {
  now: Date;
  today: string;
  /** The Owner's `clients.contractAlertDays` window (T-791), which the renewal alert counts within. */
  contractAlertDays: number;
  /** The Owner's `payroll.fundingPayoutDay` and `payroll.fundingAlertDays` (T-1162), which the funding alert counts within. */
  fundingPayoutDay: number;
  fundingAlertDays: number;
};

/**
 * One count per alert kind (T-779, F-011). `Record<AlertKind, ...>` makes a kind added to `@fa/shared`
 * fail to compile until it has its count here. Each count is the filter of the page the alert links
 * to (`ALERTS[kind].href`) composed with the caller's data scope, so the number equals that list's total.
 */
const COUNTS: Record<
  AlertKind,
  (db: Db, user: Caller, ctx: AlertContext) => Promise<number>
> = {
  // The billable list behind `/invoices?new=1`, which the Raise invoice sheet reads.
  INVOICES_TO_RAISE: (db, user, ctx) => billableTotal(db, user, ctx),

  // `GET /invoices/billing-due?status=DUE`: placements whose maturity day is today or past (T-802).
  BILLING_DUE: (db, user, ctx) => billingDueTotal(db, user, ctx),

  // `GET /feedback?status=PENDING`.
  FEEDBACK_TO_REVIEW: (db, user) =>
    db.dailyFeedback.count({
      where: { AND: [dailyFeedbackScope(user), { reviewedAt: null }] },
    }),

  // `GET /joinings` for tomorrow's India day.
  JOININGS_TOMORROW: (db, user, ctx) => {
    const tomorrow = addDays(ctx.today, 1);
    return db.joining.count({
      where: joiningsWhere(
        user,
        { from: tomorrow, to: tomorrow },
        joiningsTotalsReach(user),
      ),
    });
  },

  // `GET /interviews?when=PAST&status=PENDING`: the time has passed and nobody has marked the round (T-2507).
  INTERVIEWS_TO_UPDATE: (db, user, ctx) =>
    db.interview.count({
      where: {
        AND: [
          interviewTotalsScope(user),
          { submission: LIVE_SUBMISSION },
          pendingInterviewWhere(ctx.now),
        ],
      },
    }),

  // `GET /vendor-payouts?status=DUE`.
  VENDOR_PAYOUTS_DUE: (db, user) =>
    db.vendorPayout.count({
      where: { AND: [vendorPayoutScope(user), { status: 'DUE' }] },
    }),

  // `GET /vendor-payouts?liabilityToRecord=true`: a drop inside the replacement period with no liability on the payout (T-1081).
  VENDOR_LIABILITIES_TO_RECORD: (db, user) =>
    db.vendorPayout.count({
      where: {
        AND: [
          vendorPayoutScope(user),
          liabilityToRecordWhere(db.vendorPayout.fields),
        ],
      },
    }),

  // `GET /client-escalations?status=OPEN`: open ones of clients that are not archived.
  CLIENT_ESCALATIONS_OPEN: (db, user) =>
    db.clientEscalation.count({ where: openEscalations(user) }),

  // `GET /agreement-renewals` (view OPEN): the contracts ending within the window or ended, with no decision (T-908, T-2507).
  AGREEMENT_RENEWALS_OPEN: (db, user, ctx) =>
    countContractsToRenew(db, user, {
      today: ctx.today,
      alertDays: ctx.contractAlertDays,
    }),

  // `GET /rate-escalations?due=true`: active schedules whose revision may be proposed now (T-908).
  RATE_ESCALATIONS_DUE: (db, user, ctx) =>
    db.clientRateEscalation.count({
      where: {
        AND: [
          { client: clientScope(user) },
          { client: { archivedAt: null } },
          readyToPropose(ctx.today),
        ],
      },
    }),

  // The funding report's clients with a shortage no promise covers, for months whose payout day is near (T-1162).
  FUNDING_SHORTAGES: async (db, user, ctx) =>
    (await fundingFor(db, user, ctx)).total,

  // The PENDING fee revisions the caller may decide, on the clients in their scope (T-1370).
  FEE_REVISIONS_PENDING: (db, user) =>
    db.clientFeeRevision.count({ where: pendingFeeRevisions(user) }),

  // Live policies whose current version the caller has not ticked. Prisma cannot compare a row's
  // version with a related row's, so this is one SQL count.
  POLICIES_TO_READ: async (db, user) => {
    const [row] = await db.$queryRaw<{ total: number }[]>`
      SELECT COUNT(*)::int AS "total" FROM "policies" p
      WHERE p."archivedAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "policy_acknowledgements" a
          WHERE a."policyId" = p."id" AND a."userId" = ${user.id} AND a."version" = p."version"
        )`;
    return row?.total ?? 0;
  },
};

/** The funding alert's count and first rows, computed once per request (the transaction client) and shared by COUNTS and ITEMS. */
const fundingByRequest = new WeakMap<Db, ReturnType<typeof fundingShortages>>();
function fundingFor(db: Db, user: Caller, ctx: AlertContext) {
  let found = fundingByRequest.get(db);
  if (!found) {
    found = fundingShortages(db, user, fundingContext(ctx), ALERT_ITEMS_MAX);
    fundingByRequest.set(db, found);
  }
  return found;
}

function fundingContext(ctx: AlertContext) {
  return {
    today: ctx.today,
    payoutDay: ctx.fundingPayoutDay,
    alertDays: ctx.fundingAlertDays,
  };
}

/** The open escalations the Clients page lists: in the caller's scope, on a client that is not archived. */
function openEscalations(user: Caller): Prisma.ClientEscalationWhereInput {
  return {
    AND: [
      clientEscalationScope(user),
      { client: { archivedAt: null } },
      { status: 'OPEN' },
    ],
  };
}

/**
 * The PENDING fee revisions the caller may decide (T-1370, D-480): on a client in their `clientScope` that is
 * not archived (the Owner all, a Manager the clients they run) and decidable by them (`decidablePendingRevision`,
 * shared with `GET /clients?feeRevision=PENDING`, T-1380). The Clients page lists them.
 */
function pendingFeeRevisions(user: Caller): Prisma.ClientFeeRevisionWhereInput {
  return {
    AND: [
      { client: clientScope(user) },
      { client: { archivedAt: null } },
      decidablePendingRevision(user),
    ],
  };
}

/**
 * The newest few things behind an alert, for the kinds that list them (T-785b). A kind not here sends
 * no `items`. Same filter and scope as its count, newest first.
 */
const ITEMS: Partial<
  Record<
    AlertKind,
    (db: Db, user: Caller, ctx: AlertContext) => Promise<DashboardAlertItem[]>
  >
> = {
  // No amount on the dashboard: the line names the payout day and opens the month's short clients.
  FUNDING_SHORTAGES: async (db, user, ctx) => {
    const { items } = await fundingFor(db, user, ctx);
    return items.map((row) => ({
      id: `${row.clientId}:${row.month}`,
      label: row.clientName,
      detail: `Payout ${sentenceDay(row.payoutOn)}`,
      href: `/cost-sheet/funding?month=${row.month}&short=1`,
    }));
  },
  CLIENT_ESCALATIONS_OPEN: async (db, user) => {
    const rows = await db.clientEscalation.findMany({
      where: openEscalations(user),
      select: {
        id: true,
        note: true,
        client: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: ALERT_ITEMS_MAX,
    });
    return rows.map((row) => ({
      id: row.id,
      label: row.client.name,
      detail: row.note,
      href: clientAlertHref(row.client.id),
    }));
  },
  FEE_REVISIONS_PENDING: async (db, user) => {
    const rows = await db.clientFeeRevision.findMany({
      where: pendingFeeRevisions(user),
      select: {
        id: true,
        effectiveFrom: true,
        client: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: ALERT_ITEMS_MAX,
    });
    // The line names the day, never a rate: the dashboard is not a place for fee terms.
    return rows.map((row) => ({
      id: row.id,
      label: row.client.name,
      detail: `Fee change from ${sentenceDay(fromDbDate(row.effectiveFrom))}`,
      href: clientAlertHref(row.client.id),
    }));
  },
};

/** The alerts the caller's role sees, with their counts, in `ALERT_KINDS` order. */
export async function dashboardAlerts(
  db: Db,
  user: Caller,
  ctx: AlertContext,
  mayView: (slug: string) => boolean,
): Promise<DashboardAlert[]> {
  const alerts: DashboardAlert[] = [];
  for (const kind of alertsForRole(user.role)) {
    const { label, href, slug } = ALERTS[kind];
    // An alert opens a page: one the Owner switched off for the caller has none (T-2508).
    if (!mayView(slug)) continue;
    const count = await COUNTS[kind](db, user, ctx);
    const items = count > 0 ? await ITEMS[kind]?.(db, user, ctx) : undefined;
    alerts.push({ kind, label, href, count, ...(items && { items }) });
  }
  return alerts;
}
