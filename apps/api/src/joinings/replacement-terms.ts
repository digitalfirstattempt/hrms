import type { Prisma } from '../generated/prisma/client.js';

/** The dropped placement a joining replaces (T-2464): its id and candidate's name. */
export const REPLACEMENT_FOR = {
  select: {
    originalJoining: {
      select: {
        id: true,
        submission: { select: { candidate: { select: { name: true } } } },
      },
    },
  },
} as const satisfies Prisma.Joining$replacementForArgs;

/** `REPLACEMENT_FOR` as Joinings and Lineups send it (T-2515). */
export function replacementForOf(
  row: Prisma.ReplacementCaseGetPayload<typeof REPLACEMENT_FOR> | null,
): { joiningId: string; candidateName: string } | null {
  return row
    ? {
        joiningId: row.originalJoining.id,
        candidateName: row.originalJoining.submission.candidate.name,
      }
    : null;
}

/**
 * The replacement period of a placement in days, on Joinings and Lineups (T-2361, T-2515), the rule of `commercialFor`:
 * the snapshot taken at Joined, else the live value of an approved JD, else null.
 */
export function replacementDaysOf(
  joining: {
    rateSnapshotAt: Date | null;
    rateReplacementDays?: number | null;
  } | null,
  requirement: { approvalStatus: string; replacementDays?: number | null },
): number | null {
  if (joining?.rateSnapshotAt) return joining.rateReplacementDays ?? null;
  return requirement.approvalStatus === 'APPROVED'
    ? (requirement.replacementDays ?? null)
    : null;
}
