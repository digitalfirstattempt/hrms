import {
  APPLICATION_CALL_STATUSES,
  isApplicationCallStatus,
  type ApplicationCallStatus,
  type Role,
} from '@fa/shared';
import { recordCallOutcome } from '../candidates/call-outcome-contact.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { notCovering } from '../common/vendor-row-lead.js';
import type { Prisma } from '../generated/prisma/client.js';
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
  db: Pick<Prisma.TransactionClient, 'submission'>,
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

/** One call to write on a partner application: the status, who made the call, when and the note. */
type PartnerCall = {
  submissionId: string;
  to: ApplicationCallStatus;
  changedById: string;
  note: string | null;
  /** When the call happened, for one logged before the submission existed (T-2543); left out = now. */
  at?: Date;
};

type Picked = { byId: string; at: Date };

/**
 * The one writer of `submissions.callStatus` and Picked by (T-2474, D-22472 pattern), inside the caller's transaction:
 * under a row lock it sets the status with who and when and logs a `submission_call_changes` row. The same status again
 * changes nothing and logs nothing, whatever the note (returns false). The first call also sets Picked by: its caller,
 * or `picked` when an earlier call already picked the candidate (T-2543).
 */
async function writePartnerCall(
  tx: Prisma.TransactionClient,
  call: PartnerCall,
  picked?: Picked,
): Promise<boolean> {
  // Row lock so two calls logged at once each read the `from` the other wrote. Always before the candidate's lock
  // (`recordCallOutcome`), the one order of these two tables (T-2542aa, D-22542a).
  await tx.$executeRaw`SELECT 1 FROM "submissions" WHERE "id" = ${call.submissionId} FOR UPDATE`;
  const before = await tx.submission.findUniqueOrThrow({
    where: { id: call.submissionId },
    select: { callStatus: true, pickedById: true },
  });
  if (before.callStatus === call.to) return false;
  const at = call.at ?? new Date();
  await tx.submission.update({
    where: { id: call.submissionId },
    data: {
      callStatus: call.to,
      callStatusAt: at,
      callStatusById: call.changedById,
      ...(before.pickedById === null && {
        pickedById: picked?.byId ?? call.changedById,
        pickedAt: picked?.at ?? at,
      }),
    },
  });
  await tx.submissionCallChange.create({
    data: {
      submissionId: call.submissionId,
      fromStatus: before.callStatus,
      toStatus: call.to,
      note: call.note,
      changedById: call.changedById,
      ...(call.at && { createdAt: call.at }),
    },
  });
  return true;
}

/**
 * Logs a call on a partner application (T-2474) through `writePartnerCall`. A real change is also copied to the
 * candidate's contact log in the same transaction (T-2494, D-22494, `recordCallOutcome`; submission locked first, then
 * the candidate), so Candidates shows it as the last outcome. Returns whether the status changed.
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
    const changed = await writePartnerCall(tx, {
      submissionId: change.submissionId,
      to: change.to,
      changedById: change.changedById,
      note: change.note,
    });
    if (!changed) return false;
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

/** The contacts that are a call status (T-2543): the four outcomes a partner application takes. */
export const CALL_STATUS_CONTACT = {
  outcome: { in: [...APPLICATION_CALL_STATUSES] },
} satisfies Prisma.CandidateContactWhereInput;

/**
 * Carries the call logged while a vendor's candidate was on no job onto its new submission (T-2543, D-22543), so the
 * partner row does not restart at Not called: the latest call status with its own caller, time and note, and Picked by =
 * whoever logged the first. Nothing when nobody called, or when another live submission stands: those calls are that
 * row's. The contact already exists, so none is written. Runs after the insert, whose key lock on the candidate waits for
 * a call being logged (`PartnerCandidatesService.setCallStatus` locks it), so that call is read here. Returns whether a
 * status was written.
 */
export async function carryPartnerCallStatus(
  tx: Prisma.TransactionClient,
  submission: { id: string; candidateId: string },
): Promise<boolean> {
  const { id, candidateId } = submission;
  const other = await tx.submission.findFirst({
    where: { AND: [LIVE_SUBMISSION, { candidateId, id: { not: id } }] },
    select: { id: true },
  });
  if (other) return false;
  const last = await tx.candidateContact.findFirst({
    where: { candidateId, ...CALL_STATUS_CONTACT },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { outcome: true, note: true, createdAt: true, contactedById: true },
  });
  if (!last || !isApplicationCallStatus(last.outcome)) return false;
  const first = await tx.candidateContact.findFirst({
    where: { candidateId, ...CALL_STATUS_CONTACT },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { createdAt: true, contactedById: true },
  });
  return writePartnerCall(
    tx,
    {
      submissionId: id,
      to: last.outcome,
      changedById: last.contactedById,
      at: last.createdAt,
      note: last.note,
    },
    first ? { byId: first.contactedById, at: first.createdAt } : undefined,
  );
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
