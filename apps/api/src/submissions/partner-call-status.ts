import {
  isApplicationCallStatus,
  type ApplicationCallStatus,
  type Role,
} from '@fa/shared';
import { recordCallOutcome } from '../candidates/call-outcome-contact.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { notCovering } from '../common/vendor-row-lead.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SubmissionCallChangePage } from './dto/submission.response.js';

/** The 403 for someone who reads a partner application but is not its recruiter, on its job, or a manager (T-2474). */
export const PARTNER_CALL_FORBIDDEN =
  'Only the recruiter of this partner application, the team on its job or a manager can log a call.';

type Caller = { id: string; role: Role };

/** What decides who may log a call on one partner application row. */
export type PartnerCallRow = {
  id: string;
  owner: { id: string };
  requirement: { id: string };
  candidate: { vendor: { id: string } | null };
};

/**
 * Who may log a call on a partner application the caller already reads (T-2474, D-22475 line 4, D-22474): the Owner
 * and a Manager on any one in their partner scope; a TL or Recruiter only as its owner or as one of the people put on
 * its requirement (`requirement_assignments`; a temporary cover does not count). Every other role, and every staff
 * submission, is refused.
 */
export function mayLogPartnerCall(
  caller: Caller,
  row: PartnerCallRow,
  assignedRequirementIds: ReadonlySet<string>,
): boolean {
  if (row.candidate.vendor === null) return false;
  switch (caller.role) {
    case 'BOSS':
    case 'MANAGER':
      return true;
    case 'TL':
    case 'RECRUITER':
      return (
        row.owner.id === caller.id ||
        assignedRequirementIds.has(row.requirement.id)
      );
    default:
      return false;
  }
}

/**
 * The ids of the rows (one page, already read in scope) the caller may log a call on. A TL or Recruiter costs one
 * `requirement_assignments` read bounded by the page's partner rows; nothing is read for a page without one.
 */
export async function partnerCallRights(
  db: PrismaService,
  caller: Caller,
  rows: PartnerCallRow[],
): Promise<Set<string>> {
  const partner = rows.filter((row) => row.candidate.vendor !== null);
  let assigned = new Set<string>();
  const needsAssignments =
    (caller.role === 'TL' || caller.role === 'RECRUITER') &&
    partner.some((row) => row.owner.id !== caller.id);
  if (needsAssignments) {
    const requirementIds = [
      ...new Set(partner.map((row) => row.requirement.id)),
    ];
    const found = await db.requirementAssignment.findMany({
      where: {
        userId: caller.id,
        requirementId: { in: requirementIds },
        requirement: notCovering(caller.id),
      },
      select: { requirementId: true },
    });
    assigned = new Set(found.map((a) => a.requirementId));
  }
  return new Set(
    partner
      .filter((row) => mayLogPartnerCall(caller, row, assigned))
      .map((row) => row.id),
  );
}

type Person = { id: string; name: string };

/** Who set the latest call status and who picked one submission (T-2474). */
export type PartnerCallPeople = {
  callStatusBy: Person | null;
  pickedBy: Person | null;
};

/** What a submission response adds about calls: whether the caller may log one, and the people. */
export type PartnerCallExtras = {
  canLogCall: boolean;
  people?: PartnerCallPeople;
};

export const NO_CALL_EXTRAS: PartnerCallExtras = { canLogCall: false };

/**
 * Who set the latest call status and who picked each row that has either (T-2474), read apart from the submission
 * select (two more user relations there ran the API typecheck out of heap). Bounded by the page: one read by the ids of
 * rows already read in scope, none when no row was called.
 */
export async function partnerCallPeople(
  db: PrismaService,
  rows: { id: string; callStatusAt: Date | null; pickedAt: Date | null }[],
): Promise<Map<string, PartnerCallPeople>> {
  const ids = rows
    .filter((row) => row.callStatusAt != null || row.pickedAt != null)
    .map((row) => row.id);
  if (ids.length === 0) return new Map();
  const found = await db.submission.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      callStatusBy: { select: { id: true, name: true } },
      pickedBy: { select: { id: true, name: true } },
    },
  });
  return new Map(
    found.map((row) => [
      row.id,
      { callStatusBy: row.callStatusBy, pickedBy: row.pickedBy },
    ]),
  );
}

/**
 * The one writer of a partner application's call status (T-2474, D-22472 pattern): under a row lock it sets the status
 * with who and when and logs a `submission_call_changes` row. The same status again changes nothing and logs nothing,
 * whatever the note (returns false). The first call also sets Picked by. A real change is also copied to the
 * candidate's contact log in the same transaction (T-2494, D-22494, `recordCallOutcome`; submission locked first, then
 * the candidate), so Candidates shows it as the last outcome.
 */
export async function setPartnerCallStatus(
  db: PrismaService,
  change: {
    submissionId: string;
    candidateId: string;
    agencyId: string;
    to: ApplicationCallStatus;
    changedById: string;
    note: string | null;
  },
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    // Row lock so two calls logged at once each read the `from` the other wrote.
    await tx.$executeRaw`SELECT 1 FROM "submissions" WHERE "id" = ${change.submissionId} FOR UPDATE`;
    const before = await tx.submission.findUniqueOrThrow({
      where: { id: change.submissionId },
      select: { callStatus: true, pickedById: true },
    });
    if (before.callStatus === change.to) return false;
    const now = new Date();
    await tx.submission.update({
      where: { id: change.submissionId },
      data: {
        callStatus: change.to,
        callStatusAt: now,
        callStatusById: change.changedById,
        ...(before.pickedById === null && {
          pickedById: change.changedById,
          pickedAt: now,
        }),
      },
    });
    await tx.submissionCallChange.create({
      data: {
        submissionId: change.submissionId,
        fromStatus: before.callStatus,
        toStatus: change.to,
        note: change.note,
        changedById: change.changedById,
      },
    });
    await recordCallOutcome(tx, {
      candidateId: change.candidateId,
      agencyId: change.agencyId,
      status: change.to,
      contactedById: change.changedById,
      note: change.note,
    });
    return true;
  });
}

/** The calls logged on one partner application the caller reads (T-2474), newest first, paged. */
export async function partnerCallLog(
  db: PrismaService,
  submissionId: string,
  query: PaginationQuery,
): Promise<SubmissionCallChangePage> {
  const where = { submissionId };
  const [rows, total] = await db.$transaction(
    [
      db.submissionCallChange.findMany({
        where,
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          note: true,
          createdAt: true,
          changedBy: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      db.submissionCallChange.count({ where }),
    ],
    READ_TRANSACTION,
  );
  return {
    // The CHECK keeps every row to the four statuses; the guard only narrows the enum type.
    items: rows.flatMap((r) =>
      isApplicationCallStatus(r.toStatus)
        ? [
            {
              ...r,
              fromStatus:
                r.fromStatus !== null && isApplicationCallStatus(r.fromStatus)
                  ? r.fromStatus
                  : null,
              toStatus: r.toStatus,
              createdAt: r.createdAt.toISOString(),
            },
          ]
        : [],
    ),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
