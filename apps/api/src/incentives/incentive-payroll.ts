import {
  ConflictException,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { COUNTED_JOINING, INCENTIVE_CHANGED } from './incentive-sync.js';
import type { Prisma } from '../generated/prisma/client.js';

const logger = new Logger('IncentivePayroll');

/** The name of the one payslip earning line that carries a person's incentives. */
export const INCENTIVE_LINE_NAME = 'Incentives';
/** Sorts the incentive line after every earning component's own `sortOrder`. */
export const INCENTIVE_LINE_SORT_ORDER = 100_000;
/** Approved incentives one payroll run pays. More is a 422, never a quietly partial run. */
export const PAYABLE_INCENTIVES_MAX = 20_000;

/** What a person's payslip will pay for incentives: the rows and their sum. */
export type PayableIncentives = { ids: string[]; totalPaise: number };

/**
 * The approved, unpaid incentives each person is owed on the payslip of a month (T-783, D-119):
 * approved before `approvedBefore` (the start of the next month, India, so re-running an old month
 * never picks up an approval made later), and still a joining that counts (`JOINED_JOINING`) for the
 * per-joining kinds. A slab row is a month's total and has no joining to check.
 */
export async function payableIncentives(
  db: Pick<Prisma.TransactionClient, 'incentive'>,
  userIds: readonly string[],
  approvedBefore: Date,
): Promise<Map<string, PayableIncentives>> {
  const byPerson = new Map<string, PayableIncentives>();
  if (userIds.length === 0) return byPerson;
  const rows = await db.incentive.findMany({
    where: {
      status: 'APPROVED',
      // A held incentive (a drop, T-1748) is not owed yet.
      heldAt: null,
      recipientId: { in: [...userIds] },
      approvedAt: { lt: approvedBefore },
      OR: [{ joiningId: null }, { joining: COUNTED_JOINING }],
    },
    select: { id: true, recipientId: true, amountPaise: true },
    orderBy: { id: 'asc' },
    take: PAYABLE_INCENTIVES_MAX + 1,
  });
  if (rows.length > PAYABLE_INCENTIVES_MAX) {
    logger.warn(
      `Payable incentives refused: more than ${PAYABLE_INCENTIVES_MAX} rows (read ${rows.length}).`,
    );
    throw new UnprocessableEntityException(
      'Too many approved incentives to pay at once.',
    );
  }
  for (const row of rows) {
    const own = byPerson.get(row.recipientId) ?? { ids: [], totalPaise: 0 };
    own.ids.push(row.id);
    own.totalPaise += row.amountPaise;
    byPerson.set(row.recipientId, own);
  }
  return byPerson;
}

/**
 * Marks incentives paid on a payslip, in the run's own transaction: a guarded update on `APPROVED`
 * by id, so one paid by hand, cancelled or lapsed since it was read fails the whole run with a 409
 * (run again). One `PAID` event per row.
 */
export async function payIncentivesOnPayslip(
  tx: Prisma.TransactionClient,
  payslipId: string,
  ids: readonly string[],
  byId: string,
): Promise<void> {
  const { count } = await tx.incentive.updateMany({
    where: { id: { in: [...ids] }, status: 'APPROVED' },
    data: { status: 'PAID', paidVia: 'PAYSLIP', payslipId },
  });
  if (count !== ids.length) throw new ConflictException(INCENTIVE_CHANGED);
  await tx.incentiveEvent.createMany({
    data: ids.map((incentiveId) => ({
      incentiveId,
      kind: 'PAID' as const,
      fromStatus: 'APPROVED' as const,
      toStatus: 'PAID' as const,
      note: 'Paid on the payslip.',
      byId,
    })),
  });
}

/** Why an incentive goes back to approved when its payslip is voided. */
export const PAYSLIP_VOIDED_NOTE = 'The payslip that paid it was voided.';

/**
 * Takes the incentives a voided payslip paid back to `APPROVED` (T-783, D-119), in the void's
 * transaction, so the next payroll run pays them on the replacement payslip. One `REVERSED` event
 * per row.
 */
export async function releaseIncentivesOfPayslip(
  tx: Prisma.TransactionClient,
  payslipId: string,
  byId: string,
): Promise<void> {
  const paid = await tx.incentive.findMany({
    where: { payslipId, status: 'PAID' },
    select: { id: true },
  });
  if (paid.length === 0) return;
  await tx.incentive.updateMany({
    where: { payslipId, status: 'PAID' },
    data: { status: 'APPROVED', paidVia: null, payslipId: null },
  });
  await tx.incentiveEvent.createMany({
    data: paid.map((row) => ({
      incentiveId: row.id,
      kind: 'REVERSED' as const,
      fromStatus: 'PAID' as const,
      toStatus: 'APPROVED' as const,
      note: PAYSLIP_VOIDED_NOTE,
      byId,
    })),
  });
}
