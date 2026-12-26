import { Injectable } from '@nestjs/common';
import {
  VENDOR_PAYOUT_READ_ROLES,
  isAccounts,
  isManager,
  isOwner,
  type Role,
  type VendorPayoutKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import {
  createVendorNotifications,
  type VendorNotice,
} from '../common/create-vendor-notifications.js';
import { invoiceScope, vendorPayoutScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, sentenceDay } from '../common/date-only.js';
import {
  anyOfSeatWhere,
  lineOfJoiningWhere,
  replacementLines,
  seatLine,
} from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { vendorPayoutCode } from '../vendor-payouts/payout-liability.js';
import {
  laterDay,
  payoutBlockedBy,
  payoutOwnDay,
  type PayoutOwnDays,
} from '../vendor-payouts/payout-earnings.js';
import { releaseSchedule } from '../vendor-payouts/payout-release.js';
import { creditedSeatLines } from '../vendor-payouts/payout-seat-facts.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Payouts read per page; a check reads every page of the person's open payouts (T-2109), soonest due first. */
export const PAYOUT_NOTICE_PAGE = 200;
/** A person's bell is polled often; their payouts are looked at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;
/** People read per page when the runner walks the staff. */
const USER_PAGE = 100;

/** What a due notice reads of a payout: its money, its rate and the receipts on the placement's invoice. */
export type NoticePayout = PayoutOwnDays & {
  id: string;
  code: number;
  vendorId: string;
  vendorName: string;
  /** The candidate the vendor submitted; named in the vendor's own reminder (T-2342). */
  candidateName: string;
  kind: VendorPayoutKind;
  basisPoints: number | null;
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  invoice: {
    totalPaise: number;
    offsetPaise: number;
    receipts: { receivedOn: string; paise: number }[];
  };
};

export type PayoutNotice = {
  kind: 'VENDOR_PAYOUT_DUE' | 'VENDOR_PAYOUT_OVERDUE';
  key: string;
  message: string;
};

/** The notice key of one receipt's release of one payout (`notifications.documentKey`, unique with the person). */
export function payoutDueKey(payoutId: string, receivedOn: string): string {
  return `payout-due:${payoutId}:${receivedOn}`;
}

/** The key of the overdue notice of the same receipt's part (T-2064): told once more, after its due day passed. */
export function payoutOverdueKey(payoutId: string, receivedOn: string): string {
  return `payout-overdue:${payoutId}:${receivedOn}`;
}

/** The key of the vendor's own reminder of the same receipt's part (T-2342, D-22342), unique with the vendor and kind. */
export function vendorPayoutDueKey(
  payoutId: string,
  receivedOn: string,
): string {
  return `vendor-payout-due:${payoutId}:${receivedOn}`;
}

/**
 * The parts of a payout, one per client receipt day, that are more than nothing and still unpaid, each due on the later
 * of 7 days after its receipt and the payout's own day (`payoutOwnDay`, the due day every page shows). None while the
 * replacement period runs or a liability is undecided: the payout is only Expected then (`payoutBlockedBy`, T-2508).
 */
function unpaidParts(payout: NoticePayout, today: string) {
  if (payoutBlockedBy(payout, today)) return [];
  const ownDay = payoutOwnDay(payout);
  const owed = payout.amountPaise + payout.adjustmentPaise;
  return releaseSchedule(owed, payout.invoice, payout.invoice.receipts, payout)
    .filter(
      (row) => row.releasedPaise > 0 && row.cumulativePaise > payout.paidPaise,
    )
    .map((row) => ({ ...row, dueOn: laterDay(row.dueOn, ownDay) }));
}

/**
 * The vendor's reminders of a payout on `today` (T-2342, D-22342): one `VENDOR_PORTAL_PAYOUT_DUE` per unpaid receipt part
 * whose due day (`unpaidParts`) has come: today or earlier, so a part already late when first seen (a backdated receipt,
 * a sweep missed) is still told, once. Never before the due day. It gives the amount, the due day, the payout's code and
 * the candidate the vendor submitted. Never the client, the client's receipt, a staff name or a staff note (D-041). No overdue twin: staff keep
 * `VENDOR_PAYOUT_OVERDUE`. Pure.
 */
export function vendorPayoutNotices(
  payout: NoticePayout,
  today: string,
): VendorNotice[] {
  return unpaidParts(payout, today)
    .filter((row) => row.dueOn <= today)
    .map((row) => ({
      vendorId: payout.vendorId,
      kind: 'VENDOR_PORTAL_PAYOUT_DUE' as const,
      documentKey: vendorPayoutDueKey(payout.id, row.receivedOn),
      message: `A payout of ${formatRupees(row.releasedPaise)} for ${payout.candidateName} (${vendorPayoutCode(payout.code)}) is due: its due day is ${sentenceDay(row.dueOn)}.`,
    }));
}

/**
 * The notices a payout gives on `today`, one per client receipt day whose part of the payout (`releaseSchedule`) is more
 * than nothing and still unpaid (what is paid has not reached the release up to that receipt): `VENDOR_PAYOUT_DUE`
 * while the part falls due today or later (`unpaidParts`; T-1711, D-2222), `VENDOR_PAYOUT_OVERDUE` once that day has
 * passed (T-2064, D-2223). Pure; the service filters out what the person was told.
 */
export function payoutNotices(
  payout: NoticePayout,
  today: string,
): PayoutNotice[] {
  const who = `${vendorPayoutCode(payout.code)} to ${payout.vendorName}`;
  return unpaidParts(payout, today).map((row) => {
    const part = formatRupees(row.releasedPaise);
    const paidOn = sentenceDay(row.receivedOn);
    if (row.dueOn >= today) {
      return {
        kind: 'VENDOR_PAYOUT_DUE' as const,
        key: payoutDueKey(payout.id, row.receivedOn),
        message: `${part} of ${who} falls due on ${sentenceDay(row.dueOn)}: the client paid on ${paidOn}.`,
      };
    }
    return {
      kind: 'VENDOR_PAYOUT_OVERDUE' as const,
      key: payoutOverdueKey(payout.id, row.receivedOn),
      message: `${part} of ${who} is overdue: it fell due on ${sentenceDay(row.dueOn)} (the client paid on ${paidOn}).`,
    };
  });
}

/**
 * Raises vendor payout due and overdue notices (T-1711, D-2222; T-2064, D-2223). Time has no write to hang a notice on and the API has no
 * scheduler, so the recipient's own bell check calls `raiseFor` (the pattern of the vendor document notices). The
 * Owner (every payout in the agency, by design: T-2311, D-22311, T-2108's default), Accounts (the same) and a Manager (the
 * payouts of the vendors they manage) are told, both kinds, through `vendorPayoutScope`, and the
 * receipts are read through the caller's `invoiceScope`. A payout that is held, paid or cancelled gives none. The
 * unique index `(userId, documentKey)` with `payoutDueKey` / `payoutOverdueKey` makes each once per payout, receipt day
 * and person.
 *
 * Since T-2342 (D-22342) the hourly `ReplacementNoticeRunner` also calls `raiseDue()`, so the reminders go out when no
 * staff member opens the bell, and the vendor of the payout gets its own `VENDOR_PORTAL_PAYOUT_DUE` portal notice
 * (`raiseVendors`, through `createVendorNotifications`: its main login's email by the agency's rule), keyed
 * `vendor-payout-due:<payout>:<receipt day>` and told once (`skipDuplicates` on `(vendorId, kind, documentKey)`).
 */
@Injectable()
export class VendorPayoutNoticesService {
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
   * The runner's sweep (T-2342, D-22342): every vendor's reminders, then every Owner, Accounts and Manager of every agency,
   * each through their own scope as on the bell (no throttle). When no payout is due and unheld it reads nothing more.
   * Returns notices written.
   */
  async raiseDue(now: Date = new Date()): Promise<number> {
    const anyDue = await this.prisma.vendorPayout.findFirst({
      where: { status: 'DUE', heldAt: null },
      select: { id: true },
    });
    if (!anyDue) return 0;
    let written = await this.raiseVendors(now);
    let after: string | undefined;
    for (;;) {
      const people = await this.prisma.user.findMany({
        where: {
          archivedAt: null,
          role: { in: [...VENDOR_PAYOUT_READ_ROLES] },
        },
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

  /**
   * The vendors' own reminders (T-2342, D-22342): every due, unheld payout with a live client receipt, in every agency
   * (`vendorIds` narrows it, for a spec over its own vendors), gives its vendor one `VENDOR_PORTAL_PAYOUT_DUE` per
   * unpaid receipt part whose due day is today or earlier. Returns notices written.
   */
  async raiseVendors(
    now: Date = new Date(),
    vendorIds?: readonly string[],
  ): Promise<number> {
    const today = indiaDay(now);
    const scope = {
      payout: vendorIds ? { vendorId: { in: [...vendorIds] } } : {},
      invoice: {},
    };
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const page = await this.openPayouts(scope, after);
      written += await createVendorNotifications(
        this.prisma,
        page.payouts.flatMap((payout) => vendorPayoutNotices(payout, today)),
      );
      if (page.last === undefined) break;
      after = page.last;
    }
    return written;
  }

  /** One person's notices, every page of their open payouts. Returns notices written. */
  private async check(caller: Caller, now: Date): Promise<number> {
    const today = indiaDay(now);
    const scope = {
      payout: vendorPayoutScope(caller),
      invoice: invoiceScope(caller),
    };
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const page = await this.openPayouts(scope, after);
      written += await this.tell(
        caller,
        page.payouts.flatMap((payout) => payoutNotices(payout, today)),
      );
      if (page.last === undefined) break;
      after = page.last;
    }
    return written;
  }

  /** Writes the notices the person was not told yet. Returns notices written. */
  private async tell(caller: Caller, notices: PayoutNotice[]): Promise<number> {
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
   * One page of the due, unheld payouts in `scope` (a person's `vendorPayoutScope` and `invoiceScope`, or the runner's
   * vendor sweep) with a live client receipt, soonest due first, after the payout `after` (cursor). `last` is the page's
   * last payout id while another page may follow.
   */
  private async openPayouts(
    scope: {
      payout: Prisma.VendorPayoutWhereInput;
      invoice: Prisma.InvoiceWhereInput;
    },
    after: string | undefined,
  ): Promise<{ payouts: NoticePayout[]; last: string | undefined }> {
    const invoice = {
      AND: [scope.invoice, { payments: { some: { archivedAt: null } } }],
    } satisfies Prisma.InvoiceWhereInput;
    const lines = {
      where: { archivedAt: null, invoice: scope.invoice },
      select: {
        id: true,
        invoice: {
          select: {
            totalPaise: true,
            offsetPaise: true,
            payments: {
              where: { archivedAt: null },
              select: { receivedOn: true, amountPaise: true, tdsPaise: true },
            },
          },
        },
      },
      take: 1,
    } satisfies Prisma.Joining$invoiceLinesArgs;
    const rows = await this.prisma.vendorPayout.findMany({
      where: {
        AND: [
          scope.payout,
          { status: 'DUE', heldAt: null },
          {
            // A first cut: `seatLine` below picks the seat's one line (T-2545).
            joining: anyOfSeatWhere(
              lineOfJoiningWhere({ archivedAt: null, invoice }),
            ),
          },
        ],
      },
      select: {
        id: true,
        code: true,
        vendorId: true,
        vendor: { select: { name: true } },
        kind: true,
        basisPoints: true,
        amountPaise: true,
        adjustmentPaise: true,
        paidPaise: true,
        dueOn: true,
        seatEligibleOn: true,
        replacementEndsOn: true,
        liabilities: {
          where: { status: 'PROPOSED' },
          take: 1,
          select: { id: true },
        },
        joining: {
          select: {
            invoiceLines: lines,
            submission: {
              select: {
                invoiceLines: lines,
                candidate: { select: { name: true } },
              },
            },
            replacementCases: replacementLines(lines),
          },
        },
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: PAYOUT_NOTICE_PAGE,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const credited = await creditedSeatLines(
      this.prisma,
      rows.map((row) => row.joining),
    );
    const payouts = rows.flatMap((row) => {
      const line = seatLine(row.joining, credited);
      if (!line) return [];
      return [
        {
          id: row.id,
          code: row.code,
          vendorId: row.vendorId,
          vendorName: row.vendor.name,
          candidateName: row.joining.submission.candidate.name,
          kind: row.kind,
          basisPoints: row.basisPoints,
          amountPaise: row.amountPaise,
          adjustmentPaise: row.adjustmentPaise,
          paidPaise: row.paidPaise,
          dueOn: fromDbDate(row.dueOn),
          seatEligibleOn: fromDbDate(row.seatEligibleOn),
          replacementEndsOn: fromDbDate(row.replacementEndsOn),
          liabilityOpen: row.liabilities.length > 0,
          invoice: {
            totalPaise: line.invoice.totalPaise,
            offsetPaise: line.invoice.offsetPaise,
            receipts: line.invoice.payments.map((p) => ({
              receivedOn: fromDbDate(p.receivedOn) as string,
              paise: p.amountPaise + p.tdsPaise,
            })),
          },
        },
      ];
    });
    const last =
      rows.length < PAYOUT_NOTICE_PAGE ? undefined : rows[rows.length - 1]?.id;
    return { payouts, last };
  }
}

/** Whether this role is told of payouts falling due (the Owner, Accounts and a Manager). */
function tells(role: Role): boolean {
  return isOwner(role) || isAccounts(role) || isManager(role);
}
