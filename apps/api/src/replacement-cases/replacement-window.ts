import { addDays, daysBetween } from '../common/date-only.js';
import {
  isInsideReplacementPeriod,
  lastDayInsideReplacementPeriod,
  replacementPeriodEnd,
} from '../common/replacement-period.js';

/**
 * The replacement period of a replacement joining (T-1650, FLOW-042, D-1181): it starts again from the replacement's
 * own joining date and keeps the length of the period the original placement was raised under. Null when the original
 * had no period.
 */
export function replacementWindowEnd(
  originalJoiningDay: string,
  originalEndsOn: string | null,
  replacementJoiningDay: string,
): string | null {
  if (originalEndsOn === null) return null;
  return addDays(
    replacementJoiningDay,
    daysBetween(originalJoiningDay, originalEndsOn),
  );
}

/** Days from `today` to the deadline; negative once it has passed. */
export function replacementDaysLeft(deadlineOn: string, today: string): number {
  return daysBetween(today, deadlineOn);
}

/** A `YYYY-MM-DD` day in words for a message, "3 Nov 2026". */
const DAY_WORDS = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const inWords = (day: string) => DAY_WORDS.format(new Date(`${day}T00:00:00Z`));

/**
 * Why a placement is not owed a replacement (T-2062, FLOW-041, D-2192), or null when it is: the clause is the
 * placement's replacement days (the joining's rate snapshot, else the approved JD), counted from the joining date, both
 * days included, the same end as the expected invoice's `replacementEndsOn`. The drop day must lie in that window
 * (`isInsideReplacementPeriod`, T-2439, D-22439: the end day counts as inside).
 */
export function clauseRefusal(
  joiningDay: string,
  dropDay: string | null,
  replacementDays: number | null,
): string | null {
  if (replacementDays === null) {
    return 'No replacement is owed: this job has no approved replacement days.';
  }
  if (dropDay === null) {
    return 'No replacement is owed: the drop date is not known. Enter it on the joining first.';
  }
  if (dropDay < joiningDay) {
    return `No replacement is owed: the candidate dropped on ${inWords(dropDay)}, before the joining date ${inWords(joiningDay)}.`;
  }
  const endsOn = replacementPeriodEnd(joiningDay, replacementDays);
  if (!isInsideReplacementPeriod(dropDay, joiningDay, endsOn)) {
    return `No replacement is owed: the candidate dropped on ${inWords(dropDay)}, after the ${replacementDays}-day replacement period ended on ${inWords(lastDayInsideReplacementPeriod(endsOn))}.`;
  }
  return null;
}

/**
 * The days a new case gets to find the replacement (T-1746, D-2360): the JD's live `replacementDays` when set (a Team
 * Lead's change only lands once the client's Manager or the Owner approves it), else the client's deadline days.
 */
export function deadlineDays(requirement: {
  replacementDays: number | null;
  client: { replacementDeadlineDays: number | null };
}): number | null {
  return (
    requirement.replacementDays ?? requirement.client.replacementDeadlineDays
  );
}
