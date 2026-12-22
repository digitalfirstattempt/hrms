import type { Prisma } from '../generated/prisma/client.js';
import { overrideApproved } from './rate-snapshot.js';

/** The requirement columns `requirementFee` prices from. */
export const SELECTION_FEE_SELECT = {
  approvalStatus: true,
  commercialStatus: true,
  feePaise: true,
  client: { select: { id: true, feePaise: true } },
} satisfies Prisma.RequirementSelect;

/**
 * The fee a requirement is billed at: its own, else the client's (D-038). Its own counts only while its fee override is
 * in force (`overrideApproved`: the job released and the override approved, D-2451, T-2508). The price of a per-selection invoice line and of the same row on Lineups (T-2505, D-22505);
 * set the client's fee in force first (`FeeRevisionsService.applyInForce`).
 */
export function requirementFee(requirement: {
  approvalStatus: string;
  commercialStatus: string;
  feePaise: number | null;
  client: { feePaise: number | null };
}): number | null {
  const own = overrideApproved(requirement) ? requirement.feePaise : null;
  return own ?? requirement.client.feePaise;
}

/** A submission for a client billed per selection (D-052). */
export const PER_SELECTION: Prisma.SubmissionWhereInput = {
  requirement: { client: { feeModel: 'PER_SELECTION' } },
};

/** The rest: billed per joining, so priced and billed through their joining. */
export const NOT_PER_SELECTION: Prisma.SubmissionWhereInput = {
  requirement: { client: { feeModel: { not: 'PER_SELECTION' } } },
};

/** The stages at which a per-selection client owes the fee. */
const SELECTION_BILLABLE_STAGES = ['SELECTED', 'JOINED'] as const;

/**
 * A selection whose client fee is owed (T-2505, D-22505): the Prisma twin of the SELECTION branch of `billableItems`
 * (`invoices/billable-page.ts`), without its billing-days wait and its "not invoiced yet" (the Lineups and Joinings totals are what the
 * filter earns, D-22484, not what can be invoiced today). Change both together. Holds no scope builder; `AND` it next
 * to the caller's scope.
 */
export const SELECTION_BILLABLE: Prisma.SubmissionWhereInput = {
  AND: [
    { archivedAt: null, stage: { in: [...SELECTION_BILLABLE_STAGES] } },
    PER_SELECTION,
    { stageChanges: { some: { toStage: 'SELECTED' } } },
  ],
};

/** The submission columns `selectionBillable` reads. */
export const SELECTION_BILLABLE_SELECT = {
  stage: true,
  archivedAt: true,
  stageChanges: {
    where: { toStage: 'SELECTED' },
    select: { id: true },
    take: 1,
  },
} satisfies Prisma.SubmissionSelect;

/** `SELECTION_BILLABLE` in memory, for a submission already known to be of a client billed per selection. */
export function selectionBillable(
  row: Prisma.SubmissionGetPayload<{
    select: typeof SELECTION_BILLABLE_SELECT;
  }>,
): boolean {
  return (
    row.archivedAt === null &&
    SELECTION_BILLABLE_STAGES.some((stage) => stage === row.stage) &&
    row.stageChanges.length > 0
  );
}
