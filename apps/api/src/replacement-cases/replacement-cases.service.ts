import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  joiningsReach,
  linkedJoiningsShown,
} from '../joinings/joinings-reach.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { PaginationQuery, pageArgs } from '../common/pagination.query.js';
import {
  isUniqueViolation,
  isUniqueViolationOn,
} from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  cancelReplacementPayout,
  capEarlierPayouts,
  lockLaterSeat,
  lockReplacementVendor,
  originalPayoutStands,
  reduceReplacementPayout,
  settleLaterPayouts,
  releaseDropHold,
} from '../vendor-payouts/payout-sync.js';
import {
  INCENTIVE_SIDES,
  lapseReplacementIncentives,
  originalIncentiveStands,
  SLAB_SEAT_REASON,
  releaseIncentiveHold,
} from '../incentives/incentive-sync.js';
import { seatFrom } from '../incentives/seat-earner.js';
import { loadLinkedSlabs } from '../incentives/slab-seat.js';
import { staffMailError } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CancelReplacementCaseDto } from './dto/cancel-replacement-case.dto.js';
import type { ListReplacementCasesQuery } from './dto/list-replacement-cases.query.js';
import type {
  ReplacementCasePage,
  ReplacementCaseResponse,
} from './dto/replacement-case.response.js';
import type { ReplacementReminderAttemptPage } from './dto/replacement-reminder-email.response.js';
import { commercialFor } from '../invoices/rate-snapshot.js';
import {
  clauseRefusal,
  deadlineDays,
  replacementDaysLeft,
  replacementWindowEnd,
} from './replacement-window.js';

type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'reportsToId' | 'agencyId' | 'recordScope' | 'branch'
>;

const JOINING_BRIEF = {
  id: true,
  joiningDate: true,
  submission: {
    select: {
      candidate: { select: { id: true, code: true, name: true } },
      requirement: {
        select: {
          client: {
            select: { id: true, code: true, name: true },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

const CASE_SELECT = {
  id: true,
  status: true,
  deadlineOn: true,
  note: true,
  createdAt: true,
  closedAt: true,
  openedBy: { select: { id: true, name: true } },
  reminderEmails: {
    where: { status: 'SENT' },
    select: {
      createdAt: true,
      toEmails: true,
      sentBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 1,
  },
  originalJoining: {
    select: {
      ...JOINING_BRIEF,
      submission: {
        select: {
          ...JOINING_BRIEF.submission.select,
          // Whose candidate it was: they owe the replacement (T-2506).
          owner: { select: { id: true, name: true } },
          candidate: {
            select: {
              ...JOINING_BRIEF.submission.select.candidate.select,
              vendor: { select: { id: true, code: true, name: true } },
            },
          },
        },
      },
      // The period the original placement was raised under (T-995): the stored end of its latest payout. A drop may
      // have cancelled the payout, which keeps its end.
      vendorPayouts: {
        where: { replacementEndsOn: { not: null } },
        select: { replacementEndsOn: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  },
  replacementJoining: { select: JOINING_BRIEF },
} satisfies Prisma.ReplacementCaseSelect;

type CaseRow = Prisma.ReplacementCaseGetPayload<{
  select: typeof CASE_SELECT;
}>;
type JoiningRow = Prisma.JoiningGetPayload<{ select: typeof JOINING_BRIEF }>;

const NOT_FOUND = 'This replacement case was not found.';
const JOINING_NOT_FOUND = 'This joining was not found.';

function joiningOf(row: JoiningRow) {
  return {
    id: row.id,
    joiningDate: fromDbDate(row.joiningDate),
    candidate: row.submission.candidate,
  };
}

/** The dropped placement with its recruiter and vendor; `vendor` sits next to `candidate`, never inside it (T-2506). */
function originalOf(row: CaseRow['originalJoining']) {
  const { vendor, ...candidate } = row.submission.candidate;
  return {
    id: row.id,
    joiningDate: fromDbDate(row.joiningDate),
    candidate,
    recruiter: row.submission.owner,
    vendor,
  };
}

/** `linkedShown` says whether the caller may be told of the replacement's joining (`linkedJoiningsShown`, T-2486a). */
function toResponse(
  row: CaseRow,
  today: string,
  linkedShown: (joiningId: string) => boolean,
): ReplacementCaseResponse {
  const deadlineOn = fromDbDate(row.deadlineOn);
  const open = row.status === 'OPEN';
  const daysLeft = open ? replacementDaysLeft(deadlineOn, today) : null;
  const originalEnds = row.originalJoining.vendorPayouts[0]?.replacementEndsOn;
  return {
    id: row.id,
    status: row.status,
    client: row.originalJoining.submission.requirement.client,
    originalJoining: originalOf(row.originalJoining),
    replacementJoining:
      row.replacementJoining && linkedShown(row.replacementJoining.id)
        ? joiningOf(row.replacementJoining)
        : null,
    deadlineOn,
    daysLeft,
    overdue: daysLeft !== null && daysLeft < 0,
    replacementEndsOn: row.replacementJoining
      ? replacementWindowEnd(
          fromDbDate(row.originalJoining.joiningDate),
          originalEnds ? fromDbDate(originalEnds) : null,
          fromDbDate(row.replacementJoining.joiningDate),
        )
      : null,
    note: row.note,
    lastReminder: row.reminderEmails[0]
      ? {
          at: row.reminderEmails[0].createdAt.toISOString(),
          by: row.reminderEmails[0].sentBy,
          to: row.reminderEmails[0].toEmails,
        }
      : null,
    openedBy: row.openedBy,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

export const REPLACEMENT_LEFT =
  'The replacement is no longer at Joined. Reload and pick another joining.';
const CASE_EXISTS = 'A replacement case is already open for this joining.';
export const NEVER_JOINED =
  'No replacement is owed: the candidate never joined.';
export const NOT_DROPPED =
  'Only a candidate who has dropped needs a replacement.';
export const NO_DEADLINE_DAYS =
  "Set this client's replacement deadline days first.";

/** A dropped placement inside its replacement clause: `YYYY-MM-DD` days and the clause's length in days. */
export type DroppedPlacement = {
  joiningId: string;
  joiningDay: string;
  dropDay: string;
  replacementDays: number;
};

/** What `openReplacementCase` did: opened one, found no joining, refused with the reason, or found a case already. */
export type CaseOpening =
  | {
      status: 'OPENED';
      caseId: string;
      deadlineOn: string;
      /** The placement the case is for, as the clause read it; the drop payout rule works on it (T-2367). */
      placement: DroppedPlacement;
    }
  | { status: 'NOT_FOUND' }
  | {
      status: 'REFUSED';
      reason: string;
      /**
       * The joining, and whether the clause itself refused (the drop day is outside the period, unknown, or the job has
       * no approved replacement days), not the stage or a missing deadline: a drop-day correction then cancels an open case.
       */
      joiningId: string;
      outsideClause: boolean;
    }
  | {
      status: 'EXISTS';
      /** The placement as the clause reads it now: a drop-day correction works the drop rule out again on it. */
      placement: DroppedPlacement;
    };

/**
 * Opens the replacement case of the one joining `where` finds (T-1650, T-2062; shared with the drop after joining,
 * T-2365, D-22365): the candidate must have joined and be Dropped, the drop day (the joining's `droppedOn`, else the day of the move to
 * Dropped) inside the clause (`clauseRefusal`) and a deadline known (`deadlineDays`). The deadline is today (India)
 * plus those days and `openedById` opens it. Never a second case: a case not cancelled for the joining, or one written
 * meanwhile (the partial unique index), is `EXISTS`. Throws nothing of its own; the caller turns a status into a 4xx
 * or ignores it. Inside a transaction a unique violation aborts it, so the drop hook runs this in a savepoint.
 */
export async function openReplacementCase(
  db: Prisma.TransactionClient,
  where: Prisma.JoiningWhereInput,
  openedById: string,
  now: Date,
): Promise<CaseOpening> {
  const joining = await db.joining.findFirst({
    where,
    select: {
      id: true,
      joiningDate: true,
      droppedOn: true,
      rateSnapshotAt: true,
      rateFeePaise: true,
      rateFeePercentBp: true,
      rateReplacementDays: true,
      submission: {
        select: {
          stage: true,
          requirement: {
            select: {
              approvalStatus: true,
              feePaise: true,
              feePercentBp: true,
              replacementDays: true,
              client: { select: { replacementDeadlineDays: true } },
            },
          },
          // Any move to Joined: nobody who never joined is replaced (T-2508, D-22508a).
          _count: {
            select: { stageChanges: { where: { toStage: 'JOINED' } } },
          },
          // The move to Dropped: the drop day of a placement dropped before the joining kept one (T-2062).
          stageChanges: {
            where: { toStage: 'DROPPED' },
            select: { createdAt: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      },
    },
  });
  if (!joining) return { status: 'NOT_FOUND' };
  if (joining.submission.stage !== 'DROPPED') {
    return {
      status: 'REFUSED',
      reason: NOT_DROPPED,
      joiningId: joining.id,
      outsideClause: false,
    };
  }
  if (joining.submission._count.stageChanges === 0) {
    return {
      status: 'REFUSED',
      reason: NEVER_JOINED,
      joiningId: joining.id,
      outsideClause: false,
    };
  }
  const droppedAt = joining.submission.stageChanges[0]?.createdAt;
  const dropDay = joining.droppedOn
    ? fromDbDate(joining.droppedOn)
    : droppedAt
      ? indiaDay(droppedAt)
      : null;
  const { replacementDays, jdApproved } = commercialFor(
    joining,
    joining.submission.requirement,
  );
  const refusal = clauseRefusal(
    fromDbDate(joining.joiningDate),
    dropDay,
    jdApproved ? replacementDays : null,
  );
  if (refusal) {
    return {
      status: 'REFUSED',
      reason: refusal,
      joiningId: joining.id,
      outsideClause: true,
    };
  }
  // Not null here: the clause refuses an unknown drop day or replacement days.
  const placement: DroppedPlacement = {
    joiningId: joining.id,
    joiningDay: fromDbDate(joining.joiningDate),
    dropDay: dropDay as string,
    replacementDays: replacementDays as number,
  };
  // The JD's replacement days override the client's deadline when set (T-1746, D-2360, FLOW-043).
  const days = deadlineDays(joining.submission.requirement);
  if (days === null) {
    return {
      status: 'REFUSED',
      reason: NO_DEADLINE_DAYS,
      joiningId: joining.id,
      outsideClause: false,
    };
  }
  const existing = await db.replacementCase.findFirst({
    where: { originalJoiningId: joining.id, status: { not: 'CANCELLED' } },
    select: { id: true },
  });
  if (existing) return { status: 'EXISTS', placement };
  const deadlineOn = addDays(indiaDay(now), days);
  try {
    const row = await db.replacementCase.create({
      data: {
        originalJoiningId: joining.id,
        deadlineOn: toDbDate(deadlineOn),
        openedById,
      },
      select: { id: true },
    });
    return { status: 'OPENED', caseId: row.id, deadlineOn, placement };
  } catch (error) {
    if (isUniqueViolation(error)) return { status: 'EXISTS', placement };
    throw error;
  }
}

/**
 * Replacement cases (T-1650, FLOW-041 to FLOW-044, D-1181). A case is opened for a dropped placement with a deadline of
 * today plus the JD's `replacementDays` when set, else the client's `replacementDeadlineDays` (`deadlineDays`), and is closed by linking the replacement's joining (which starts its
 * own replacement period from its own joining date, see `replacementWindowEnd`) or cancelled with a reason. Cases
 * follow the original joining's reach (`joiningsReach`: the client's onboarding owner included, D-22486a). Reminders: `ReplacementNoticesService`. A missed deadline deducts nothing: the
 * vendor liability flow (T-851) is the manager's decision.
 */
@Injectable()
export class ReplacementCasesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListReplacementCasesQuery,
    now: Date = new Date(),
  ): Promise<ReplacementCasePage> {
    const where: Prisma.ReplacementCaseWhereInput = {
      AND: [
        {
          originalJoining: {
            AND: [joiningsReach(caller), { submission: LIVE_SUBMISSION }],
          },
        },
        query.status ? { status: query.status } : {},
        query.candidateId
          ? {
              originalJoining: {
                submission: { candidateId: query.candidateId },
              },
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.replacementCase.findMany({
        where,
        select: CASE_SELECT,
        orderBy: [{ status: 'asc' }, { deadlineOn: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.replacementCase.count({ where }),
    ]);
    return {
      items: await this.responses(caller, rows, indiaDay(now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Opens the case for a dropped placement; the deadline is today plus the JD's replacement days, else the client's. The drop day must
   * fall inside the placement's replacement days (T-2062, FLOW-041: the JD's clause, `clauseRefusal`), else 400. A case
   * already open (or closed) for the joining is 409. The rules are `openReplacementCase`, which a drop after joining
   * also calls (T-2365, D-22365).
   */
  async open(
    caller: Caller,
    joiningId: string,
    now: Date = new Date(),
  ): Promise<ReplacementCaseResponse> {
    const outcome = await openReplacementCase(
      this.prisma,
      {
        AND: [
          { id: joiningId },
          joiningsReach(caller, true),
          { submission: LIVE_SUBMISSION },
        ],
      },
      caller.id,
      now,
    );
    if (outcome.status === 'NOT_FOUND') {
      throw new NotFoundException(JOINING_NOT_FOUND);
    }
    if (outcome.status === 'REFUSED') {
      throw new BadRequestException(outcome.reason);
    }
    if (outcome.status === 'EXISTS') throw new ConflictException(CASE_EXISTS);
    return this.read(caller, outcome.caseId, indiaDay(now));
  }

  /** Links the replacement's joining and closes the case. The replacement must be of the same client and Joined. */
  async link(
    caller: Caller,
    id: string,
    replacementJoiningId: string,
    now: Date = new Date(),
  ): Promise<ReplacementCaseResponse> {
    const found = await this.writable(caller, id);
    if (found.status !== 'OPEN') {
      throw new ConflictException('This replacement case is already closed.');
    }
    if (replacementJoiningId === found.originalJoiningId) {
      throw new BadRequestException(
        'The replacement must be a different joining.',
      );
    }
    const replacement = await this.prisma.joining.findFirst({
      where: {
        AND: [
          { id: replacementJoiningId },
          joiningsReach(caller, true),
          JOINED_JOINING,
        ],
      },
      select: {
        id: true,
        submissionId: true,
        submission: {
          select: {
            candidateId: true,
            requirement: { select: { clientId: true } },
          },
        },
      },
    });
    if (!replacement) {
      throw new NotFoundException(
        'The replacement joining was not found, or the candidate has not joined.',
      );
    }
    if (replacement.submission.requirement.clientId !== found.clientId) {
      throw new BadRequestException(
        'The replacement must be a joining at the same client.',
      );
    }
    if (replacement.submission.candidateId === found.candidateId) {
      throw new BadRequestException(
        'The replacement must be a different candidate.',
      );
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        // A stage move updates this row first, so the replacement cannot drop between this check and the link (T-2546).
        // Prisma can't express the lock. It comes before the case row, the order of `lockDropCases`.
        const [locked] = await tx.$queryRaw<{ stage: string }[]>`
          SELECT "stage"::text AS "stage" FROM "submissions"
          WHERE "id" = ${replacement.submissionId} AND "archivedAt" IS NULL
          FOR NO KEY UPDATE`;
        if (locked?.stage !== 'JOINED') {
          throw new ConflictException(REPLACEMENT_LEFT);
        }
        // Somebody who replaced this replacement already (T-2545e): their payout is settled below, so they stay put too.
        await lockLaterSeat(tx, replacement.id);
        const { count } = await tx.replacementCase.updateMany({
          where: { id, status: 'OPEN' },
          data: {
            status: 'FULFILLED',
            replacementJoiningId: replacement.id,
            closedById: caller.id,
            closedAt: now,
          },
        });
        if (count === 0) {
          throw new ConflictException(
            'This replacement case is already closed.',
          );
        }
        // The vendor row before any payout row, the order a raise takes (T-2545).
        await lockReplacementVendor(tx, replacement.id);
        // The replacement joined: the dropped placement's held payout goes back to due under its original terms (T-1720).
        await releaseDropHold(
          tx,
          { joiningId: found.originalJoiningId },
          caller.id,
        );
        // One seat, one payout (T-1747, Excel FLOW-048): the replacement's own is cancelled whenever the original stands,
        // restored just now or never held because it was paid before the drop, never on the release count, so the vendor
        // is not paid twice. An original an approved liability took back does not stand: the replacement earns its own,
        // less what that liability left the original (T-2545: one seat pays one full amount).
        if (await originalPayoutStands(tx, found.originalJoiningId)) {
          await cancelReplacementPayout(tx, replacement.id, caller.id);
        } else {
          await reduceReplacementPayout(tx, replacement.id, caller.id);
        }
        // Linked in reverse order (C to D, then this A to C): the later payouts are weighed against the whole seat (T-2545e).
        await settleLaterPayouts(tx, replacement.id, caller.id);
        // What the replacement was paid before it was linked stays paid, so the earlier payouts give it up (T-2545).
        await capEarlierPayouts(tx, replacement.id, caller.id);
        // The same for the recruiter incentive, held by the drop (T-1748).
        await releaseIncentiveHold(
          tx,
          { joiningId: found.originalJoiningId },
          caller.id,
        );
        // The replacement's own lapses whenever the original's stands: restored just now, or never held because a Full
        // drop payout rule made it payable at once (T-2367aa), or any earlier joining's of the seat (T-2544): never paid twice.
        // Per side: the Recruiter's standing incentive never takes the Team Lead's.
        // Anyone who took the seat after the replacement already is asked the same, in turn (T-2545f).
        // A monthly slab has no joining, so whom it counted is asked apart; a paid row and the slab row itself stay.
        const slabPays = await loadLinkedSlabs(tx, replacement.id);
        for (const id of await seatFrom(tx, replacement.id)) {
          for (const side of INCENTIVE_SIDES) {
            if (await originalIncentiveStands(tx, id, side)) {
              await lapseReplacementIncentives(tx, id, caller.id, side);
            } else if (slabPays(id, side)) {
              await lapseReplacementIncentives(
                tx,
                id,
                caller.id,
                side,
                SLAB_SEAT_REASON,
              );
            }
          }
        }
      });
    } catch (error) {
      // Only the one-case-per-replacement-joining index means "already replaces"; any other violation is a real fault.
      if (isUniqueViolationOn(error, 'replacementJoiningId')) {
        throw new ConflictException(
          'This joining already replaces another candidate.',
        );
      }
      throw error;
    }
    return this.read(caller, id, indiaDay(now));
  }

  async cancel(
    caller: Caller,
    id: string,
    dto: CancelReplacementCaseDto,
    now: Date = new Date(),
  ): Promise<ReplacementCaseResponse> {
    await this.writable(caller, id);
    const { count } = await this.prisma.replacementCase.updateMany({
      where: { id, status: 'OPEN' },
      data: {
        status: 'CANCELLED',
        note: dto.reason,
        closedById: caller.id,
        closedAt: now,
      },
    });
    if (count === 0) {
      throw new ConflictException('This replacement case is already closed.');
    }
    return this.read(caller, id, indiaDay(now));
  }

  /**
   * Every manual reminder email attempt of a case, newest first (T-1804): who, when, to, CC, Sent or Failed with the
   * reason. The case is read through the caller's joining scope (404 outside it), the same as the list.
   */
  async emails(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<ReplacementReminderAttemptPage> {
    const visible = await this.prisma.replacementCase.findFirst({
      where: {
        AND: [
          { id },
          {
            originalJoining: {
              AND: [joiningsReach(caller), { submission: LIVE_SUBMISSION }],
            },
          },
        ],
      },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NOT_FOUND);
    const where = { replacementCaseId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.replacementReminderEmail.findMany({
        where,
        select: {
          id: true,
          createdAt: true,
          toEmails: true,
          ccEmails: true,
          status: true,
          error: true,
          sentBy: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.replacementReminderEmail.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        at: row.createdAt.toISOString(),
        by: row.sentBy,
        to: row.toEmails,
        cc: row.ccEmails,
        status: row.status,
        // Rows saved before T-2414 may hold the relay's raw reason.
        error: staffMailError(row.error),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Rows already read in scope as responses; one read for the replacements the caller may be told of. */
  private async responses(
    caller: Caller,
    rows: CaseRow[],
    today: string,
  ): Promise<ReplacementCaseResponse[]> {
    const linkedShown = await linkedJoiningsShown(
      this.prisma,
      caller,
      rows.flatMap((row) =>
        row.replacementJoining ? [row.replacementJoining.id] : [],
      ),
    );
    return rows.map((row) => toResponse(row, today, linkedShown));
  }

  private async read(
    caller: Caller,
    id: string,
    today: string,
  ): Promise<ReplacementCaseResponse> {
    const row = await this.prisma.replacementCase.findUniqueOrThrow({
      where: { id },
      select: CASE_SELECT,
    });
    const [response] = await this.responses(caller, [row], today);
    return response;
  }

  /** A case whose original joining the caller may change, or 404. */
  private async writable(caller: Caller, id: string) {
    const row = await this.prisma.replacementCase.findFirst({
      where: {
        AND: [
          { id },
          {
            originalJoining: {
              AND: [
                joiningsReach(caller, true),
                { submission: LIVE_SUBMISSION },
              ],
            },
          },
        ],
      },
      select: {
        status: true,
        originalJoiningId: true,
        originalJoining: {
          select: {
            submission: {
              select: {
                candidateId: true,
                requirement: { select: { clientId: true } },
              },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return {
      status: row.status,
      originalJoiningId: row.originalJoiningId,
      clientId: row.originalJoining.submission.requirement.clientId,
      candidateId: row.originalJoining.submission.candidateId,
    };
  }
}
