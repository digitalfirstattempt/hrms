import { toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The versions in force on `day` (`YYYY-MM-DD`): not archived, active, started and not ended (T-900, D-357). A payslip reads
 * them on the last day of its month, the cost preview the same, so both name the same version.
 */
export function employerCostInForce(
  agencyId: string,
  day: string,
): Prisma.EmployerContributionComponentWhereInput {
  return {
    agencyId,
    archivedAt: null,
    active: true,
    effectiveFrom: { lte: toDbDate(day) },
    OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDbDate(day) } }],
  };
}
