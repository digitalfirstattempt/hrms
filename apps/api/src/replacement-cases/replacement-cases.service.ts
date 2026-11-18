import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { joiningScope, joiningWriteScope } from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { PaginationQuery, pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  cancelReplacementPayout,
  releaseDropHold,
} from '../vendor-payouts/payout-sync.js';
import {
  lapseReplacementIncentives,
  releaseIncentiveHold,
} from '../incentives/incentive-sync.js';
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

function toResponse(row: CaseRow, today: string): ReplacementCaseResponse {
  const deadlineOn = fromDbDate(row.deadlineOn);
  const open = row.status === 'OPEN';
  const daysLeft = open ? replacementDaysLeft(deadlineOn, today) : null;
  const originalEnds = row.originalJoining.vendorPayouts[0]?.replacementEndsOn;
  return {
    id: row.id,
    status: row.status,
    client: row.originalJoining.submission.requirement.client,
    originalJoining: joiningOf(row.originalJoining),
    replacementJoining: row.replacementJoining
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

/**
 * Replacement cases (T-1650, FLOW-041 to FLOW-044, D-1181). A case is opened for a dropped placement with a deadline of
 * today plus the JD's `replacementDays` when set, else the client's `replacementDeadlineDays` (`deadlineDays`), and is closed by linking the replacement's joining (which starts its
 * own replacement period from its own joining date, see `replacementWindowEnd`) or cancelled with a reason. Cases
 * follow the original joining's scope. Reminders: `ReplacementNoticesService`. A missed deadline deducts nothing: the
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
            AND: [joiningScope(caller), { submission: LIVE_SUBMISSION }],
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
    const today = indiaDay(now);
    return {
      items: rows.map((row) => toResponse(row, today)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Opens the case for a dropped placement; the deadline is today plus the JD's replacement days, else the client's. The drop day must
   * fall inside the placement's replacement days (T-2062, FLOW-041: the JD's clause, `clauseRefusal`), else 400.
   */
  async open(
    caller: Caller,
    joiningId: string,
    now: Date = new Date(),
  ): Promise<ReplacementCaseResponse> {
    const joining = await this.prisma.joining.findFirst({
      where: {
        AND: [
          { id: joiningId },
          joiningWriteScope(caller),
          { submission: LIVE_SUBMISSION },
        ],
      },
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
    if (!joining) throw new NotFoundException(JOINING_NOT_FOUND);
    if (joining.submission.stage !== 'DROPPED') {
      throw new BadRequestException(
        'Only a candidate who has dropped needs a replacement.',
      );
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
    if (refusal) throw new BadRequestException(refusal);
    // The JD's replacement days override the client's deadline when set (T-1746, D-2360, FLOW-043).
    const days = deadlineDays(joining.submission.requirement);
    if (days === null) {
      throw new BadRequestException(
        "Set this client's replacement deadline days first.",
      );
    }
    const today = indiaDay(now);
    try {
      const row = await this.prisma.replacementCase.create({
        data: {
          originalJoiningId: joining.id,
          deadlineOn: toDbDate(addDays(today, days)),
          openedById: caller.id,
        },
        select: CASE_SELECT,
      });
      return toResponse(row, today);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'A replacement case is already open for this joining.',
        );
      }
      throw error;
    }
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
          joiningWriteScope(caller),
          JOINED_JOINING,
        ],
      },
      select: {
        id: true,
        submission: {
          select: { requirement: { select: { clientId: true } } },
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
    try {
      await this.prisma.$transaction(async (tx) => {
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
        // The replacement joined: the dropped placement's held payout goes back to due under its original terms (T-1720).
        const payoutsRestored = await releaseDropHold(
          tx,
          { joiningId: found.originalJoiningId },
          caller.id,
        );
        // One seat, one payout (T-1747, Excel FLOW-048): when the original payout is restored the replacement's own is cancelled.
        if (payoutsRestored > 0) {
          await cancelReplacementPayout(tx, replacement.id, caller.id);
        }
        // The same for the recruiter incentive, held by the drop (T-1748).
        const incentivesRestored = await releaseIncentiveHold(
          tx,
          { joiningId: found.originalJoiningId },
          caller.id,
        );
        if (incentivesRestored > 0) {
          await lapseReplacementIncentives(tx, replacement.id, caller.id);
        }
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'This joining already replaces another candidate.',
        );
      }
      throw error;
    }
    return this.read(id, indiaDay(now));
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
    return this.read(id, indiaDay(now));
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
              AND: [joiningScope(caller), { submission: LIVE_SUBMISSION }],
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
        error: row.error,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private async read(
    id: string,
    today: string,
  ): Promise<ReplacementCaseResponse> {
    const row = await this.prisma.replacementCase.findUniqueOrThrow({
      where: { id },
      select: CASE_SELECT,
    });
    return toResponse(row, today);
  }

  /** A case whose original joining the caller may change, or 404. */
  private async writable(caller: Caller, id: string) {
    const row = await this.prisma.replacementCase.findFirst({
      where: {
        AND: [
          { id },
          {
            originalJoining: {
              AND: [joiningWriteScope(caller), { submission: LIVE_SUBMISSION }],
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
              select: { requirement: { select: { clientId: true } } },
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
    };
  }
}
