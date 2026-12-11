import { BadRequestException } from '@nestjs/common';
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

const CONTRACT_DATES_ORDER =
  'The contract end date cannot be before its start date.';

/** A contract that ends before it starts is refused; either date may be missing. The one check for the client edit and the renewal's "also move" (T-773, T-1122). */
export function assertContractOrder(
  startsOn: string | null | undefined,
  endsOn: string | null | undefined,
): void {
  if (startsOn && endsOn && endsOn < startsOn) {
    throw new BadRequestException(CONTRACT_DATES_ORDER);
  }
}

/** The most clients the dashboard alert lists; the clients list has the rest. */
const ALERT_LISTED = 5;

/**
 * Whole India days until the contract ends while the alert applies, else `null`. A contract ending
 * today or within `alertDays` (the Owner's setting `clients.contractAlertDays`, T-791) raises the
 * alert (T-773, D-113): the "Contract ends in N days" chip and the dashboard tile. A client that is
 * closed or archived has nothing left to renew, so it never raises it.
 */
export function contractEndsInDays(
  client: {
    status: ClientStatus;
    archivedAt: Date | null;
    contractEndsOn: Date | null;
  },
  today: string,
  alertDays: number,
): number | null {
  if (!client.contractEndsOn || client.archivedAt || client.status === 'CLOSED')
    return null;
  const days = daysBetween(today, fromDbDate(client.contractEndsOn));
  return days >= 0 && days <= alertDays ? days : null;
}

/** The same rule as `contractEndsInDays`, as a Prisma filter. */
export function contractAlertWhere(
  today: string,
  alertDays: number,
): Prisma.ClientWhereInput {
  return {
    archivedAt: null,
    status: { not: 'CLOSED' },
    contractEndsOn: {
      gte: toDbDate(today),
      lte: toDbDate(addDays(today, alertDays)),
    },
  };
}

/** The dashboard alert for `caller`'s clients: how many, and the ones ending soonest. */
export async function contractsEnding(
  db: Prisma.TransactionClient,
  caller: Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>,
  today: string,
  alertDays: number,
): Promise<ContractsEnding> {
  const where: Prisma.ClientWhereInput = {
    AND: [clientScope(caller), contractAlertWhere(today, alertDays)],
  };
  const rows = await db.client.findMany({
    where,
    select: { id: true, code: true, name: true, contractEndsOn: true },
    orderBy: [{ contractEndsOn: 'asc' }, { code: 'asc' }],
    take: ALERT_LISTED,
  });
  const total = await db.client.count({ where });
  return {
    withinDays: alertDays,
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
