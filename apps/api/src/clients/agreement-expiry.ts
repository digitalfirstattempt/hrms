import type {
  ClientAgreementExpiryState,
  ClientAgreementStatus,
} from '@fa/shared';
import { daysBetween, fromDbDate } from '../common/date-only.js';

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
