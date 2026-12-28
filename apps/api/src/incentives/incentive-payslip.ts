import { fromDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { IncentivePayslip } from './dto/incentive.response.js';

/** What `incentivePayslip` reads of the payslip that paid an incentive, with its latest bank payment that stands. */
export const INCENTIVE_PAYSLIP_SELECT = {
  id: true,
  code: true,
  archivedAt: true,
  disbursementState: true,
  disbursements: {
    where: { status: 'PAID' },
    orderBy: [{ paidOn: 'desc' }, { id: 'asc' }],
    take: 1,
    select: { paidOn: true },
  },
} as const satisfies Prisma.PayslipSelect;

/**
 * The payslip on an incentive row (T-2563). Payroll marks an incentive PAID when the run writes the payslip, while the
 * money leaves the bank later, so `paidOn` is the bank day of the payment that completed the payslip and is null until
 * the net is paid in full (`disbursementState`), after a reversal and on a voided payslip. Never the run's own time.
 */
export function incentivePayslip(
  payslip: Prisma.PayslipGetPayload<{
    select: typeof INCENTIVE_PAYSLIP_SELECT;
  }>,
): IncentivePayslip {
  const { id, code, archivedAt, disbursementState, disbursements } = payslip;
  const paid = archivedAt === null && disbursementState === 'PAID';
  return {
    id,
    code,
    state: disbursementState,
    paidOn: paid ? fromDbDate(disbursements[0]?.paidOn ?? null) : null,
  };
}
