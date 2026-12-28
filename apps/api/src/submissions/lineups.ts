import { ForbiddenException } from '@nestjs/common';
import {
  canSeeLineupMoney,
  canWriteManagerRemark,
  type LineupLabelFilter,
  type PostInterviewStatus,
  type Role,
  type VendorEarningsBucket,
} from '@fa/shared';
import { submissionScope } from '../common/data-scope.js';
import { daysBetween } from '../common/date-only.js';
import { BILLED_SUBMISSION } from '../common/in-force-invoice-line.js';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  type ExpectedMoney,
  NOTHING_EXPECTED,
} from '../incentives/incentive-expected.js';
import { shapeJoiningAmounts } from '../joinings/joining-payouts.js';
import {
  REPLACEMENT_FOR,
  replacementDaysOf,
  replacementForOf,
} from '../joinings/replacement-terms.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { LineupsQuery } from './dto/lineups.query.js';
import { postInterviewStatusWhere } from './post-interview-status.js';

/** 403 when someone other than the submission's owner writes the remark by reference (T-2471; the vendor has its own, T-2480). */
export const NOT_REFERENCE_WRITER =
  'Only the recruiter who owns this candidate can write the remark by reference.';

/** 403 when a role other than the Owner or a Manager writes the remark by manager (T-2471). */
export const NOT_MANAGER_REMARK_WRITER =
  'Only a Manager or the Owner can write the remark by manager.';

/**
 * A row that belongs on Lineups (T-2471, D-22475 line 11): the candidate has a post-interview outcome, or sits at
 * Selected, Joined or Dropped (`LINEUP_STAGES`). A candidate dropped only by a No show (`NO_SHOW_MOVE`, D-22357) did
 * not attend, so stays on Interviews (T-2505, D-22505): Dropped / No show counts only with a joining, a move to Joined in
 * the stage log, or a move to Selected there that no round contradicts (T-2560, D-22560). A round Scheduled or Not
 * attended with none Completed does: the Selected result was wrong and was taken back. Written as positive clauses: `status` is nullable, and a SQL `NOT (status =
 * 'NO_SHOW')` would lose the Dropped rows with no status. Holds no scope builder, so `OR` is safe here.
 */
export const LINEUP_ROW: Prisma.SubmissionWhereInput = {
  OR: [
    { postInterviewStatus: { not: null } },
    { stage: { in: ['SELECTED', 'JOINED'] } },
    {
      stage: 'DROPPED',
      OR: [
        { status: null },
        { status: { not: 'NO_SHOW' } },
        { joining: { isNot: null } },
        { stageChanges: { some: { toStage: 'JOINED' } } },
        {
          stageChanges: { some: { toStage: 'SELECTED' } },
          OR: [
            { interviews: { some: { status: 'COMPLETED' } } },
            {
              interviews: {
                none: { status: { in: ['SCHEDULED', 'NO_SHOW'] } },
              },
            },
          ],
        },
      ],
    },
  ],
};

/** A replacement case that stands (D-22475 line 6): the Replacement label and its filter read this one rule. */
const LIVE_REPLACEMENT_CASE = {
  status: { not: 'CANCELLED' },
} satisfies Prisma.ReplacementCaseWhereInput;

/**
 * The rows that carry each label of the `label` filter (T-2505, D-22505): the `where` twins of the row labels, Not
 * interested (`isLineupNotInterested` in `@fa/shared`) and Replacement (`replacedJoiningIds`). Change each pair together.
 */
export const LINEUP_LABEL_WHERE: Record<
  LineupLabelFilter,
  Prisma.SubmissionWhereInput
> = {
  NOT_INTERESTED: { stage: 'DROPPED', status: 'NOT_INTERESTED' },
  REPLACEMENT: {
    joining: { replacementCases: { some: LIVE_REPLACEMENT_CASE } },
  },
};

/**
 * The `postInterviewStatus` filter of Lineups (T-2515): the rows whose Outcome cell shows it (`lineupOutcomeParts` in
 * `@fa/shared`), over `postInterviewStatusWhere`. A row shown as Not interested hides its outcome, so no outcome filter
 * returns it, and Rejected also finds a drop with status Rejected and no such outcome ("Dropped · Rejected"). Positive
 * clauses: `status` is nullable, and a SQL `NOT` would lose the rows with none. Holds no scope builder, so `OR` is safe.
 */
export function lineupOutcomeWhere(
  status: PostInterviewStatus,
): Prisma.SubmissionWhereInput {
  const shown: Prisma.SubmissionWhereInput = {
    AND: [
      postInterviewStatusWhere(status),
      {
        OR: [
          { stage: { not: 'DROPPED' } },
          { status: null },
          { status: { not: 'NOT_INTERESTED' } },
        ],
      },
    ],
  };
  return status === 'REJECTED'
    ? { OR: [shown, { stage: 'DROPPED', status: 'REJECTED' }] }
    : shown;
}

/**
 * The `where` of `GET /submissions/lineups` (T-2471): the caller's `submissionScope` (a Recruiter their own, a TL
 * their team's, a Manager their clients'), live (`LIVE_SUBMISSION`), on Lineups (`LINEUP_ROW`), plus the filters.
 * `billed` (T-2480) applies only for `canSeeLineupMoney` roles, who see the label; any other role's value is ignored,
 * so a Recruiter cannot learn which rows are billed by filtering. `label` (T-2505) applies for every role: every role
 * sees both labels (D-22496). The list and its count use the same `where`.
 */
export function lineupsWhere(
  caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
  query: Pick<
    LineupsQuery,
    | 'q'
    | 'clientId'
    | 'requirementId'
    | 'postInterviewStatus'
    | 'stage'
    | 'billed'
    | 'label'
  >,
): Prisma.SubmissionWhereInput {
  const filters: Prisma.SubmissionWhereInput[] = [
    submissionScope(caller),
    LIVE_SUBMISSION,
    LINEUP_ROW,
  ];
  if (query.clientId)
    filters.push({ requirement: { clientId: query.clientId } });
  if (query.requirementId) filters.push({ requirementId: query.requirementId });
  if (query.postInterviewStatus)
    filters.push(lineupOutcomeWhere(query.postInterviewStatus));
  if (query.stage) filters.push({ stage: query.stage });
  if (query.label) filters.push(LINEUP_LABEL_WHERE[query.label]);
  if (query.q) filters.push(submissionSearch(query.q));
  if (query.billed !== undefined && canSeeLineupMoney(caller.role)) {
    filters.push(query.billed ? BILLED_SUBMISSION : { NOT: BILLED_SUBMISSION });
  }
  return { AND: filters };
}

/**
 * The money and labels of one Lineups row as the caller may see them (T-2471), with what is expected and not raised yet
 * apart from the raised payout (`ExpectedMoney`, T-2514).
 */
export type LineupMoney = ExpectedMoney & {
  /**
   * The live incentives of the joining in the caller's payout scope (a Recruiter their own); null with no joining or
   * no live incentive (T-2484: no payout is not a payout of ₹0).
   */
  payoutPaise: number | null;
  /** The job's approved payment days, else the client's credit days, else the agency default (`creditDaysFor`, T-2508; D-22475 line 8: every reader of the job); the client's terms, not the due day's basis (D-22496). */
  paymentTermsDays: number;
  /** Where those incentives stand, as on My incentives (T-2508, `incentivesStanding`); null with no payout. */
  payoutBucket: VendorEarningsBucket | null;
  /** The earliest due day of those due or overdue (`YYYY-MM-DD`, T-2496, T-2508); null with no payout, or while they wait for the client, are on hold or are paid. */
  dueOn: string | null;
  /** Days from today (India) to `dueOn`: 0 is today, negative is overdue; null with no `dueOn`. */
  dueInDays: number | null;
  /** The joining is the original of a replacement case not cancelled: a label for every role, no money (D-22496). */
  replacement: boolean;
  /**
   * The joining counts in a monthly slab of someone whose payout the caller reads (`slabJoiningIds`, T-2505, D-22505):
   * the slab pays per month, not per candidate, so the row has no amount of its own. Never an amount.
   */
  inMonthlySlab: boolean;
  clientFeePaise?: number | null;
  vendorPayoutPaise?: number | null;
  billed?: boolean;
  billable?: boolean;
  replacementDays?: number | null;
  replacementFor?: LineupReplacement['replacementFor'];
};

/** Days from `today` to `dueOn` (both `YYYY-MM-DD`; negative = overdue), null with no due day (T-2496). */
export function dueInDaysFrom(
  today: string,
  dueOn: string | null,
): number | null {
  return dueOn === null ? null : daysBetween(today, dueOn);
}

/**
 * Shapes one Lineups row's money for the caller's role (T-2471, D-22475 lines 6 and 11, D-22496), over
 * `shapeJoiningAmounts` (T-2464). Every role gets its own payout (null with no live incentive, T-2484), its due day and
 * days left (T-2496), the payment days and the Replacement label (a label, no money, D-22496). The client fee, the
 * vendor payout, Billed, Billable (T-2484) and the replacement terms (T-2515) are added for `canSeeLineupMoney` (Owner, Manager) only; for any other
 * role the keys are left out, never sent as null, so a Recruiter's row has no trace of them.
 */
export function shapeLineupMoney(
  role: Role,
  pieces: {
    hasJoining: boolean;
    /** The live incentives summed, or null when the joining has none in the caller's payout scope. */
    incentivePaise: number | null;
    paymentTermsDays: number | null;
    clientCreditDays: number | null;
    /** The agency's `invoices.defaultDueDays`. */
    defaultDueDays: number;
    clientFeePaise: number | null;
    vendorPayout: { amountPaise: number; adjustmentPaise: number } | null;
    billed: boolean;
    replacement: boolean;
    /** The replacement terms (`lineupReplacements`, T-2515); left out for a role that is not sent them. */
    terms?: LineupReplacement;
    /** The joining counts in a monthly slab the caller may know of (T-2505). */
    inMonthlySlab: boolean;
    /** The joining (`BILLABLE_JOINING`, T-2484) or the selection (`SELECTION_BILLABLE`, T-2505) is billable. */
    billable: boolean;
    /** Where the caller's live incentives on the joining stand (T-2508), or null with none. */
    payoutBucket: VendorEarningsBucket | null;
    /** The earliest `dueOn` of those due or overdue, or null (T-2496, T-2508). */
    dueOn: string | null;
    /** What the caller may expect on the joining and is not raised yet (`expectedMoneyOf`, T-2514). */
    expected: ExpectedMoney;
    /** Today in India (`YYYY-MM-DD`), for `dueInDays`. */
    today: string;
  },
): LineupMoney {
  const amounts = shapeJoiningAmounts({
    clientFeePaise: pieces.clientFeePaise,
    paymentTermsDays: pieces.paymentTermsDays,
    clientCreditDays: pieces.clientCreditDays,
    defaultDueDays: pieces.defaultDueDays,
    vendorPayout: pieces.vendorPayout,
    incentivePaise: pieces.incentivePaise,
  });
  const dueOn = pieces.hasJoining ? pieces.dueOn : null;
  const base: LineupMoney = {
    payoutPaise: pieces.hasJoining ? pieces.incentivePaise : null,
    paymentTermsDays: amounts.paymentTermsDays,
    payoutBucket: pieces.hasJoining ? pieces.payoutBucket : null,
    dueOn,
    dueInDays: dueInDaysFrom(pieces.today, dueOn),
    replacement: pieces.hasJoining && pieces.replacement,
    inMonthlySlab: pieces.hasJoining && pieces.inMonthlySlab,
    ...(pieces.hasJoining ? pieces.expected : NOTHING_EXPECTED),
  };
  if (!canSeeLineupMoney(role)) return base;
  return {
    ...base,
    clientFeePaise: amounts.clientFeePaise,
    vendorPayoutPaise: amounts.vendorPayoutPaise,
    billed: pieces.billed,
    billable: pieces.billable,
    replacementDays: pieces.terms?.replacementDays ?? null,
    replacementFor: pieces.terms?.replacementFor ?? null,
  };
}

/**
 * The joinings that are the original of a replacement case that is not cancelled (T-2471, D-22475 line 6): the
 * Replacement label of a Lineups row, staff and vendor portal alike (D-22496). `joiningIds` are one page's joinings
 * already read in the caller's scope, so the read is bounded by them.
 */
export async function replacedJoiningIds(
  db: PrismaService,
  joiningIds: readonly string[],
): Promise<Set<string>> {
  if (joiningIds.length === 0) return new Set();
  const cases = await db.replacementCase.findMany({
    where: {
      originalJoiningId: { in: [...joiningIds] },
      ...LIVE_REPLACEMENT_CASE,
    },
    select: { originalJoiningId: true },
    take: joiningIds.length,
  });
  return new Set(cases.map((c) => c.originalJoiningId));
}

/** The replacement terms of a Lineups row for the Owner and Managers (T-2515): what Joinings shows for the placement. */
export type LineupReplacement = {
  /** The period in days (`replacementDaysOf`): the snapshot taken at Joined, else the approved JD's; null for none. */
  replacementDays: number | null;
  /** The dropped placement this row's joining replaces; null when it replaces none. */
  replacementFor: { joiningId: string; candidateName: string } | null;
};

/**
 * The replacement terms of one page's rows (T-2515), read only for `canSeeLineupMoney`. `submissionIds` were already
 * read in the caller's scope, so the read is bounded by them.
 */
export async function lineupReplacements(
  db: PrismaService,
  submissionIds: readonly string[],
): Promise<Map<string, LineupReplacement>> {
  if (submissionIds.length === 0) return new Map();
  const rows = await db.submission.findMany({
    where: { id: { in: [...submissionIds] } },
    select: {
      id: true,
      requirement: { select: { approvalStatus: true, replacementDays: true } },
      joining: {
        select: {
          rateSnapshotAt: true,
          rateReplacementDays: true,
          replacementFor: REPLACEMENT_FOR,
        },
      },
    },
    take: submissionIds.length,
  });
  return new Map(
    rows.map((row) => [
      row.id,
      {
        replacementDays: replacementDaysOf(row.joining, row.requirement),
        replacementFor: replacementForOf(row.joining?.replacementFor ?? null),
      },
    ]),
  );
}

/** Throws 403 unless the caller owns the submission (the staff side of the remark by reference, T-2471). */
export function assertReferenceRemarkWriter(
  caller: Pick<SessionUser, 'id'>,
  ownerId: string,
): void {
  if (caller.id !== ownerId) throw new ForbiddenException(NOT_REFERENCE_WRITER);
}

/** Throws 403 unless the caller is the Owner or a Manager (the remark by manager, T-2471). */
export function assertManagerRemarkWriter(
  caller: Pick<SessionUser, 'role'>,
): void {
  if (!canWriteManagerRemark(caller.role)) {
    throw new ForbiddenException(NOT_MANAGER_REMARK_WRITER);
  }
}
