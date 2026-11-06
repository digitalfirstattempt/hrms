import { toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The versions in force on `day` (`YYYY-MM-DD`): not archived, active, started and not ended (T-900, D-357). A payslip reads
 * them on its pay period's last day, the cost preview on the month's last day, so both name the same version.
 */
export function employerCostInForce(
  day: string,
): Prisma.EmployerContributionComponentWhereInput {
  return {
    archivedAt: null,
    active: true,
    effectiveFrom: { lte: toDbDate(day) },
    OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDbDate(day) } }],
  };
}
