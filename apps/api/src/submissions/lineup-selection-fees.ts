import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { indiaDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  requirementFee,
  SELECTION_FEE_SELECT,
} from '../invoices/selection-fee.js';
import {
  BILLABLE_JOINING,
  FEE_TOTAL_CAP,
  joiningMoneyTotal,
} from '../joinings/joinings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'reportsToId'>;

/** A submission for a client billed per selection (D-052). */
const PER_SELECTION: Prisma.SubmissionWhereInput = {
  requirement: { client: { feeModel: 'PER_SELECTION' } },
};

/** The rest: billed per joining, so priced through their joining. */
const NOT_PER_SELECTION: Prisma.SubmissionWhereInput = {
  requirement: { client: { feeModel: { not: 'PER_SELECTION' } } },
};

/**
 * A selection whose client fee is owed (T-2505, D-22505): the Prisma twin of the SELECTION branch of `billableItems`
 * (`invoices/billable-page.ts`), without its billing-days wait and its "not invoiced yet" (the Lineups total is what the
 * filter earns, D-22484, not what can be invoiced today). Change both together. Holds no scope builder; `AND` it next
 * to the caller's scope.
 */
export const SELECTION_BILLABLE: Prisma.SubmissionWhereInput = {
  AND: [
    { archivedAt: null, stage: { in: ['SELECTED', 'JOINED'] } },
    PER_SELECTION,
    { stageChanges: { some: { toStage: 'SELECTED' } } },
  ],
};

/** The client fee of one per-selection row and whether it is owed. */
export type SelectionFee = { feePaise: number | null; billable: boolean };

/**
 * The client fee of the page's per-selection rows (T-2505, D-22505), by submission: the invoice's own price
 * (`requirementFee` on the fee in force today), so the row and the filter total agree whether or not a joining exists.
 * Only rows with a fee to show: a billable selection, or a joining (a drop keeps its fee, not billable, D-22484 item 3).
 * One read bounded by `ids`, which must come from rows the caller already read in scope; call it for
 * `canSeeLineupMoney` roles only.
 */
export async function selectionFeesOf(
  prisma: PrismaService,
  revisions: FeeRevisionsService,
  ids: readonly string[],
): Promise<Map<string, SelectionFee>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.submission.findMany({
    where: {
      AND: [
        { id: { in: [...ids] } },
        PER_SELECTION,
        { OR: [SELECTION_BILLABLE, { joining: { isNot: null } }] },
      ],
    },
    select: {
      id: true,
      stage: true,
      archivedAt: true,
      stageChanges: {
        where: { toStage: 'SELECTED' },
        select: { id: true },
        take: 1,
      },
      requirement: { select: SELECTION_FEE_SELECT },
    },
  });
  await revisions.applyInForce(
    rows.map((row) => row.requirement.client),
    indiaDay(new Date()),
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        feePaise: requirementFee(row.requirement),
        // `SELECTION_BILLABLE` in memory.
        billable:
          row.archivedAt === null &&
          (row.stage === 'SELECTED' || row.stage === 'JOINED') &&
          row.stageChanges.length > 0,
      },
    ]),
  );
}

/** The Lineups fee total, or `capped` with no sum over `FEE_TOTAL_CAP`. */
export type LineupFeeTotal =
  | { clientFeePaise: number; capped: false }
  | { clientFeePaise: null; capped: true };

const CAPPED: LineupFeeTotal = { clientFeePaise: null, capped: true };

/**
 * The client fee of every billable placement of the Lineups filter (T-2505, D-22505, amends D-22484): the selections of
 * clients billed per selection (`SELECTION_BILLABLE`, priced by `requirementFee`) plus the billable joinings of the
 * others (`joiningMoneyTotal`). The two sides split on the client's fee model, so a selection that also has a joining
 * counts once, by the selection rule, like the billable list. Together they price at most `FEE_TOTAL_CAP` placements:
 * over it the answer is `capped`, never a partial sum. Null for a role that may not see the money.
 */
export async function lineupFeeTotal(
  prisma: PrismaService,
  revisions: FeeRevisionsService,
  caller: Caller,
  where: Prisma.SubmissionWhereInput,
): Promise<LineupFeeTotal | null> {
  const joinings: Prisma.JoiningWhereInput = {
    submission: { AND: [where, NOT_PER_SELECTION] },
  };
  const [selections, joiningCount] = await Promise.all([
    prisma.submission.findMany({
      where: { AND: [where, SELECTION_BILLABLE] },
      select: { requirement: { select: SELECTION_FEE_SELECT } },
      orderBy: { id: 'asc' },
      take: FEE_TOTAL_CAP + 1,
    }),
    prisma.joining.count({ where: { AND: [joinings, BILLABLE_JOINING] } }),
  ]);
  if (selections.length + joiningCount > FEE_TOTAL_CAP) return CAPPED;
  const [joined] = await Promise.all([
    joiningMoneyTotal(prisma, revisions, caller, joinings),
    revisions.applyInForce(
      selections.map((row) => row.requirement.client),
      indiaDay(new Date()),
    ),
  ]);
  if (joined === null) return null;
  if (joined.capped) return CAPPED;
  let clientFeePaise = joined.clientFeePaise;
  for (const row of selections) {
    clientFeePaise += requirementFee(row.requirement) ?? 0;
  }
  return { clientFeePaise, capped: false };
}
