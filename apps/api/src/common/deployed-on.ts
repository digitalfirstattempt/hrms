import type { Prisma } from '../generated/prisma/client.js';
import { toDbDate } from './date-only.js';

/**
 * A person deployed on the India day `day` (`YYYY-MM-DD`): the deployment is active, has started and has not passed its end date.
 * The one rule behind every "N deployed" (D-22508b): an active deployment past its end date is not marked ended by itself.
 */
export function deployedOn(day: string) {
  const date = toDbDate(day);
  return {
    status: 'ACTIVE',
    startsOn: { lte: date },
    OR: [{ endsOn: null }, { endsOn: { gte: date } }],
  } satisfies Prisma.EmployeeDeploymentWhereInput;
}

/** The same rule for a row already read. */
export function isDeployedOn(
  deployment: { status: string; startsOn: Date; endsOn: Date | null },
  day: string,
): boolean {
  const date = toDbDate(day);
  return (
    deployment.status === 'ACTIVE' &&
    deployment.startsOn <= date &&
    (deployment.endsOn === null || deployment.endsOn >= date)
  );
}
