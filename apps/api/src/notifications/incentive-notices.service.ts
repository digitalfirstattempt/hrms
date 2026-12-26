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
import { replacementLines, seatLine } from '../common/seat-invoice-line.js';
import { addIncentive, invoicePaid } from '../incentives/incentive-earnings.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { emptyBuckets } from '../vendor-payouts/payout-earnings.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Incentives read per page; a check reads every page of the person's open incentives, soonest due first. */
export const INCENTIVE_NOTICE_PAGE = 200;
/** A person's bell is polled often; their incentives are looked at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;
/** People read per page when the runner walks the staff. */
const USER_PAGE = 100;
/** The roles told of incentives falling due: the Owner, Accounts and a Manager. */
const TOLD_ROLES = [
  'BOSS',
  'ACCOUNTS',
  'MANAGER',
] as const satisfies readonly Role[];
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
  /**
   * Whether the client has paid for it, as the earnings buckets read it (`IncentiveForEarnings.clientPaid`): null for a
   * slab row, true for a receipt row, else whether the joining's live client invoice is paid (`incentiveClientPaid`).
   */
  clientPaid: boolean | null;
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

/** The placement's live client invoice line, for whether the client has paid (the `earnings` read, T-2155). */
const CLIENT_LINE = {
  where: { archivedAt: null, invoice: { status: 'ISSUED' } },
  select: {
    invoice: {
      select: { totalPaise: true, settledPaise: true, offsetPaise: true },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

type ClientLine = {
  invoice: { totalPaise: number; settledPaise: number; offsetPaise: number };
};

/**
 * `clientPaid` of an incentive as `IncentivesService.earnings` reads it: a receipt row is client money in hand (T-2333),
 * a slab row (no joining) is null, a joining row is whether its live invoice line (`seatLine`: its own, else its replacement's)
 * is paid (`invoicePaid`); not invoiced yet is false.
 */
export function incentiveClientPaid(row: {
  receiptOn: Date | null;
  joining: {
    invoiceLines: ClientLine[];
    submission: { invoiceLines: ClientLine[] };
    replacementCases?: {
      replacementJoining: {
        invoiceLines: ClientLine[];
        submission: { invoiceLines: ClientLine[] };
      } | null;
    }[];
  } | null;
}): boolean | null {
  if (row.receiptOn) return true;
  if (!row.joining) return null;
  const line = seatLine(row.joining);
  return line !== undefined && invoicePaid(line.invoice);
}

/**
 * The earnings bucket of the incentive on `today` (`addIncentive`, the one rule): `overdue` for an unheld pending or
 * approved one past its due day whose client has paid (or a slab month), `due` for one not yet past it, `other` for
 * the rest (expected while the client has not paid, held, paid, or closed). Notices follow it, never a second rule.
 */
function bucketOf(
  incentive: NoticeIncentive,
  today: string,
): 'overdue' | 'due' | 'other' {
  const buckets = emptyBuckets();
  // One paisa stands for the row, so a zero amount is still placed in its bucket.
  addIncentive(
    buckets,
    {
      status: incentive.status,
      heldAt: incentive.held ? new Date(0) : null,
      amountPaise: 1,
      dueOn: incentive.dueOn,
      clientPaid: incentive.clientPaid,
    },
    today,
  );
  if (buckets.overduePaise > 0) return 'overdue';
  if (buckets.duePaise > 0) return 'due';
  return 'other';
}

/** What an approver did, for the recipient's `INCENTIVE_APPROVED` notice. */
export type ApprovedIncentive = {
  approverName: string;
  code: number;
  amountPaise: number;
  ruleName: string;
  /** `YYYY-MM` of the month it was earned for. */
  month: string;
  /** The candidate whose joining earned it; null for a slab month. */
  candidate: { code: number; name: string } | null;
};

/**
 * The `INCENTIVE_APPROVED` message: the incentive's code, amount and candidate (name and code), so two approvals in a
 * month read apart. Never the client fee.
 */
export function incentiveApprovedMessage(incentive: ApprovedIncentive): string {
  const forWhom = incentive.candidate
    ? ` for ${incentive.candidate.name} (CAND-${String(incentive.candidate.code).padStart(4, '0')})`
    : '';
  return `${incentive.approverName} approved your incentive ${incentiveCode(incentive.code)} of ${formatRupees(incentive.amountPaise)}${forWhom} (${incentive.ruleName}, ${monthLabel(incentive.month)}).`;
}

/**
 * The notice an incentive gives on `today`, by its earnings bucket (`bucketOf`, i.e. `addIncentive`): `INCENTIVE_DUE`
 * while it is due, from `INCENTIVE_DUE_LEAD_DAYS` days before its due day up to and including that day, and
 * `INCENTIVE_OVERDUE` once it is overdue. One whose client has not paid is expected and gives neither; nor does a held,
 * paid, rejected, cancelled or lapsed one. Pure; the service filters out what the person was told.
 */
export function incentiveNotices(
  incentive: NoticeIncentive,
  today: string,
): IncentiveNotice[] {
  const bucket = bucketOf(incentive, today);
  if (bucket === 'other') return [];
  const what = `${incentiveCode(incentive.code)} for ${incentive.recipientName} (${formatRupees(incentive.amountPaise)}, ${incentive.ruleName}, ${monthLabel(incentive.month)})`;
  if (bucket === 'overdue') {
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
 * write to hang a notice on, so the recipient's own bell check calls `raiseFor` (the pattern of
 * `VendorPayoutNoticesService`), and since T-2435 (CH-07, D-22435) the hourly `ReplacementNoticeRunner` calls
 * `raiseDue()`, so the notices also go out when nobody has the app open. The Owner (every open incentive in the agency), Accounts (the same, once
 * approved: `incentiveScope`) and a Manager (the incentives of people in their `peopleScope`) are told; the person who
 * earns the incentive never is, and a Team Lead or Recruiter is not told at all. A held incentive gives none. The unique
 * index `(userId, documentKey)` with `incentiveDueKey` / `incentiveOverdueKey` makes each once per incentive and person.
 */
@Injectable()
export class IncentiveNoticesService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly checkedAt = new Map<string, number>();

  async raiseFor(caller: Caller, now: Date = new Date()): Promise<void> {
    if (!tells(caller.role)) return;
    const last = this.checkedAt.get(caller.id);
    if (last !== undefined && now.getTime() - last < CHECK_EVERY_MS) return;
    this.checkedAt.set(caller.id, now.getTime());
    await this.check(caller, now);
  }

  /**
   * The runner's sweep (T-2435, CH-07, D-22435): every active Owner, Accounts and Manager of every agency, each
   * through their own `incentiveScope` as on the bell (no throttle). When no pending or approved, unheld incentive is
   * due within the lead time (or overdue) it reads nothing more. Returns notices written.
   */
  async raiseDue(now: Date = new Date()): Promise<number> {
    const anyDue = await this.prisma.incentive.findFirst({
      where: {
        status: { in: ['PENDING', 'APPROVED'] },
        heldAt: null,
        dueOn: {
          lte: toDbDate(addDays(indiaDay(now), INCENTIVE_DUE_LEAD_DAYS)),
        },
      },
      select: { id: true },
    });
    if (!anyDue) return 0;
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const people = await this.prisma.user.findMany({
        where: { archivedAt: null, role: { in: [...TOLD_ROLES] } },
        select: { id: true, role: true, agencyId: true },
        orderBy: { id: 'asc' },
        take: USER_PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      for (const person of people) {
        if (tells(person.role)) written += await this.check(person, now);
      }
      if (people.length < USER_PAGE) break;
      after = people[people.length - 1]?.id;
    }
    return written;
  }

  /** One person's notices, every page of their open incentives. Returns notices written. */
  private async check(caller: Caller, now: Date): Promise<number> {
    const today = indiaDay(now);
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const page = await this.openIncentives(caller, today, after);
      written += await this.tell(
        caller,
        page.incentives.flatMap((incentive) =>
          incentiveNotices(incentive, today),
        ),
      );
      if (page.last === undefined) break;
      after = page.last;
    }
    return written;
  }

  /** Writes the notices the person was not told yet. Returns notices written. */
  private async tell(
    caller: Caller,
    notices: IncentiveNotice[],
  ): Promise<number> {
    if (notices.length === 0) return 0;
    const told = await this.prisma.notification.findMany({
      where: {
        userId: caller.id,
        documentKey: { in: notices.map((n) => n.key) },
      },
      select: { documentKey: true },
    });
    const seen = new Set(told.map((n) => n.documentKey));
    return createNotifications(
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
        receiptOn: true,
        joining: {
          select: {
            invoiceLines: CLIENT_LINE,
            submission: { select: { invoiceLines: CLIENT_LINE } },
            replacementCases: replacementLines(CLIENT_LINE),
          },
        },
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
      clientPaid: incentiveClientPaid(row),
    }));
    const last =
      rows.length < INCENTIVE_NOTICE_PAGE
        ? undefined
        : rows[rows.length - 1]?.id;
    return { incentives, last };
  }
}

/** Whether this role is told of incentives falling due (the Owner, Accounts and a Manager). */
function tells(role: Role): boolean {
  return isOwner(role) || isAccounts(role) || isManager(role);
}
