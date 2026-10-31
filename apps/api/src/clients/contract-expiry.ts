import type { ClientStatus } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ContractsEnding } from './dto/contracts-ending.response.js';

/**
 * A contract ending today or within this many days raises the alert (T-773, D-113): the "Contract
 * ends in N days" chip on the clients list and the dashboard tile. A client that is closed or
 * archived has nothing left to renew, so it never raises it.
 */
export const CONTRACT_ALERT_DAYS = 7;

/** The most clients the dashboard alert lists; the clients list has the rest. */
const ALERT_LISTED = 5;

/** Whole India days until the contract ends while the alert applies (0 to `CONTRACT_ALERT_DAYS`), else `null`. */
export function contractEndsInDays(
  client: {
    status: ClientStatus;
    archivedAt: Date | null;
    contractEndsOn: Date | null;
  },
  today: string,
): number | null {
  if (!client.contractEndsOn || client.archivedAt || client.status === 'CLOSED')
    return null;
  const days = daysBetween(today, fromDbDate(client.contractEndsOn));
  return days >= 0 && days <= CONTRACT_ALERT_DAYS ? days : null;
}

/** The same rule as `contractEndsInDays`, as a Prisma filter. */
function contractAlertWhere(today: string): Prisma.ClientWhereInput {
  return {
    archivedAt: null,
    status: { not: 'CLOSED' },
    contractEndsOn: {
      gte: toDbDate(today),
      lte: toDbDate(addDays(today, CONTRACT_ALERT_DAYS)),
    },
  };
}

/** The dashboard alert for `caller`'s clients: how many, and the ones ending soonest. */
export async function contractsEnding(
  db: Prisma.TransactionClient,
  caller: Pick<SessionUser, 'id' | 'role' | 'reportsToId'>,
  today: string,
): Promise<ContractsEnding> {
  const where: Prisma.ClientWhereInput = {
    AND: [clientScope(caller), contractAlertWhere(today)],
  };
  const rows = await db.client.findMany({
    where,
    select: { id: true, code: true, name: true, contractEndsOn: true },
    orderBy: [{ contractEndsOn: 'asc' }, { code: 'asc' }],
    take: ALERT_LISTED,
  });
  const total = await db.client.count({ where });
  return {
    withinDays: CONTRACT_ALERT_DAYS,
    total,
    // The filter keeps only clients with an end date; `flatMap` narrows the type.
    items: rows.flatMap(({ contractEndsOn, ...row }) => {
      if (!contractEndsOn) return [];
      const endsOn = fromDbDate(contractEndsOn);
      return [
        {
          ...row,
          contractEndsOn: endsOn,
          daysLeft: daysBetween(today, endsOn),
        },
      ];
    }),
  };
}
