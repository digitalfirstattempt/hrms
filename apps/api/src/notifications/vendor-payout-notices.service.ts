import { Injectable } from '@nestjs/common';
import {
  isAccounts,
  isManager,
  isOwner,
  type Role,
  type VendorPayoutKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceScope, vendorPayoutScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, sentenceDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { vendorPayoutCode } from '../vendor-payouts/payout-liability.js';
import { releaseSchedule } from '../vendor-payouts/payout-release.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Payouts read per page; a check reads every page of the person's open payouts (T-2109), soonest due first. */
export const PAYOUT_NOTICE_PAGE = 200;
/** A person's bell is polled often; their payouts are looked at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;

/** What a due notice reads of a payout: its money, its rate and the receipts on the placement's invoice. */
export type NoticePayout = {
  id: string;
  code: number;
  vendorName: string;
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

/**
 * The notices a payout gives on `today`, one per client receipt day whose part of the payout (`releaseSchedule`) is more
 * than nothing and still unpaid (what is paid has not reached the release up to that receipt): `VENDOR_PAYOUT_DUE`
 * while the part falls due today or later (receipt + 7 days; T-1711, D-2222), `VENDOR_PAYOUT_OVERDUE` once that day has
 * passed (T-2064, D-2223). Pure; the service filters out what the person was told.
 */
export function payoutNotices(
  payout: NoticePayout,
  today: string,
): PayoutNotice[] {
  const owed = payout.amountPaise + payout.adjustmentPaise;
  const rows = releaseSchedule(
    owed,
    payout.invoice,
    payout.invoice.receipts,
    payout,
  );
  const who = `${vendorPayoutCode(payout.code)} to ${payout.vendorName}`;
  return rows
    .filter(
      (row) => row.releasedPaise > 0 && row.cumulativePaise > payout.paidPaise,
    )
    .map((row) => {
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
 */
@Injectable()
export class VendorPayoutNoticesService {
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
      const page = await this.openPayouts(caller, after);
      await this.tell(
        caller,
        page.payouts.flatMap((payout) => payoutNotices(payout, today)),
      );
      if (page.last === undefined) break;
      after = page.last;
    }
  }

  /** Writes the notices the person was not told yet. */
  private async tell(caller: Caller, notices: PayoutNotice[]): Promise<void> {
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
   * One page of the due, unheld payouts in the caller's scope with a live client receipt, soonest due first, after the
   * payout `after` (cursor). `last` is the page's last payout id while another page may follow.
   */
  private async openPayouts(
    caller: Caller,
    after: string | undefined,
  ): Promise<{ payouts: NoticePayout[]; last: string | undefined }> {
    const invoice = {
      AND: [invoiceScope(caller), { payments: { some: { archivedAt: null } } }],
    } satisfies Prisma.InvoiceWhereInput;
    const lines = {
      where: { archivedAt: null, invoice: invoiceScope(caller) },
      select: {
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
          vendorPayoutScope(caller),
          { status: 'DUE', heldAt: null },
          {
            joining: {
              OR: [
                { invoiceLines: { some: { archivedAt: null, invoice } } },
                {
                  submission: {
                    invoiceLines: { some: { archivedAt: null, invoice } },
                  },
                },
              ],
            },
          },
        ],
      },
      select: {
        id: true,
        code: true,
        vendor: { select: { name: true } },
        kind: true,
        basisPoints: true,
        amountPaise: true,
        adjustmentPaise: true,
        paidPaise: true,
        joining: {
          select: {
            invoiceLines: lines,
            submission: { select: { invoiceLines: lines } },
          },
        },
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: PAYOUT_NOTICE_PAGE,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const payouts = rows.flatMap((row) => {
      const line =
        row.joining.invoiceLines[0] ?? row.joining.submission.invoiceLines[0];
      if (!line) return [];
      return [
        {
          id: row.id,
          code: row.code,
          vendorName: row.vendor.name,
          kind: row.kind,
          basisPoints: row.basisPoints,
          amountPaise: row.amountPaise,
          adjustmentPaise: row.adjustmentPaise,
          paidPaise: row.paidPaise,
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
