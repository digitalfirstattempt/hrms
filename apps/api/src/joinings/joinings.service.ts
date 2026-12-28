import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  canSeeAllJoiningPayouts,
  canSeeReplacementDays,
  JOINING_DOCUMENT_TYPES,
  joiningStatusOf,
  RECRUITING_ROLES,
  VENDOR_PAYOUT_READ_ROLES,
  type JoiningStatus,
  type Role,
  type Stage,
  type VendorPayoutStatus,
  type ClientFeeModel,
  type CommercialTerms,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import {
  billableJoiningScope,
  incentiveScope,
  joiningWorkScope,
  vendorPayoutScope,
} from '../common/data-scope.js';
import {
  ONBOARDING_CLIENT,
  confirmsJoined,
  decidesOnboarding,
  decidesStage,
} from '../clients/onboarding-owner.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { weekStartOf } from '../dashboard/periods.js';
import {
  LIVE_SUBMISSION,
  SUBMISSION_BRIEF_SELECT,
  submissionSearch,
} from '../common/live-submission.js';
import {
  BILLED_FEE_LINE,
  BILLED_JOINING,
  IN_FORCE_INVOICE_LINE,
} from '../common/in-force-invoice-line.js';
import {
  EVER_JOINED_SUBMISSION,
  JOINED_JOINING,
} from '../common/joined-joining.js';
import {
  expectedIncentivesOf,
  expectedMoneyOf,
} from '../incentives/incentive-expected.js';
import { invoicedLine } from '../incentives/incentive-price.js';
import { slabJoiningIds } from '../incentives/slab-membership.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import {
  expectedAmount,
  JOINING_FEE_SELECT,
  joiningFeeInput,
  REQUIREMENT_FEE_SELECT,
} from '../invoices/expected-invoice.js';
import { overrideApproved } from '../invoices/rate-snapshot.js';
import {
  NOT_PER_SELECTION,
  requirementFee,
  SELECTION_BILLABLE,
  SELECTION_BILLABLE_SELECT,
  selectionBillable,
} from '../invoices/selection-fee.js';
import type { JoiningCountsQuery } from './dto/joining-counts.query.js';
import type { JoiningCountsResponse } from './dto/joining-counts.response.js';
import type { JoiningPayoutsResponse } from './dto/joining-payouts.response.js';
import {
  JOINING_INCENTIVES_MAX,
  LIVE_INCENTIVE_STATUSES,
  shapeJoiningAmounts,
  shapePayouts,
  type FeePiece,
} from './joining-payouts.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import { maturesOn } from '../invoices/maturity.js';
import { clauseRefusal } from '../replacement-cases/replacement-window.js';
import {
  moveDuePayout,
  reflagDropInPeriod,
} from '../vendor-payouts/payout-sync.js';
import type { CreateJoiningDto } from './dto/create-joining.dto.js';
import type {
  JoiningAmounts,
  JoiningBillingDaysResponse,
  JoiningChangePage,
  JoiningPage,
  JoiningPayoutHold,
  JoiningResponse,
} from './dto/joining.response.js';
import type { ListJoiningsQuery } from './dto/list-joinings.query.js';
import type { SetBillingDaysDto } from './dto/set-billing-days.dto.js';
import type { UpdateJoiningDto } from './dto/update-joining.dto.js';
import {
  latestPostInterviewChanges,
  latestStageMoves,
  lineupDateOf,
} from '../submissions/post-interview-status.js';
import { joiningsReach, linkedJoiningsShown } from './joinings-reach.js';
import {
  REPLACEMENT_FOR,
  replacementDaysOf,
  replacementForOf,
} from './replacement-terms.js';
import { lockDropCases } from '../common/seat-chain.js';
import { onDropAfterJoining } from '../replacement-cases/drop-after-joining.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'reportsToId'>;

/**
 * The joinings whose payouts the caller may read (T-2366, D-22366): `joiningsReach`, except that Accounts read through
 * the finance view (`billableJoiningScope`), because `joiningScope` gives Accounts no joining (as `setBillingDays`).
 */
export function payoutJoiningReach(caller: Caller): Prisma.JoiningWhereInput {
  return caller.role === 'ACCOUNTS'
    ? billableJoiningScope(caller)
    : joiningsReach(caller);
}

/**
 * The incentives of a visible joining the caller reads on its payouts (T-2366, D-22366). A Manager reaches a joining
 * only as the client's Manager (`joiningScope`), and the client's Manager sees every payout on it, so their rows are
 * the agency's on that joining, not only those of their `peopleScope`. Other roles keep `incentiveScope` (a Recruiter
 * their own, a TL their team's, Accounts the approved and paid ones).
 */
export function payoutIncentiveScope(
  caller: Caller,
): Prisma.IncentiveWhereInput {
  return caller.role === 'MANAGER'
    ? { recipient: inAgency(caller) }
    : incentiveScope(caller);
}

/**
 * The vendor payout of a visible joining the caller reads on its payouts (T-2366, D-22366): the client's Manager sees it
 * whichever Manager owns the vendor; other roles keep `vendorPayoutScope`.
 */
export function payoutVendorScope(
  caller: Caller,
): Prisma.VendorPayoutWhereInput {
  return caller.role === 'MANAGER'
    ? { vendor: inAgency(caller) }
    : vendorPayoutScope(caller);
}

/** The one billable rule lives next to its SQL twin (T-2523); Lineups and the totals read it from here. */
export { BILLABLE_JOINING };

/**
 * A joining whose client fee is in the filter totals (T-2508, D-22508a): the selection rule for a client billed per
 * selection, `BILLABLE_JOINING` for any other. `billable` on a joinings row reads it, so a fee the total leaves out
 * carries the hint. The totals decide the same in memory (`joiningMoneyTotal`).
 */
export const FEE_BILLABLE_JOINING: Prisma.JoiningWhereInput = {
  OR: [
    { AND: [{ submission: NOT_PER_SELECTION }, BILLABLE_JOINING] },
    { submission: SELECTION_BILLABLE },
  ],
};

/**
 * The joinings the money totals read (T-2507): `BILLABLE_JOINING`, whose payouts count and whose fee counts for a client
 * billed per joining, and the billable selections of the clients billed per selection (`SELECTION_BILLABLE`), one of
 * which may not have joined yet. `AND` it next to the caller's scope.
 */
export const TOTALLED_JOINING: Prisma.JoiningWhereInput = {
  OR: [BILLABLE_JOINING, { submission: SELECTION_BILLABLE }],
};

/**
 * A dropped joining whose seat a linked replacement filled (T-2533, D-22533): its restored vendor payout and incentive are
 * the seat's (D-1796), so the payout totals count them even when its fee is not owed any more.
 */
export const REPLACED_JOINING: Prisma.JoiningWhereInput = {
  droppedOn: { not: null },
  submission: { AND: [LIVE_SUBMISSION, { stage: 'DROPPED' }] },
  replacementCases: { some: { status: 'FULFILLED' } },
};

/**
 * The client fee of one joining (T-2464, T-2505a, T-2507), whose client's fee and terms in force are already applied. A
 * billed joining keeps the fee on its invoice line (T-2522, D-22522): a later fee or CTC change never moves it. Else a
 * client billed per selection pays the selection invoice's own price (`requirementFee`), as on Lineups, any other client
 * what the raise prices.
 */
function joiningClientFee(
  row: Prisma.JoiningGetPayload<{ select: typeof PAYOUT_FEE_SELECT }>,
  terms: CommercialTerms | null,
): Pick<FeePiece, 'amountPaise' | 'basis' | 'missing'> {
  const { requirement } = row.submission;
  const line = invoicedLine(row);
  if (line) {
    return { amountPaise: line.feePaise, basis: 'INVOICE', missing: null };
  }
  if (requirement.client.feeModel !== 'PER_SELECTION') {
    return expectedAmount(joiningFeeInput(row, terms));
  }
  const amountPaise = requirementFee(requirement);
  if (amountPaise === null) return { amountPaise, basis: null, missing: null };
  const own = overrideApproved(requirement) && requirement.feePaise !== null;
  return { amountPaise, basis: own ? 'JD_FLAT' : 'CLIENT', missing: null };
}

/**
 * The payout reads of these joinings (T-2464; shared by the page amounts and the filter totals, T-2484): the latest
 * vendor payout not cancelled per joining (`payoutVendorScope`) and the sum of the live incentives per joining
 * (`payoutIncentiveScope`). Two reads bounded by `ids`, which must come from rows the caller already read in scope.
 * A joining with no live incentive is missing from `incentives`.
 */
async function payoutReads(
  prisma: PrismaService,
  caller: Caller,
  ids: readonly string[],
): Promise<{
  vendorPayouts: Map<string, { amountPaise: number; adjustmentPaise: number }>;
  incentives: Map<string, number>;
}> {
  const [vendorPayouts, incentives] = await Promise.all([
    prisma.vendorPayout.findMany({
      where: {
        AND: [
          { joiningId: { in: [...ids] } },
          { status: { not: 'CANCELLED' } },
          payoutVendorScope(caller),
        ],
      },
      distinct: ['joiningId'],
      orderBy: [{ joiningId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: { joiningId: true, amountPaise: true, adjustmentPaise: true },
    }),
    prisma.incentive.groupBy({
      by: ['joiningId'],
      where: {
        AND: [
          { joiningId: { in: [...ids] } },
          { status: { in: [...LIVE_INCENTIVE_STATUSES] } },
          payoutIncentiveScope(caller),
        ],
      },
      _sum: { amountPaise: true },
    }),
  ]);
  return {
    vendorPayouts: new Map(vendorPayouts.map((p) => [p.joiningId, p])),
    incentives: new Map(
      incentives.flatMap((i) =>
        i.joiningId === null
          ? []
          : [[i.joiningId, i._sum.amountPaise ?? 0] as const],
      ),
    ),
  };
}

/** A joining's money without what is only expected (T-2514): `JoiningsService.amounts` adds that. */
export type RaisedAmounts = ReturnType<typeof shapeJoiningAmounts>;

/**
 * The money of a page of joinings (T-2464, D-22464a; also the Lineups page, T-2471), for `canSeeAllJoiningPayouts`
 * only (null otherwise, so the key is left out). Three reads bounded by the page ids, never one per row: the fee
 * columns, the latest vendor payout not cancelled (`payoutVendorScope`) and the sum of the live incentives
 * (`payoutIncentiveScope`); the client terms in force today are read once per distinct client. The ids must come from
 * rows the caller already read in scope.
 */
export async function joiningAmountsOf(
  prisma: PrismaService,
  revisions: FeeRevisionsService,
  caller: Caller,
  ids: readonly string[],
  defaultDueDays: number,
): Promise<Map<string, RaisedAmounts> | null> {
  if (!canSeeAllJoiningPayouts(caller.role)) return null;
  if (ids.length === 0) return new Map();
  const [feeRows, { vendorPayouts, incentives }] = await Promise.all([
    prisma.joining.findMany({
      where: { id: { in: [...ids] } },
      select: AMOUNTS_FEE_SELECT,
    }),
    payoutReads(prisma, caller, ids),
  ]);
  const terms = await revisions.applyInForce(
    feeRows.map((row) => row.submission.requirement.client),
    indiaDay(new Date()),
  );
  return new Map(
    feeRows.map((row) => {
      const { client } = row.submission.requirement;
      const term = terms.get(client.id) ?? null;
      const input = joiningFeeInput(row, term);
      return [
        row.id,
        shapeJoiningAmounts({
          clientFeePaise: joiningClientFee(row, term).amountPaise,
          paymentTermsDays: input.paymentTermsDays,
          clientCreditDays: client.creditDays,
          defaultDueDays,
          vendorPayout: vendorPayouts.get(row.id) ?? null,
          // No live row is null, never a payout of 0 (T-2514).
          incentivePaise: incentives.get(row.id) ?? null,
        }),
      ];
    }),
  );
}

/**
 * The ids of these joinings that are billable (`BILLABLE_JOINING`, T-2484): one read bounded by `ids`, which must come
 * from rows the caller already read in scope. Lineups flags a non-billable row's client fee "Not billable"; Joinings does
 * the same with `FEE_BILLABLE_JOINING` as the `rule`.
 */
export async function billableJoiningIds(
  prisma: PrismaService,
  ids: readonly string[],
  rule: Prisma.JoiningWhereInput = BILLABLE_JOINING,
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.joining.findMany({
    where: { AND: [{ id: { in: [...ids] } }, rule] },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

/**
 * The most joinings `joiningMoneyTotal` prices in one total (T-2480, D-22480). Exact pricing (fee snapshots, slabs, the
 * terms in force) cannot run inside a SQL SUM, so the total is one bounded read; a wider filter gets no total.
 */
export const FEE_TOTAL_CAP = 2_000;

/**
 * The filter totals of Lineups and Joinings, in paise (T-2484, D-22484), or `capped` with no sums when more than
 * `FEE_TOTAL_CAP` billable joinings match.
 */
export type MoneyTotal =
  | {
      clientFeePaise: number;
      vendorPayoutPaise: number;
      recruiterPayoutPaise: number;
      capped: false;
    }
  | {
      clientFeePaise: null;
      vendorPayoutPaise: null;
      recruiterPayoutPaise: null;
      capped: true;
    };

const CAPPED_TOTAL: MoneyTotal = {
  clientFeePaise: null,
  vendorPayoutPaise: null,
  recruiterPayoutPaise: null,
  capped: true,
};

/**
 * The money totals of every billable joining matching `where` (T-2471 and T-2480: the Lineups total; T-2484: billable
 * only, plus the vendor payout and recruiter payout, also on Joinings), for `canSeeAllJoiningPayouts` only (null
 * otherwise). Only `BILLABLE_JOINING` rows count, so a Zero or Pro rata client's drop inside the replacement period and
 * a joining not joined yet add nothing. The payouts also count a dropped joining whose seat was filled (`REPLACED_JOINING`,
 * T-2533): the replacement carries the seat's fee, and the dropped one its payouts. The fee of a client billed per selection follows its own rule instead (`selectionBillable`, T-2505a,
 * T-2507), as billing and Lineups do: Selected and Joined count, any drop does not. The fee is priced as `joiningAmountsOf` prices one row; the vendor payout is the latest not cancelled
 * per joining and the recruiter payout the live incentives, each in the caller's payout scope. One read of at most
 * `FEE_TOTAL_CAP + 1` joinings (T-2480): over the cap it answers `capped` with no sums, never a partial one; the payout
 * reads are bounded by the ids read. Each client's terms are read once. A fee that cannot be priced adds nothing.
 */
export async function joiningMoneyTotal(
  prisma: PrismaService,
  revisions: FeeRevisionsService,
  caller: Caller,
  where: Prisma.JoiningWhereInput,
): Promise<MoneyTotal | null> {
  if (!canSeeAllJoiningPayouts(caller.role)) return null;
  const page = { orderBy: { id: 'asc' }, take: FEE_TOTAL_CAP + 1 } as const;
  const [rows, replaced] = await Promise.all([
    prisma.joining.findMany({
      where: { AND: [where, TOTALLED_JOINING] },
      select: TOTAL_FEE_SELECT,
      ...page,
    }),
    prisma.joining.findMany({
      where: { AND: [where, REPLACED_JOINING] },
      select: { id: true },
      ...page,
    }),
  ]);
  // A Full client's billed drop that was replaced is in both reads; it counts once.
  const ids = [...new Set([...rows, ...replaced].map((row) => row.id))];
  if (ids.length > FEE_TOTAL_CAP) return CAPPED_TOTAL;
  if (ids.length === 0) {
    return {
      clientFeePaise: 0,
      vendorPayoutPaise: 0,
      recruiterPayoutPaise: 0,
      capped: false,
    };
  }
  // `applyInForce` sets each row's client fee in force today, like `joiningAmountsOf`.
  const [terms, { vendorPayouts, incentives }] = await Promise.all([
    revisions.applyInForce(
      rows.map((row) => row.submission.requirement.client),
      indiaDay(new Date()),
    ),
    payoutReads(prisma, caller, ids),
  ]);
  let clientFeePaise = 0;
  for (const row of rows) {
    const { client } = row.submission.requirement;
    if (
      client.feeModel === 'PER_SELECTION' &&
      !selectionBillable(row.submission)
    ) {
      continue;
    }
    clientFeePaise +=
      joiningClientFee(row, terms.get(client.id) ?? null).amountPaise ?? 0;
  }
  let vendorPayoutPaise = 0;
  for (const p of vendorPayouts.values()) {
    vendorPayoutPaise += p.amountPaise + p.adjustmentPaise;
  }
  let recruiterPayoutPaise = 0;
  for (const sum of incentives.values()) recruiterPayoutPaise += sum;
  return {
    clientFeePaise,
    vendorPayoutPaise,
    recruiterPayoutPaise,
    capped: false,
  };
}

/**
 * The page keys of a money total (T-2484): none when the caller may not see it (null), only `moneyTotalCapped: true`
 * over the cap (never a partial sum), else the three sums and `moneyTotalCapped: false`.
 */
export function moneyTotalFields(total: MoneyTotal | null): {
  clientFeeTotalPaise?: number;
  vendorPayoutTotalPaise?: number;
  recruiterPayoutTotalPaise?: number;
  moneyTotalCapped?: boolean;
} {
  if (total === null) return {};
  if (total.capped) return { moneyTotalCapped: true };
  return {
    clientFeeTotalPaise: total.clientFeePaise,
    vendorPayoutTotalPaise: total.vendorPayoutPaise,
    recruiterPayoutTotalPaise: total.recruiterPayoutPaise,
    moneyTotalCapped: false,
  };
}

const NOT_FOUND = 'This joining was not found.';
export const NOT_SELECTED =
  'Only a selected candidate can be given a joining date.';
export const ALREADY_SCHEDULED =
  'This candidate already has a joining date. Change it instead.';
export const LAST_DAY_AFTER_JOINING =
  'The last working day cannot be after the joining date.';
export const SAME_DATE = 'This is already the joining date.';
export const ACTIVE_NOT_JOINED =
  'Mark the candidate Joined before you mark them active.';
export const ACTIVE_BEFORE_JOINING =
  'The active date cannot be before the joining date.';
export const DROP_DATE_NOT_DROPPED =
  'Only a dropped candidate has a drop date. Move them to Dropped first.';
export const DROP_DATE_NOT_CLEARED =
  'A dropped candidate keeps a drop date. Enter the day they dropped.';
export const STATUS_DAY_IN_FUTURE = 'This date cannot be in the future.';
export const NOT_REMARK_WRITER =
  "Only the onboarding owner, the client's Manager or the Owner can write the final remark.";
export const CHANGED_MEANWHILE =
  'Someone else just changed this joining date. Refresh to see it.';

export const SAME_BILLING_DAYS = 'These are already the billing days.';
export const BILLING_DAYS_ON_CLIENT =
  'This client is billed per selection. Its billing days are set on the client.';
export const CHANGED_MEANWHILE_BILLING =
  'Someone else just changed these billing days, or the placement was invoiced. Refresh to see it.';
export const ALREADY_BILLED =
  'This placement is already on an invoice. Void the invoice to change its billing days.';

const PERSON = { select: { id: true, name: true } } as const;

export { IN_FORCE_INVOICE_LINE };

/**
 * The joining columns its client fee comes from (T-2366): the raise's `JOINING_SELECT` fee part and the billed line's fee
 * (T-2522), nothing more.
 */
export const PAYOUT_FEE_SELECT = {
  ...JOINING_FEE_SELECT,
  invoiceLines: BILLED_FEE_LINE,
  submission: {
    select: {
      invoiceLines: BILLED_FEE_LINE,
      requirement: {
        select: {
          ...REQUIREMENT_FEE_SELECT,
          client: {
            select: {
              id: true,
              feeModel: true,
              feePaise: true,
              serviceType: true,
              sourcingFeePaise: true,
              sourcingFeeBasisPoints: true,
              sourcingFeeCtcBasis: true,
              feeCtcBasis: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

/**
 * The joining columns the list amounts read (T-2464, D-22464a): the payout fee columns, the id, and the client's credit
 * days for the payment terms (`creditDaysFor`). Read for `canSeeAllJoiningPayouts`.
 */
export const AMOUNTS_FEE_SELECT = {
  id: true,
  ...JOINING_FEE_SELECT,
  invoiceLines: BILLED_FEE_LINE,
  submission: {
    select: {
      invoiceLines: BILLED_FEE_LINE,
      requirement: {
        select: {
          ...REQUIREMENT_FEE_SELECT,
          client: {
            select: {
              ...PAYOUT_FEE_SELECT.submission.select.requirement.select.client
                .select,
              creditDays: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

/** The columns the money totals read (T-2507): the amounts' columns, and the ones `selectionBillable` reads. */
export const TOTAL_FEE_SELECT = {
  ...AMOUNTS_FEE_SELECT,
  submission: {
    select: {
      ...SELECTION_BILLABLE_SELECT,
      ...AMOUNTS_FEE_SELECT.submission.select,
    },
  },
} satisfies Prisma.JoiningSelect;

/** An incentive of the joining as the payout summary shows it (T-2366). */
export const PAYOUT_INCENTIVE_SELECT = {
  id: true,
  status: true,
  amountPaise: true,
  dueOn: true,
  ruleName: true,
  recipient: PERSON,
  heldAt: true,
} satisfies Prisma.IncentiveSelect;

/** The joining's vendor payout as the payout summary shows it (T-2366). */
export const PAYOUT_VENDOR_SELECT = {
  id: true,
  status: true,
  amountPaise: true,
  adjustmentPaise: true,
  paidPaise: true,
  dueOn: true,
  vendor: PERSON,
} satisfies Prisma.VendorPayoutSelect;

/** The one in-force invoice line that bills a placement, on its joining or its submission (T-2464, T-2508). */
const BILLED_LINE = {
  where: IN_FORCE_INVOICE_LINE,
  select: { invoice: { select: { id: true, number: true, status: true } } },
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/**
 * What this caller may read about a joining (T-2361): the replacement days, live and snapshot, only for
 * `canSeeReplacementDays` (T-1746), like `requirementSelect`. Not selected means the response says null.
 */
export function joiningSelect(caller: Pick<Caller, 'role'>) {
  const days = canSeeReplacementDays(caller.role);
  const contact = seesJoinerContact(caller.role);
  return {
    id: true,
    joiningDate: true,
    /** The client's employee ID for the joiner (T-2361). */
    employeeCode: true,
    /** The rate snapshot taken at Joined: its replacement days are the replacement period (T-2361). Never returned. */
    rateSnapshotAt: true,
    rateReplacementDays: days,
    annualCtcPaise: true,
    monthlyTakeHomePaise: true,
    lastWorkingDay: true,
    activeSince: true,
    droppedOn: true,
    billingDays: true,
    /** The in-force invoice line, if any (T-2464): one row, its invoice only; the submission's below for a selection invoice. */
    invoiceLines: BILLED_LINE,
    /** The dropped placement this joining replaces (T-2464): its id and candidate's name. */
    replacementFor: REPLACEMENT_FOR,
    submission: {
      select: {
        ...SUBMISSION_BRIEF_SELECT,
        /** For the row's Date (`lineupDateOf`, T-2515): never returned. */
        postInterviewStatus: true,
        /** The in-force line of an invoice billed per selection (T-2508): it names the submission, not the joining. */
        invoiceLines: BILLED_LINE,
        /** The brief's requirement, plus who decides the outcome at its client (T-2240, D-22240): never returned. */
        requirement: {
          select: {
            ...SUBMISSION_BRIEF_SELECT.requirement.select,
            /** The live JD commercial, read for the replacement period before the Joined snapshot (T-2361): never returned. */
            approvalStatus: true,
            replacementDays: days,
            client: {
              select: {
                ...SUBMISSION_BRIEF_SELECT.requirement.select.client.select,
                ...ONBOARDING_CLIENT,
                /** From when a selection may be invoiced (`invoiceableFrom`, T-2515): never returned. */
                feeModel: true,
                billingDays: true,
              },
            },
          },
        },
        /** Why it dropped (T-882), shown as the drop reason on the joining (T-2061). */
        rejectionReason: { select: { label: true } },
        /** The recruiter on the placement and the vendor that sourced the candidate (T-1638). */
        owner: PERSON,
        candidate: {
          select: {
            id: true,
            code: true,
            name: true,
            currentCompany: true,
            /** The number and location (T-2482): only for `seesJoinerContact`, never selected for anyone else. */
            phone: contact,
            currentLocation: contact,
            vendor: { select: { id: true, code: true, name: true } },
          },
        },
        /** The remark by reference and the manager's remark (T-2471), shown on the joinings list (T-2482). */
        referenceRemark: true,
        managerRemark: true,
        /** The vendor's own remark (T-2480), shown on the joinings list next to the other two (T-2484). */
        vendorRemark: true,
        /** The latest move to Selected: its note is the recruiter's preliminary remark (T-2157, D-22157b). */
        stageChanges: {
          where: { toStage: 'SELECTED' },
          select: { id: true, note: true, createdAt: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
        /** A move to Joined in the log means any later Dropped is a drop after joining (Not joined otherwise, T-2157). */
        _count: { select: { stageChanges: { where: { toStage: 'JOINED' } } } },
      },
    },
    finalRemark: true,
    finalRemarkBy: PERSON,
    finalRemarkAt: true,
    createdBy: PERSON,
    createdAt: true,
    /** Documents ticked off (T-768, D-121); the pending count is the list's length minus this. */
    _count: {
      select: { documents: { where: { status: { not: 'PENDING' } } } },
    },
  } satisfies Prisma.JoiningSelect;
}

type JoiningRow = Prisma.JoiningGetPayload<{
  select: ReturnType<typeof joiningSelect>;
}>;

/** Who moved a submission to Joined and when (T-2361). */
type Confirmation = { by: { id: string; name: string }; at: Date };

/** A joining's latest vendor payout in the caller's payout scope: its status and hold (T-2361, T-2362). */
type PayoutRead = { status: VendorPayoutStatus; holdReason: string | null };

/**
 * What the page reads next to the joining rows (T-2361): the Joined confirmation per submission, the payout status per
 * joining; for the Dropped tab (T-2362) the stage before the drop per submission, the joinings with a live replacement
 * case, and the held incentives per joining.
 */
type JoiningExtras = {
  /** Whether the caller may be told of the placement a joining replaces (`linkedJoiningsShown`, T-2486a). */
  linkedShown: (joiningId: string) => boolean;
  confirmations: Map<string, Confirmation>;
  /** Null when the caller may not read vendor payouts (D-22361): the key is left out of the response. */
  payouts: Map<string, PayoutRead> | null;
  /** The `fromStage` of the latest move to Dropped, by submission id. */
  previousStages: Map<string, Stage | null>;
  /** The joinings that are the original of a replacement case that is not cancelled. */
  replacementCases: Set<string>;
  /** The hold reason of a held incentive, by joining id; null when the payouts are not read (D-22362). */
  heldIncentives: Map<string, string | null> | null;
  /** The money of each joining (T-2464, D-22464a); null when the caller may not see it: the key is left out. */
  amounts: Map<string, JoiningAmounts> | null;
  /** The joinings whose client fee is owed (`FEE_BILLABLE_JOINING`, T-2508); null with `amounts`. */
  billable: Set<string> | null;
  /** The row's Date as on Lineups (`lineupDateOf`, D-22496), by submission id. */
  dates: Map<string, string | null>;
};

/**
 * Whether a dropped placement owes the client a replacement (T-2362, D-22362): a live case exists, or the drop day lies
 * inside the replacement period (`clauseRefusal` finds no reason to refuse). Without `seesDays` the period is not read,
 * so only a case answers; null then means not known to this caller. A candidate who never joined (T-2508, D-22508a) owes
 * none, whatever the planned joining date says.
 */
export function replacementRequired(
  hasCase: boolean,
  everJoined: boolean,
  seesDays: boolean,
  joiningDay: string,
  dropDay: string | null,
  replacementDays: number | null,
): boolean | null {
  if (hasCase) return true;
  if (!everJoined) return false;
  if (!seesDays) return null;
  return clauseRefusal(joiningDay, dropDay, replacementDays) === null;
}

/**
 * The first day a billable placement is in the Raise invoice list (T-2515), as `billableItems` (`invoices/billable-page.ts`)
 * counts it; change both together. A client billed per joining: `maturesOn`. One billed per selection: the India day of
 * the latest move to Selected plus the client's billing days, null with no such move.
 */
export function invoiceableFrom(row: {
  joiningDate: Date;
  billingDays: number;
  submission: {
    stageChanges: { createdAt: Date }[];
    requirement: {
      client: { feeModel: ClientFeeModel; billingDays: number | null };
    };
  };
}): string | null {
  const { client } = row.submission.requirement;
  if (client.feeModel === 'PER_JOINING') {
    return maturesOn(row.joiningDate, row.billingDays);
  }
  const selected = row.submission.stageChanges.at(0);
  return selected
    ? addDays(indiaDay(selected.createdAt), client.billingDays ?? 0)
    : null;
}

/** The payout holds of one joining (T-2362): the vendor payout's hold reason first, else the incentive's. */
export function payoutHoldOf(
  payout: PayoutRead | undefined,
  incentive: { held: boolean; reason: string | null },
): JoiningPayoutHold {
  const vendorPayoutHeld = payout?.holdReason != null;
  return {
    vendorPayoutHeld,
    incentiveHeld: incentive.held,
    reason: vendorPayoutHeld
      ? (payout?.holdReason ?? null)
      : incentive.held
        ? incentive.reason
        : null,
  };
}

/**
 * Whether this role reads the joiner's phone number and location on the joinings list (T-2482, D-22482): the roles that
 * open Lineups, where both are shown (`RECRUITING_ROLES`). Accounts does not.
 */
export function seesJoinerContact(role: Role): boolean {
  return RECRUITING_ROLES.some((r) => r === role);
}

/** Whether this role reads vendor payouts (`VENDOR_PAYOUT_READ_ROLES`), so the Joined tab's payout status (T-2361, D-22361). */
export function readsPayoutStatus(role: Role): boolean {
  return VENDOR_PAYOUT_READ_ROLES.some((r) => r === role);
}

function toResponse(
  {
    _count,
    submission,
    rateSnapshotAt,
    rateReplacementDays,
    invoiceLines,
    replacementFor,
    ...row
  }: JoiningRow,
  caller: Caller,
  extras: JoiningExtras,
): JoiningResponse {
  const {
    requirement: {
      client,
      approvalStatus,
      replacementDays: liveReplacementDays,
      ...requirement
    },
    owner,
    stageChanges,
    _count: moves,
    candidate,
    rejectionReason,
    referenceRemark,
    managerRemark,
    vendorRemark,
    invoiceLines: selectionLines,
    postInterviewStatus: _outcome,
    ...brief
  } = submission;
  const { vendor, phone, currentLocation, ...candidateBrief } = candidate;
  const contact = seesJoinerContact(caller.role);
  const activeSince = fromDbDate(row.activeSince);
  const everJoined = moves.stageChanges > 0;
  const selected = stageChanges.at(0) ?? null;
  const replacementDays = replacementDaysOf(
    { rateSnapshotAt, rateReplacementDays },
    { approvalStatus, replacementDays: liveReplacementDays },
  );
  const confirmation =
    brief.stage === 'JOINED'
      ? (extras.confirmations.get(brief.id) ?? null)
      : null;
  const seesDays = canSeeReplacementDays(caller.role);
  const dropped = brief.stage === 'DROPPED';
  const droppedOn = fromDbDate(row.droppedOn);
  const joiningDay = fromDbDate(row.joiningDate) as string;
  const payout = extras.payouts?.get(row.id);
  const invoice = (invoiceLines[0] ?? selectionLines[0])?.invoice ?? null;
  const amounts = extras.amounts?.get(row.id);
  const billable = extras.billable?.has(row.id) ?? false;
  return {
    ...row,
    lineupDate: extras.dates.get(brief.id) ?? null,
    replacementDays: seesDays ? replacementDays : null,
    ...(extras.payouts ? { payoutStatus: payout?.status ?? null } : {}),
    ...(extras.payouts && extras.heldIncentives
      ? {
          payoutHold: payoutHoldOf(payout, {
            held: extras.heldIncentives.has(row.id),
            reason: extras.heldIncentives.get(row.id) ?? null,
          }),
        }
      : {}),
    billing: invoice
      ? {
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          invoiceStatus: invoice.status,
        }
      : null,
    replacementFor:
      replacementFor && extras.linkedShown(replacementFor.originalJoining.id)
        ? replacementForOf(replacementFor)
        : null,
    ...(amounts
      ? {
          amounts,
          billable,
          billableOn:
            billable && !invoice
              ? invoiceableFrom({ ...row, submission })
              : null,
        }
      : {}),
    previousStage: dropped
      ? (extras.previousStages.get(brief.id) ?? null)
      : null,
    replacementRequired: dropped
      ? replacementRequired(
          extras.replacementCases.has(row.id),
          everJoined,
          seesDays,
          joiningDay,
          droppedOn,
          replacementDays,
        )
      : null,
    joinedConfirmation: confirmation
      ? { by: confirmation.by, at: confirmation.at.toISOString() }
      : null,
    status: joiningStatusOf(brief.stage, activeSince, everJoined),
    ...(contact
      ? {
          candidatePhone: phone,
          candidateLocation: currentLocation ?? null,
        }
      : {}),
    referenceRemark,
    vendorRemark,
    managerRemark,
    preliminaryRemark: selected?.note ?? null,
    preliminaryRemarkChangeId: selected?.id ?? null,
    finalRemarkAt: row.finalRemarkAt?.toISOString() ?? null,
    activeSince,
    droppedOn,
    dropReason:
      brief.stage === 'DROPPED' ? (rejectionReason?.label ?? null) : null,
    submission: {
      ...brief,
      requirement: {
        ...requirement,
        client: { id: client.id, name: client.name },
      },
      candidate: candidateBrief,
    },
    decidesOutcome: decidesOnboarding(caller, client),
    confirmsJoined: confirmsJoined(caller, client),
    decidesStage: decidesStage(caller, client),
    recruiter: owner,
    vendor,
    droppedAfterJoining: brief.stage === 'DROPPED' && everJoined,
    pendingDocuments: JOINING_DOCUMENT_TYPES.length - _count.documents,
    joiningDate: joiningDay,
    lastWorkingDay: fromDbDate(row.lastWorkingDay),
    maturesOn: maturesOn(row.joiningDate, row.billingDays),
    createdAt: row.createdAt.toISOString(),
  };
}

/** The rows of one joining status (T-2061, D-2190; T-2157), the same reading as `joiningStatusOf`. */
export function statusFilter(status: JoiningStatus): Prisma.JoiningWhereInput {
  switch (status) {
    case 'DROPPED':
      return {
        submission: {
          stage: 'DROPPED',
          ...EVER_JOINED_SUBMISSION,
        },
      };
    case 'NOT_JOINED':
      return {
        submission: {
          stage: 'DROPPED',
          stageChanges: { none: { toStage: 'JOINED' } },
        },
      };
    case 'ACTIVE':
      return { submission: { stage: 'JOINED' }, activeSince: { not: null } };
    case 'JOINED':
      return { submission: { stage: 'JOINED' }, activeSince: null };
    case 'SCHEDULED':
      return { submission: { stage: { notIn: ['JOINED', 'DROPPED'] } } };
  }
}

/**
 * The stored value of a status day after a PATCH (T-2061): left out keeps `current`, `null` clears it, a day sets it.
 * Setting or clearing needs the stage it belongs to (`allowed`, else 400 `notAllowed`); a day after `today` is a 400.
 */
function statusDay(
  value: string | null | undefined,
  current: Date | null,
  allowed: boolean,
  notAllowed: string,
  today: string,
): Date | null {
  if (value === undefined) return current;
  if (!allowed) throw new BadRequestException(notAllowed);
  if (value === null) return null;
  if (value > today) throw new BadRequestException(STATUS_DAY_IN_FUTURE);
  return toDbDate(value);
}

/** The `joiningDate` filter for `month`, or `from` and `to` (both days included). */
export function dateFilter(
  query: Pick<ListJoiningsQuery, 'month' | 'from' | 'to'>,
): Prisma.DateTimeFilter | undefined {
  const where: Prisma.DateTimeFilter = {};
  if (query.month) {
    const first = `${query.month}-01`;
    where.gte = toDbDate(first);
    where.lt = toDbDate(nextMonthStartOf(first));
  }
  if (query.from) {
    const from = toDbDate(query.from);
    where.gte = where.gte && where.gte > from ? where.gte : from;
  }
  if (query.to) {
    const next = toDbDate(addDays(query.to, 1));
    where.lt = where.lt && where.lt < next ? where.lt : next;
  }
  return Object.keys(where).length > 0 ? where : undefined;
}

/** The `GET /joinings` filters without the page, so the counts call builds the same `where` (T-2434). */
export type JoiningsFilterQuery = Omit<ListJoiningsQuery, 'page' | 'pageSize'>;

/**
 * The one `where` of the joinings list (T-305, T-2361, T-2362): the caller's reach and the live rule first, then each
 * filter of the query. `list` and `counts` both build it here, so a KPI card equals the list total for the same
 * filter and scope (T-2434, CH-39). The dashboard passes `joiningsTotalsReach` (T-2486a).
 */
export function joiningsWhere(
  caller: Caller,
  query: JoiningsFilterQuery,
  reach: Prisma.JoiningWhereInput = joiningsReach(caller),
): Prisma.JoiningWhereInput {
  const filters: Prisma.JoiningWhereInput[] = [
    reach,
    { submission: LIVE_SUBMISSION },
  ];
  const date = dateFilter(query);
  if (date) filters.push({ joiningDate: date });
  if (query.submissionId) filters.push({ submissionId: query.submissionId });
  if (query.candidateId) {
    filters.push({ submission: { candidateId: query.candidateId } });
  }
  if (query.droppedAfterJoining) {
    filters.push({
      submission: {
        stage: 'DROPPED',
        ...EVER_JOINED_SUBMISSION,
      },
    });
  }
  // The Joined tab (T-2361): confirmed joinings only, the one shared rule; Selected is not Joined.
  if (query.joined) filters.push(JOINED_JOINING);
  // The Dropped tab (T-2362, D-22362): every placement at Dropped now, before or after joining.
  if (query.dropped) filters.push({ submission: { stage: 'DROPPED' } });
  if (query.status) filters.push(statusFilter(query.status));
  // Billed or not (T-2464, D-22464a): an in-force invoice line, the rule of the `ALREADY_BILLED` guard.
  if (query.billed !== undefined) {
    filters.push(query.billed ? BILLED_JOINING : { NOT: BILLED_JOINING });
  }
  if (query.clientId) {
    filters.push({
      submission: { requirement: { clientId: query.clientId } },
    });
  }
  // The same rule `ReplacementCasesService.link` checks: Joined now, and not yet the replacement of any case.
  if (query.replacementChoice) {
    filters.push(JOINED_JOINING, { replacementFor: null });
  }
  if (query.q) {
    filters.push({ submission: submissionSearch(query.q) });
  }
  return { AND: filters };
}

/** The `YYYY-MM` before `month` (T-2463): `2027-01` gives `2026-12`. */
export function previousMonthOf(month: string): string {
  return monthStartOf(addDays(`${month}-01`, -1)).slice(0, 7);
}

/**
 * The joining ratio of a month (T-2463, D-22463): joined / (joined + not joined + dropped) as a whole percent, rounded
 * half up, or `null` when the three are all zero (no ratio to show, not 0 %).
 */
export function joiningRatio(
  joined: number,
  notJoined: number,
  dropped: number,
): number | null {
  const total = joined + notJoined + dropped;
  return total === 0 ? null : Math.round((joined * 100) / total);
}

/**
 * Joining dates (T-305, D-037). A joining is scheduled for a candidate at Selected and can be
 * moved; each date change writes a `joining_changes` row. Whether the candidate joined stays a
 * manual stage move to Joined (`POST /submissions/:id/move`).
 */
@Injectable()
export class JoiningsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
    private readonly settings: AppSettingsService,
  ) {}

  async list(caller: Caller, query: ListJoiningsQuery): Promise<JoiningPage> {
    const where = joiningsWhere(caller, query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.joining.findMany({
        where,
        select: joiningSelect(caller),
        // The Dropped tab reads latest drop first; a drop with no day yet goes last.
        orderBy: query.dropped
          ? [
              { droppedOn: { sort: 'desc', nulls: 'last' } },
              { joiningDate: 'desc' },
              { id: 'asc' },
            ]
          : [{ joiningDate: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.joining.count({ where }),
    ]);
    // The money totals run over the whole filter, billable joinings only (T-2484, D-22484), for the money roles.
    const [extras, totals] = await Promise.all([
      this.extras(caller, rows),
      joiningMoneyTotal(this.prisma, this.revisions, caller, where),
    ]);
    return {
      items: rows.map((row) => toResponse(row, caller, extras)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      ...moneyTotalFields(totals),
    };
  }

  /**
   * The numbers of the Joinings KPI strip (T-2434, CH-39; T-2463, D-22463). Each is `count` over `joiningsWhere` with
   * the query the web sends for the card's view, so a card equals the list total for the same caller scope. Today and
   * this week (Monday start) are the India day and week; the month cards count `query.month` (default the India month)
   * and their change line the month before; the week's change line the week before.
   * `query.clientId` narrows all of them to one client (T-2562), inside the caller's reach.
   */
  async counts(
    caller: Caller,
    query: JoiningCountsQuery = {},
  ): Promise<JoiningCountsResponse> {
    const today = indiaDay(new Date());
    const month = query.month ?? today.slice(0, 7);
    const lastMonth = previousMonthOf(month);
    const week = weekStartOf(today);
    const lastWeek = addDays(week, -7);
    const count = (filter: JoiningsFilterQuery) =>
      this.prisma.joining.count({
        where: joiningsWhere(caller, { ...filter, clientId: query.clientId }),
      });
    const [
      todayCount,
      pending,
      joinedThisMonth,
      dropped,
      thisWeek,
      notJoinedThisMonth,
      droppedThisMonth,
      prevWeek,
      prevJoined,
      prevNotJoined,
      prevDropped,
    ] = await this.prisma.$transaction([
      count({ from: today, to: today }),
      count({ status: 'SCHEDULED' }),
      count({ joined: true, month }),
      count({ dropped: true }),
      count({ from: week, to: addDays(week, 6) }),
      count({ status: 'NOT_JOINED', month }),
      count({ status: 'DROPPED', month }),
      count({ from: lastWeek, to: addDays(lastWeek, 6) }),
      count({ joined: true, month: lastMonth }),
      count({ status: 'NOT_JOINED', month: lastMonth }),
      count({ status: 'DROPPED', month: lastMonth }),
    ]);
    return {
      today: todayCount,
      thisWeek,
      pending,
      joinedThisMonth,
      notJoinedThisMonth,
      droppedThisMonth,
      joiningRatio: joiningRatio(
        joinedThisMonth,
        notJoinedThisMonth,
        droppedThisMonth,
      ),
      dropped,
      previous: {
        joinedThisMonth: prevJoined,
        notJoinedThisMonth: prevNotJoined,
        droppedThisMonth: prevDropped,
        thisWeek: prevWeek,
      },
    };
  }

  async findOne(caller: Caller, id: string): Promise<JoiningResponse> {
    const row = await this.visible(caller, id);
    return toResponse(row, caller, await this.extras(caller, [row]));
  }

  /**
   * The Joined confirmation and payout status of a page of joinings (T-2361), one query each and bounded by the page
   * (plus, T-2362, the stage before the drop, live replacement cases and held incentives; T-2515, the Lineups Date):
   * the latest move to Joined of each submission at Joined now, and the latest vendor payout of each joining in the
   * caller's `vendorPayoutScope`, read only for `VENDOR_PAYOUT_READ_ROLES` (D-22361).
   */
  private async extras(
    caller: Caller,
    rows: JoiningRow[],
  ): Promise<JoiningExtras> {
    const joined = rows
      .filter((row) => row.submission.stage === 'JOINED')
      .map((row) => row.submission.id);
    const moves =
      joined.length === 0
        ? []
        : await this.prisma.submissionStageChange.findMany({
            where: { submissionId: { in: joined }, toStage: 'JOINED' },
            distinct: ['submissionId'],
            orderBy: [
              { submissionId: 'asc' },
              { createdAt: 'desc' },
              { id: 'desc' },
            ],
            select: { submissionId: true, changedBy: PERSON, createdAt: true },
          });
    // The Dropped tab (T-2362): the stage before the latest drop, and a live replacement case, for the dropped rows only.
    const droppedRows = rows.filter(
      (row) => row.submission.stage === 'DROPPED',
    );
    const drops =
      droppedRows.length === 0
        ? []
        : await this.prisma.submissionStageChange.findMany({
            where: {
              submissionId: { in: droppedRows.map((row) => row.submission.id) },
              toStage: 'DROPPED',
            },
            distinct: ['submissionId'],
            orderBy: [
              { submissionId: 'asc' },
              { createdAt: 'desc' },
              { id: 'desc' },
            ],
            select: { submissionId: true, fromStage: true },
          });
    const cases =
      droppedRows.length === 0
        ? []
        : await this.prisma.replacementCase.findMany({
            where: {
              originalJoiningId: { in: droppedRows.map((row) => row.id) },
              status: { not: 'CANCELLED' },
            },
            select: { originalJoiningId: true },
          });
    let payouts: Map<string, PayoutRead> | null = null;
    let heldIncentives: Map<string, string | null> | null = null;
    if (readsPayoutStatus(caller.role)) {
      const ids = rows.map((row) => row.id);
      const held =
        rows.length === 0
          ? []
          : await this.prisma.incentive.findMany({
              where: {
                AND: [
                  { joiningId: { in: ids } },
                  { heldAt: { not: null } },
                  incentiveScope(caller),
                ],
              },
              distinct: ['joiningId'],
              orderBy: [
                { joiningId: 'asc' },
                { heldAt: 'desc' },
                { id: 'desc' },
              ],
              select: { joiningId: true, holdReason: true },
            });
      heldIncentives = new Map(
        held.flatMap((i) =>
          i.joiningId === null ? [] : [[i.joiningId, i.holdReason] as const],
        ),
      );
      const live =
        rows.length === 0
          ? []
          : await this.prisma.vendorPayout.findMany({
              where: {
                AND: [
                  { joiningId: { in: rows.map((row) => row.id) } },
                  vendorPayoutScope(caller),
                ],
              },
              distinct: ['joiningId'],
              orderBy: [
                { joiningId: 'asc' },
                { createdAt: 'desc' },
                { id: 'desc' },
              ],
              select: { joiningId: true, status: true, holdReason: true },
            });
      payouts = new Map(
        live.map((p) => [
          p.joiningId,
          { status: p.status, holdReason: p.holdReason },
        ]),
      );
    }
    const dated = rows.map(({ submission }) => submission);
    const [outcomes, stageMoves, linkedShown, amounts, billable] =
      await Promise.all([
        latestPostInterviewChanges(this.prisma, dated),
        latestStageMoves(this.prisma, dated),
        linkedJoiningsShown(
          this.prisma,
          caller,
          rows.flatMap((row) =>
            row.replacementFor ? [row.replacementFor.originalJoining.id] : [],
          ),
        ),
        this.amounts(caller, rows),
        canSeeAllJoiningPayouts(caller.role)
          ? billableJoiningIds(
              this.prisma,
              rows.map((row) => row.id),
              FEE_BILLABLE_JOINING,
            )
          : null,
      ]);
    return {
      amounts,
      linkedShown,
      billable,
      dates: new Map(
        dated.map(({ id }) => [
          id,
          lineupDateOf(outcomes.get(id)?.at, stageMoves.get(id)),
        ]),
      ),
      confirmations: new Map(
        moves.map((m) => [
          m.submissionId,
          { by: m.changedBy, at: m.createdAt },
        ]),
      ),
      payouts,
      previousStages: new Map(drops.map((d) => [d.submissionId, d.fromStage])),
      replacementCases: new Set(cases.map((c) => c.originalJoiningId)),
      heldIncentives,
    };
  }

  /**
   * The money of a page of joinings (T-2464, D-22464a), the numbers `GET /joinings/:id/payouts` gives, for
   * `canSeeAllJoiningPayouts` only (null otherwise, so the key is left out). See `joiningAmountsOf`. The incentives not
   * raised yet (`expectedIncentivesOf`) and the slab label (`slabJoiningIds`) are the Lineups ones (T-2514, D-22514).
   */
  private async amounts(
    caller: Caller,
    rows: JoiningRow[],
  ): Promise<Map<string, JoiningAmounts> | null> {
    // Nothing is read for a role that gets no amounts.
    if (!canSeeAllJoiningPayouts(caller.role)) return null;
    const ids = rows.map((row) => row.id);
    const [amounts, expected, slabs] = await Promise.all([
      joiningAmountsOf(
        this.prisma,
        this.revisions,
        caller,
        ids,
        await this.settings.get('invoices.defaultDueDays', caller.agencyId),
      ),
      expectedIncentivesOf(this.prisma, this.revisions, caller, ids),
      slabJoiningIds(this.prisma, caller, ids),
    ]);
    return new Map(
      [...(amounts ?? [])].map(([id, raised]) => [
        id,
        {
          ...raised,
          ...expectedMoneyOf(expected.get(id)),
          inMonthlySlab: slabs.has(id),
        },
      ]),
    );
  }

  /**
   * Gives a selected candidate a joining date, and writes the first change-log row with it.
   * 404 outside the caller's scope, 400 unless the stage is Selected, 409 when the candidate
   * already has one. The stage is not changed: Joined stays a manual move.
   */
  async create(
    caller: Caller,
    dto: CreateJoiningDto,
  ): Promise<JoiningResponse> {
    const submission = await this.prisma.submission.findFirst({
      where: {
        AND: [
          { id: dto.submissionId },
          joiningWorkScope(caller),
          LIVE_SUBMISSION,
        ],
      },
      select: {
        id: true,
        stage: true,
        joining: { select: { id: true } },
        requirement: { select: { client: { select: { billingDays: true } } } },
      },
    });
    if (!submission) throw new NotFoundException(NO_SUBMISSION);
    if (submission.stage !== 'SELECTED') {
      throw new BadRequestException(NOT_SELECTED);
    }
    if (submission.joining) throw new ConflictException(ALREADY_SCHEDULED);
    const joiningDate = toDbDate(dto.joiningDate);
    try {
      const created = await this.prisma.joining.create({
        data: {
          submissionId: submission.id,
          joiningDate,
          annualCtcPaise: dto.annualCtcPaise,
          monthlyTakeHomePaise: dto.monthlyTakeHomePaise,
          // The client's days now, kept on the placement (T-802).
          billingDays: submission.requirement.client.billingDays ?? 0,
          createdById: caller.id,
          changes: {
            create: {
              fromDate: null,
              toDate: joiningDate,
              changedById: caller.id,
              note: dto.note,
            },
          },
        },
        select: { id: true },
      });
      return await this.findOne(caller, created.id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(ALREADY_SCHEDULED);
      }
      throw error;
    }
  }

  /**
   * Moves the joining date (a re-done date) and logs who, when, from, to and why. A body may also
   * enter or change the offered CTC (T-702, D-100) or monthly take-home (T-1797); a CTC-only change keeps the date and writes no
   * change-log row. A payout already raised keeps the CTC it was raised on. A moved date moves the
   * due day of the joining's vendor payout that is still due, in the same transaction (T-764).
   */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateJoiningDto,
    now: Date = new Date(),
  ): Promise<JoiningResponse> {
    const current = await this.visible(caller, id, true);
    const joiningDate = toDbDate(dto.joiningDate);
    const dateMoved = joiningDate.getTime() !== current.joiningDate.getTime();
    const ctcChanged =
      dto.annualCtcPaise !== undefined &&
      dto.annualCtcPaise !== current.annualCtcPaise;
    const takeHomeChanged =
      dto.monthlyTakeHomePaise !== undefined &&
      dto.monthlyTakeHomePaise !== current.monthlyTakeHomePaise;
    const lastDay =
      dto.lastWorkingDay === undefined
        ? current.lastWorkingDay
        : dto.lastWorkingDay === null
          ? null
          : toDbDate(dto.lastWorkingDay);
    const lastDayChanged =
      lastDay?.getTime() !== current.lastWorkingDay?.getTime();
    if (lastDay && lastDay.getTime() > joiningDate.getTime()) {
      throw new BadRequestException(LAST_DAY_AFTER_JOINING);
    }
    const today = indiaDay(now);
    const activeSince = statusDay(
      dto.activeSince,
      current.activeSince,
      current.submission.stage === 'JOINED',
      ACTIVE_NOT_JOINED,
      today,
    );
    if (activeSince && activeSince.getTime() < joiningDate.getTime()) {
      throw new BadRequestException(ACTIVE_BEFORE_JOINING);
    }
    const droppedOn = statusDay(
      dto.droppedOn,
      current.droppedOn,
      current.submission.stage === 'DROPPED',
      DROP_DATE_NOT_DROPPED,
      today,
    );
    if (dto.droppedOn === null) {
      throw new BadRequestException(DROP_DATE_NOT_CLEARED);
    }
    const statusChanged =
      activeSince?.getTime() !== current.activeSince?.getTime() ||
      droppedOn?.getTime() !== current.droppedOn?.getTime();
    // An empty remark is no remark: it clears like null, so no blank text is stored without a writer.
    const finalRemark = dto.finalRemark === '' ? null : dto.finalRemark;
    const remarkChanged =
      finalRemark !== undefined && finalRemark !== current.finalRemark;
    const employeeCodeChanged =
      dto.employeeCode !== undefined &&
      dto.employeeCode !== current.employeeCode;
    if (
      !dateMoved &&
      !ctcChanged &&
      !takeHomeChanged &&
      !lastDayChanged &&
      !statusChanged &&
      !remarkChanged &&
      !employeeCodeChanged
    ) {
      throw new BadRequestException(SAME_DATE);
    }
    if (remarkChanged) await this.assertRemarkWriter(caller, id);
    await this.prisma.$transaction(async (tx) => {
      // The active and drop dates read are part of the guard, so their change rows log the day they replaced (T-2103, T-2118).
      const { count } = await tx.joining.updateMany({
        where: {
          id,
          joiningDate: current.joiningDate,
          activeSince: current.activeSince,
          droppedOn: current.droppedOn,
          // The EMP ID read is part of the guard, so its change row logs the code it replaced (T-2361).
          employeeCode: current.employeeCode,
        },
        data: {
          joiningDate,
          annualCtcPaise: dto.annualCtcPaise,
          monthlyTakeHomePaise: dto.monthlyTakeHomePaise,
          lastWorkingDay: lastDay,
          activeSince,
          droppedOn,
          ...(employeeCodeChanged
            ? { employeeCode: dto.employeeCode ?? null }
            : {}),
          // The writer and time go with the remark (T-2157); a cleared remark clears both.
          ...(remarkChanged
            ? {
                finalRemark: finalRemark ?? null,
                finalRemarkById: finalRemark ? caller.id : null,
                finalRemarkAt: finalRemark ? now : null,
              }
            : {}),
        },
      });
      if (count === 0) throw new ConflictException(CHANGED_MEANWHILE);
      if (activeSince?.getTime() !== current.activeSince?.getTime()) {
        await tx.joiningActiveChange.create({
          data: {
            joiningId: id,
            fromDate: current.activeSince,
            toDate: activeSince,
            changedById: caller.id,
          },
        });
      }
      if (employeeCodeChanged) {
        await tx.joiningEmployeeCodeChange.create({
          data: {
            joiningId: id,
            fromCode: current.employeeCode,
            toCode: dto.employeeCode ?? null,
            changedById: caller.id,
          },
        });
      }
      const dropDayChanged =
        !!droppedOn && droppedOn.getTime() !== current.droppedOn?.getTime();
      const dropMoved = !!droppedOn && (dropDayChanged || dateMoved);
      // Before any payout (T-2546): a link that closes the case at the same moment is seen by `onDropAfterJoining`.
      if (dropMoved) await lockDropCases(tx, current.submission.id);
      // The joining date first: the payout's stored period (`replacementEndsOn`) moves with it, so a drop day corrected in
      // the same PATCH is weighed against the current period, never the old one (the payout audit).
      if (dateMoved && dto.joiningDate) {
        await tx.joiningChange.create({
          data: {
            joiningId: id,
            fromDate: current.joiningDate,
            toDate: joiningDate,
            changedById: caller.id,
            note: dto.note ?? null,
          },
        });
        await moveDuePayout(tx, {
          joiningId: id,
          from: fromDbDate(current.joiningDate),
          to: dto.joiningDate,
          userId: caller.id,
        });
      }
      if (dropDayChanged) {
        await tx.joiningDropChange.create({
          data: {
            joiningId: id,
            fromDate: current.droppedOn,
            toDate: droppedOn as Date,
            changedById: caller.id,
          },
        });
      }
      // A corrected drop day, or a moved joining date of a dropped candidate, moves the drop against the period (T-2365,
      // D-22365): the hook opens the case and holds, works the drop rule out again, or cancels the case when the drop is
      // now outside; a candidate who dropped before joining is left alone.
      if (dropMoved) {
        // The paid payout's "Liability to record" stamp follows the corrected day and the moved period (the payout audit).
        await reflagDropInPeriod(tx, id, fromDbDate(droppedOn));
        await onDropAfterJoining(tx, {
          submissionId: current.submission.id,
          changedById: caller.id,
          trigger: 'DROP_DAY',
          now,
        });
      }
    });
    return this.findOne(caller, id);
  }

  /**
   * Overrides the billing days of one placement (T-806, D-140): the Owner and Accounts, through the
   * finance view of joinings (`billableJoiningScope`), because `joiningScope` gives Accounts none.
   * 404 outside it, 400 for the same days or a client billed per selection (its days are the
   * client's, D-052), 409 once the placement is on a live invoice or someone changed it first. The
   * maturity date follows with no second write. Who, when, from and to go to
   * `joining_billing_changes` in the same transaction.
   */
  async setBillingDays(
    caller: Caller,
    id: string,
    dto: SetBillingDaysDto,
  ): Promise<JoiningBillingDaysResponse> {
    const current = await this.prisma.joining.findFirst({
      where: {
        AND: [
          { id },
          billableJoiningScope(caller),
          { submission: LIVE_SUBMISSION },
        ],
      },
      select: {
        joiningDate: true,
        billingDays: true,
        submission: {
          select: {
            requirement: { select: { client: { select: { feeModel: true } } } },
          },
        },
      },
    });
    if (!current) throw new NotFoundException(NOT_FOUND);
    if (current.submission.requirement.client.feeModel !== 'PER_JOINING') {
      throw new BadRequestException(BILLING_DAYS_ON_CLIENT);
    }
    if (dto.billingDays === current.billingDays) {
      throw new BadRequestException(SAME_BILLING_DAYS);
    }
    const billed = await this.prisma.joining.count({
      where: { AND: [{ id }, BILLED_JOINING] },
    });
    if (billed > 0) {
      throw new ConflictException(ALREADY_BILLED);
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.joining.updateMany({
        where: {
          id,
          billingDays: current.billingDays,
          NOT: BILLED_JOINING,
        },
        data: { billingDays: dto.billingDays },
      });
      if (count === 0) throw new ConflictException(CHANGED_MEANWHILE_BILLING);
      await tx.joiningBillingChange.create({
        data: {
          joiningId: id,
          fromDays: current.billingDays,
          toDays: dto.billingDays,
          changedById: caller.id,
          note: dto.note ?? null,
        },
      });
    });
    return {
      id,
      billingDays: dto.billingDays,
      maturesOn: maturesOn(current.joiningDate, dto.billingDays),
    };
  }

  /**
   * The three payouts of one joining (T-2366, D-22366), read only: nothing is raised or changed here. 404 outside
   * `payoutJoiningReach` (Accounts through the finance view). The incentives follow `payoutIncentiveScope` (a Recruiter
   * only their own; none yet until the raise sweep writes them); the client fee (`expectedAmount` over the rate snapshot
   * and the terms in force today) and the latest vendor payout in `payoutVendorScope` are read only for
   * `canSeeAllJoiningPayouts`. The client's Manager reads every incentive and the vendor payout on the joining.
   */
  async payouts(caller: Caller, id: string): Promise<JoiningPayoutsResponse> {
    const visible = await this.prisma.joining.findFirst({
      where: {
        AND: [
          { id },
          payoutJoiningReach(caller),
          { submission: LIVE_SUBMISSION },
        ],
      },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NOT_FOUND);
    const all = canSeeAllJoiningPayouts(caller.role);
    const [fee, incentives, vendorPayout, expected, slabs] = await Promise.all([
      all ? this.clientFee(id) : null,
      this.prisma.incentive.findMany({
        where: { AND: [{ joiningId: id }, payoutIncentiveScope(caller)] },
        select: PAYOUT_INCENTIVE_SELECT,
        orderBy: [{ dueOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        take: JOINING_INCENTIVES_MAX,
      }),
      all
        ? this.prisma.vendorPayout.findFirst({
            where: { AND: [{ joiningId: id }, payoutVendorScope(caller)] },
            select: PAYOUT_VENDOR_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          })
        : null,
      expectedIncentivesOf(this.prisma, this.revisions, caller, [id]),
      slabJoiningIds(this.prisma, caller, [id]),
    ]);
    return shapePayouts(caller.role, id, {
      fee,
      incentives,
      vendorPayout,
      expected: expected.get(id) ?? [],
      inMonthlySlab: slabs.has(id),
    });
  }

  /**
   * The client fee of a joining the caller may see: the invoiced fee once billed (T-2522), else priced as the raise and
   * the billing-due list price it (T-2366).
   */
  private async clientFee(id: string): Promise<FeePiece> {
    const row = await this.prisma.joining.findUniqueOrThrow({
      where: { id },
      select: PAYOUT_FEE_SELECT,
    });
    const { client } = row.submission.requirement;
    const terms = await this.revisions.applyInForce(
      [client],
      indiaDay(new Date()),
    );
    const fee = joiningClientFee(row, terms.get(client.id) ?? null);
    return {
      ...fee,
      fromSnapshot:
        fee.basis !== 'INVOICE' &&
        client.feeModel !== 'PER_SELECTION' &&
        row.rateSnapshotAt !== null,
    };
  }

  /** The change log of one joining, newest first, paginated. */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<JoiningChangePage> {
    await this.visible(caller, id);
    const where: Prisma.JoiningChangeWhereInput = { joiningId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.joiningChange.findMany({
        where,
        select: {
          id: true,
          fromDate: true,
          toDate: true,
          note: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.joiningChange.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        fromDate: fromDbDate(row.fromDate),
        toDate: fromDbDate(row.toDate) as string,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** 404 unless the joining is of a live submission in the caller's scope (write scope for a change, T-1504, D-591). */
  async assertVisible(
    caller: Caller,
    id: string,
    forWrite = false,
  ): Promise<void> {
    const row = await this.prisma.joining.findFirst({
      where: {
        AND: [
          { id },
          joiningsReach(caller, forWrite),
          { submission: LIVE_SUBMISSION },
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
  }

  /**
   * 403 unless the caller may write the final remark (T-2157, FLOW-036/037): the Owner, the client's
   * Manager or its onboarding owner (`onboardingOwnerOf`), whose remark it is.
   */
  private async assertRemarkWriter(caller: Caller, id: string): Promise<void> {
    if (caller.role === 'BOSS') return;
    const { client } = (
      await this.prisma.joining.findUniqueOrThrow({
        where: { id },
        select: {
          submission: {
            select: {
              requirement: {
                select: { client: { select: ONBOARDING_CLIENT } },
              },
            },
          },
        },
      })
    ).submission.requirement;
    if (!decidesOnboarding(caller, client)) {
      throw new ForbiddenException(NOT_REMARK_WRITER);
    }
  }

  /** A joining of an active submission in the caller's scope (write scope for a change, D-591), or 404. */
  private async visible(
    caller: Caller,
    id: string,
    forWrite = false,
  ): Promise<JoiningRow> {
    const row = await this.prisma.joining.findFirst({
      where: {
        AND: [
          { id },
          joiningsReach(caller, forWrite),
          { submission: LIVE_SUBMISSION },
        ],
      },
      select: joiningSelect(caller),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }
}
