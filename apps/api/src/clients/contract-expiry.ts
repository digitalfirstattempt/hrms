import { BadRequestException } from '@nestjs/common';
import type { ClientStatus } from '@fa/shared';
import {
  addDays,
  daysBetween,
  fromDbDate,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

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

/**
 * Whole India days until the contract ends while the alert applies, else `null`. A contract ending
 * today or within `alertDays` (the Owner's setting `clients.contractAlertDays`, T-791) raises the
 * alert (T-773, D-113). A client that is closed or archived has nothing left to renew, so it never raises
 * it. Screens read `contractEnd` (`contract-worklist.ts`), which puts the client's agreements first.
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
