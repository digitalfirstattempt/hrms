/** Where a placement stands, as a recruiter reads it on their incentive row (T-2304, FLOW-049). */
export const INCENTIVE_JOINING_STATUSES = [
  'JOINED',
  'ACTIVE',
  'DROPPED',
  'REPLACED',
] as const;
export type IncentiveJoiningStatus =
  (typeof INCENTIVE_JOINING_STATUSES)[number];

/**
 * Dropped (`droppedOn` set) is Replaced once a replacement case for it is fulfilled; else Active once a manager
 * confirmed the joiner is working (`activeSince`); else Joined.
 */
export function joiningStatusOf(joining: {
  activeSince: Date | null;
  droppedOn: Date | null;
  replacementCases: readonly unknown[];
}): IncentiveJoiningStatus {
  if (joining.droppedOn) {
    return joining.replacementCases.length > 0 ? 'REPLACED' : 'DROPPED';
  }
  return joining.activeSince ? 'ACTIVE' : 'JOINED';
}
