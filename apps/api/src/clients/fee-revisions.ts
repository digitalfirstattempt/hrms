import { addDays } from '../common/date-only.js';

/** Why a requested effective date is refused, or null. A day already gone would change what past months were priced at (D-336). */
export function effectiveFromError(
  effectiveFrom: string,
  today: string,
): string | null {
  return effectiveFrom < today
    ? 'The effective date cannot be in the past. Past months keep the rate they were priced at.'
    : null;
}

/** The last day a revision applies, given the day the next one starts; null when none follows. */
export function endsOnBefore(nextFrom: string | null): string | null {
  return nextFrom === null ? null : addDays(nextFrom, -1);
}
