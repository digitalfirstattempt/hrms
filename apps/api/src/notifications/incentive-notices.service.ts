import { Injectable } from '@nestjs/common';
import {
  type IncentiveStatus,
  isAccounts,
  isManager,
  isOwner,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { incentiveScope } from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  monthLabel,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Incentives read per page; a check reads every page of the person's open incentives, soonest due first. */
export const INCENTIVE_NOTICE_PAGE = 200;
/** A person's bell is polled often; their incentives are looked at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;
/** The due notice is raised this many days before the due day (T-2313, D-22313, recommended, Owner may revise). */
export const INCENTIVE_DUE_LEAD_DAYS = 3;

/** What a notice reads of an incentive. */
export type NoticeIncentive = {
  id: string;
  code: number;
  recipientName: string;
  ruleName: string;
  /** `YYYY-MM` of the month it was earned for. */
  month: string;
  amountPaise: number;
  /** `YYYY-MM-DD`. */
  dueOn: string;
  status: IncentiveStatus;
  held: boolean;
};

export type IncentiveNotice = {
  kind: 'INCENTIVE_DUE' | 'INCENTIVE_OVERDUE';
  key: string;
  message: string;
};

/** The notice key of the due notice of an incentive (`notifications.documentKey`, unique with the person). */
export function incentiveDueKey(incentiveId: string): string {
  return `incentive-due:${incentiveId}`;
}

/** The key of the overdue notice of the same incentive: told once more, after its due day passed. */
export function incentiveOverdueKey(incentiveId: string): string {
  return `incentive-overdue:${incentiveId}`;
}

function incentiveCode(code: number): string {
  return `INC-${String(code).padStart(4, '0')}`;
}

/**
 * The notice an incentive gives on `today`: `INCENTIVE_DUE` from `INCENTIVE_DUE_LEAD_DAYS` days before its due day up
 * to and including that day, `INCENTIVE_OVERDUE` once the day has passed. Only a pending or approved incentive that is
 * not held gives one (paid, rejected, cancelled and lapsed give none). Pure; the service filters out what the person
 * was told.
 */
export function incentiveNotices(
  incentive: NoticeIncentive,
  today: string,
): IncentiveNotice[] {
  if (
    incentive.held ||
    (incentive.status !== 'PENDING' && incentive.status !== 'APPROVED')
  ) {
    return [];
  }
  const what = `${incentiveCode(incentive.code)} for ${incentive.recipientName} (${formatRupees(incentive.amountPaise)}, ${incentive.ruleName}, ${monthLabel(incentive.month)})`;
  if (incentive.dueOn < today) {
    return [
      {
        kind: 'INCENTIVE_OVERDUE',
        key: incentiveOverdueKey(incentive.id),
        message: `Incentive ${what} is overdue: it fell due on ${sentenceDay(incentive.dueOn)}.`,
      },
    ];
  }
  if (incentive.dueOn <= addDays(today, INCENTIVE_DUE_LEAD_DAYS)) {
    return [
      {
        kind: 'INCENTIVE_DUE',
        key: incentiveDueKey(incentive.id),
        message: `Incentive ${what} falls due on ${sentenceDay(incentive.dueOn)}.`,
      },
    ];
  }
  return [];
}

/**
 * Raises incentive due and overdue notices (T-2313, D-22313, recommended, Owner may revise; FLOW-050). Time has no
 * write to hang a notice on and the API has no scheduler, so the recipient's own bell check calls `raiseFor` (the
 * pattern of `VendorPayoutNoticesService`). The Owner (every open incentive in the agency), Accounts (the same, once
 * approved: `incentiveScope`) and a Manager (the incentives of people in their `peopleScope`) are told; the person who
 * earns the incentive never is, and a Team Lead or Recruiter is not told at all. A held incentive gives none. The unique
 * index `(userId, documentKey)` with `incentiveDueKey` / `incentiveOverdueKey` makes each once per incentive and person.
 */
@Injectable()
export class IncentiveNoticesService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly checkedAt = new Map<string, number>();

  async raiseFor(caller: Caller, now: Date = new Date()): Promise<void> {
    if (
      !isOwner(caller.role) &&
      !isAccounts(caller.role) &&
      !isManager(caller.role)
    ) {
      return;
    }
    const last = this.checkedAt.get(caller.id);
    if (last !== undefined && now.getTime() - last < CHECK_EVERY_MS) return;
    this.checkedAt.set(caller.id, now.getTime());
    const today = indiaDay(now);
    let after: string | undefined;
    for (;;) {
      const page = await this.openIncentives(caller, today, after);
      await this.tell(
        caller,
        page.incentives.flatMap((incentive) =>
          incentiveNotices(incentive, today),
        ),
      );
      if (page.last === undefined) break;
      after = page.last;
    }
  }

  /** Writes the notices the person was not told yet. */
  private async tell(
    caller: Caller,
    notices: IncentiveNotice[],
  ): Promise<void> {
    if (notices.length === 0) return;
    const told = await this.prisma.notification.findMany({
      where: {
        userId: caller.id,
        documentKey: { in: notices.map((n) => n.key) },
      },
      select: { documentKey: true },
    });
    const seen = new Set(told.map((n) => n.documentKey));
    await createNotifications(
      this.prisma,
      notices
        .filter((n) => !seen.has(n.key))
        .map((n) => ({
          userId: caller.id,
          kind: n.kind,
          documentKey: n.key,
          message: n.message,
        })),
      { skipDuplicates: true },
    );
  }

  /**
   * One page of the unheld pending or approved incentives in the caller's scope that are due within the lead time or
   * overdue, not the caller's own, soonest due first, after the incentive `after` (cursor). `last` is the page's last
   * id while another page may follow.
   */
  private async openIncentives(
    caller: Caller,
    today: string,
    after: string | undefined,
  ): Promise<{ incentives: NoticeIncentive[]; last: string | undefined }> {
    const where = {
      AND: [
        incentiveScope(caller),
        { recipientId: { not: caller.id } },
        {
          status: { in: ['PENDING', 'APPROVED'] },
          heldAt: null,
          dueOn: { lte: toDbDate(addDays(today, INCENTIVE_DUE_LEAD_DAYS)) },
        },
      ],
    } satisfies Prisma.IncentiveWhereInput;
    const rows = await this.prisma.incentive.findMany({
      where,
      select: {
        id: true,
        code: true,
        recipient: { select: { name: true } },
        ruleName: true,
        month: true,
        amountPaise: true,
        dueOn: true,
        status: true,
        heldAt: true,
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: INCENTIVE_NOTICE_PAGE,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const incentives = rows.map((row) => ({
      id: row.id,
      code: row.code,
      recipientName: row.recipient.name,
      ruleName: row.ruleName,
      month: fromDbDate(row.month).slice(0, 7),
      amountPaise: row.amountPaise,
      dueOn: fromDbDate(row.dueOn),
      status: row.status,
      held: row.heldAt !== null,
    }));
    const last =
      rows.length < INCENTIVE_NOTICE_PAGE
        ? undefined
        : rows[rows.length - 1]?.id;
    return { incentives, last };
  }
}
