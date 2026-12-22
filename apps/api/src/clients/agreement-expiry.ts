import type {
  ClientAgreementExpiryState,
  ClientAgreementStatus,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  toDbDate,
} from '../common/date-only.js';

/**
 * Where an agreement stands against its expiry date (T-832, D-226), from India's today and the
 * Owner's `clients.contractAlertDays` window. A terminated agreement has nothing left to expire.
 * `daysLeft` is negative once expired and null with no expiry date.
 */
export function agreementExpiry(
  agreement: { status: ClientAgreementStatus; expiresOn: Date | null },
  today: string,
  windowDays: number,
): { state: ClientAgreementExpiryState; daysLeft: number | null } {
  if (!agreement.expiresOn || agreement.status === 'TERMINATED') {
    return { state: 'NONE', daysLeft: null };
  }
  const daysLeft = daysBetween(today, fromDbDate(agreement.expiresOn));
  if (daysLeft < 0) return { state: 'EXPIRED', daysLeft };
  return { state: daysLeft <= windowDays ? 'EXPIRING' : 'OK', daysLeft };
}

/**
 * The renewal worklist's "still to decide" rule (T-908, D-364), as a Prisma filter: an agreement that
 * is not terminated, has an expiry day on or before `today + windowDays` (so `EXPIRING` and
 * `EXPIRED` of `agreementExpiry`, change both together) and has no standing decision. A RENEWED
 * agreement counts again once its new expiry comes into the window; NOT_RENEWING and LAPSED do not.
 */
export function renewalOpenWhere(
  today: string,
  windowDays: number,
): Prisma.ClientAgreementWhereInput {
  return {
    archivedAt: null,
    // A closed client has nothing left to renew, like the client's own contract date (D-113).
    client: { archivedAt: null, status: { not: 'CLOSED' } },
    status: { not: 'TERMINATED' },
    expiresOn: { lte: toDbDate(addDays(today, windowDays)) },
    OR: [{ renewalStatus: null }, { renewalStatus: 'RENEWED' }],
  };
}
