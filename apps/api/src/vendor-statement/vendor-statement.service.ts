import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  VENDOR_STATEMENT_EXPORT_MAX_ROWS,
  VENDOR_TICKET_STATUS_LABEL,
  VENDOR_LIABILITY_REASON_LABEL,
  clientDisplayName,
} from '@fa/shared';
import { clientNameOf, maskClientName } from '../common/client-name.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  vendorPayoutScope,
  vendorScope,
  vendorTicketScope,
} from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  indiaDayStart,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PayoutForecastService } from '../vendor-payouts/payout-forecast.service.js';
import type { VendorStatementQuery } from './dto/vendor-statement.query.js';
import type {
  VendorStatementLine,
  VendorStatementPage,
  VendorStatementTotals,
  VendorStatementVendor,
} from './dto/vendor-statement.response.js';
import { buildLedger, type LedgerLine } from './statement-ledger.js';
import { statementCsv } from './statement-csv.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** Rows read per query while a vendor's whole history is gathered. */
const BATCH = 500;

const NOT_FOUND = 'This vendor was not found.';

type Statement = {
  vendor: VendorStatementVendor;
  from: string | null;
  to: string | null;
  lines: VendorStatementLine[];
  totals: VendorStatementTotals;
};

/** Every row `read` returns, in id-ordered batches: never one unbounded query. */
async function readAll<T extends { id: string }>(
  read: (page: {
    take: number;
    skip?: number;
    cursor?: { id: string };
  }) => Promise<T[]>,
): Promise<T[]> {
  const found: T[] = [];
  let cursor: string | undefined;
  for (;;) {
    const rows = await read({
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    found.push(...rows);
    if (rows.length < BATCH) return found;
    cursor = rows[rows.length - 1].id;
  }
}

/**
 * Vendor statement (T-853, F-120, D-237 to D-239; part payments and adjustments T-852, D-255): read-only. One vendor's submissions, joinings,
 * payouts and tickets as dated lines with a running balance of what is owed to it, over a date
 * range. Nothing is stored: the payouts (`vendor_payouts`, the one definition of what is owed),
 * their cancellation events, the tickets and the vendor's submissions and joinings are read as
 * they are. Scope is `vendorScope` (Owner and Accounts all, a Manager their own vendors); the
 * route's roles refuse a TL and a Recruiter.
 */
@Injectable()
export class VendorStatementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly forecasts: PayoutForecastService,
  ) {}

  /** One page of the statement lines, with totals over the whole range. */
  async statement(
    caller: Caller,
    vendorId: string,
    query: VendorStatementQuery,
  ): Promise<VendorStatementPage> {
    const { vendor, from, to, lines, totals } = await this.load(
      caller,
      vendorId,
      query,
    );
    const start = (query.page - 1) * query.pageSize;
    const { count, expectedPaise, unpricedCount } = (
      await this.forecasts.forecast(caller, {
        vendorId,
        page: 1,
        pageSize: 1,
      })
    ).totals;
    return {
      items: lines.slice(start, start + query.pageSize),
      total: lines.length,
      page: query.page,
      pageSize: query.pageSize,
      vendor,
      from,
      to,
      totals,
      forecast: { count, expectedPaise, unpricedCount },
    };
  }

  /** The whole range as a CSV file; 400 when it holds more lines than an export allows. */
  async exportCsv(
    caller: Caller,
    vendorId: string,
    query: VendorStatementQuery,
  ): Promise<{ fileName: string; csv: string }> {
    const { vendor, from, to, lines, totals } = await this.load(
      caller,
      vendorId,
      query,
    );
    if (lines.length > VENDOR_STATEMENT_EXPORT_MAX_ROWS) {
      throw new BadRequestException(
        `This range has more than ${VENDOR_STATEMENT_EXPORT_MAX_ROWS} lines and an export holds at most that many. Choose a shorter range, then export again.`,
      );
    }
    const code = `VEN-${String(vendor.code).padStart(4, '0')}`;
    return {
      fileName: `vendor-statement-${code}-${from ?? 'start'}-to-${to ?? 'today'}.csv`,
      csv: statementCsv(lines, totals, from),
    };
  }

  private async load(
    caller: Caller,
    vendorId: string,
    query: VendorStatementQuery,
  ): Promise<Statement> {
    const from = query.from ?? null;
    const to = query.to ?? null;
    if (from !== null && to !== null && to < from) {
      throw new BadRequestException(
        'The to date cannot be before the from date.',
      );
    }
    const vendor = await this.prisma.vendor.findFirst({
      where: { AND: [{ id: vendorId }, vendorScope(caller)] },
      select: { id: true, code: true, name: true },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);
    const lines = await this.prisma.$transaction(
      (tx) => this.gather(tx, caller, vendorId, from, to),
      READ_TRANSACTION,
    );
    return { vendor, from, to, ...buildLedger(lines, from, to) };
  }

  /**
   * Every line of the vendor up to `to`. Payouts are read in full whatever `from` is, since the
   * opening balance is their sum before it; submissions, joinings and tickets only inside the range.
   */
  private async gather(
    tx: Prisma.TransactionClient,
    caller: Caller,
    vendorId: string,
    from: string | null,
    to: string | null,
  ): Promise<LedgerLine[]> {
    const dayRange = (): Prisma.DateTimeFilter | undefined =>
      from || to
        ? {
            ...(from ? { gte: indiaDayStart(from) } : {}),
            ...(to ? { lt: indiaDayStart(addDays(to, 1)) } : {}),
          }
        : undefined;
    const dateRange = (): Prisma.DateTimeFilter | undefined =>
      from || to
        ? {
            ...(from ? { gte: toDbDate(from) } : {}),
            ...(to ? { lte: toDbDate(to) } : {}),
          }
        : undefined;
    const createdAt = dayRange();
    const joiningDate = dateRange();
    const ofVendor = { candidate: { vendorId } };

    const [payouts, submissions, joinings, tickets] = await Promise.all([
      readAll((page) =>
        tx.vendorPayout.findMany({
          where: { AND: [{ vendorId }, vendorPayoutScope(caller)] },
          select: {
            id: true,
            code: true,
            amountPaise: true,
            adjustmentPaise: true,
            status: true,
            cancelledReason: true,
            createdAt: true,
            payments: {
              where: { reversedAt: null },
              orderBy: [{ paidOn: 'asc' }, { id: 'asc' }],
              select: {
                id: true,
                amountPaise: true,
                tdsPaise: true,
                paidOn: true,
                reference: true,
                createdAt: true,
              },
            },
            adjustments: {
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              select: {
                id: true,
                amountPaise: true,
                reason: true,
                createdAt: true,
              },
            },
            liabilities: {
              where: { status: 'APPROVED', clawbackPaise: { gt: 0 } },
              select: {
                id: true,
                clawbackPaise: true,
                decidedAt: true,
                recoveredAt: true,
                reason: true,
                offsets: {
                  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                  select: { id: true, offsetPaise: true, createdAt: true },
                },
              },
            },
            updatedAt: true,
            joining: {
              select: {
                joiningDate: true,
                submission: {
                  select: {
                    candidate: { select: { id: true, code: true, name: true } },
                    // Only to keep a hidden client's name out of the staff notes below (T-2507).
                    requirement: {
                      select: {
                        showClientName: true,
                        client: { select: { name: true } },
                      },
                    },
                  },
                },
              },
            },
            events: {
              where: { kind: 'CANCELLED' },
              orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
              take: 1,
              select: { createdAt: true },
            },
          },
          orderBy: { id: 'asc' },
          ...page,
        }),
      ),
      readAll((page) =>
        tx.submission.findMany({
          where: {
            AND: [
              LIVE_SUBMISSION,
              ofVendor,
              ...(createdAt ? [{ createdAt }] : []),
            ],
          },
          select: {
            id: true,
            createdAt: true,
            candidate: { select: { id: true, code: true, name: true } },
            requirement: {
              select: {
                title: true,
                showClientName: true,
                client: { select: { name: true } },
              },
            },
          },
          orderBy: { id: 'asc' },
          ...page,
        }),
      ),
      readAll((page) =>
        tx.joining.findMany({
          where: {
            AND: [
              JOINED_JOINING,
              { submission: ofVendor },
              ...(joiningDate ? [{ joiningDate }] : []),
            ],
          },
          select: {
            id: true,
            joiningDate: true,
            createdAt: true,
            submission: {
              select: {
                candidate: { select: { id: true, code: true, name: true } },
              },
            },
          },
          orderBy: { id: 'asc' },
          ...page,
        }),
      ),
      readAll((page) =>
        tx.vendorTicket.findMany({
          where: {
            AND: [
              { vendorId },
              vendorTicketScope(caller),
              ...(createdAt ? [{ createdAt }] : []),
            ],
          },
          select: {
            id: true,
            code: true,
            subject: true,
            status: true,
            createdAt: true,
            candidate: { select: { id: true, code: true, name: true } },
          },
          orderBy: { id: 'asc' },
          ...page,
        }),
      ),
    ]);

    const lines: LedgerLine[] = [];
    for (const p of payouts) {
      const { candidate, requirement } = p.joining.submission;
      // A staff note may name the client, and the statement is handed to the vendor (D-510): the portal's rule applies.
      const vendorSafe = (note: string) =>
        requirement.showClientName
          ? note
          : maskClientName(note, requirement.client.name);
      const base = { candidate, code: p.code, detail: null };
      lines.push({
        ...base,
        key: `EARNING:${p.id}`,
        date: fromDbDate(p.joining.joiningDate),
        kind: 'EARNING',
        amountPaise: p.amountPaise,
        at: p.createdAt.getTime(),
      });
      for (const adjustment of p.adjustments) {
        lines.push({
          ...base,
          key: `ADJUSTMENT:${adjustment.id}`,
          date: indiaDay(adjustment.createdAt),
          kind: 'ADJUSTMENT',
          detail: vendorSafe(adjustment.reason),
          amountPaise: adjustment.amountPaise,
          at: adjustment.createdAt.getTime(),
        });
      }
      for (const liability of p.liabilities) {
        const clawbackPaise = liability.clawbackPaise ?? 0;
        const decidedAt = liability.decidedAt as Date;
        lines.push({
          ...base,
          key: `LIABILITY:${liability.id}`,
          date: indiaDay(decidedAt),
          at: decidedAt.getTime(),
          kind: 'LIABILITY',
          // The vendor-safe reason only: the statement is handed to the vendor, the staff note is internal (D-510).
          detail: VENDOR_LIABILITY_REASON_LABEL[liability.reason],
          amountPaise: -clawbackPaise,
        });
        // Each part netted into a later payout is its own recovery (T-2303, D-22303); what was marked received by hand is the rest.
        for (const offset of liability.offsets) {
          lines.push({
            ...base,
            key: `RECOVERY:${offset.id}`,
            date: indiaDay(offset.createdAt),
            kind: 'RECOVERY',
            amountPaise: offset.offsetPaise,
            at: offset.createdAt.getTime(),
          });
        }
        const byHandPaise =
          clawbackPaise -
          liability.offsets.reduce((sum, o) => sum + o.offsetPaise, 0);
        if (liability.recoveredAt && byHandPaise > 0) {
          lines.push({
            ...base,
            key: `RECOVERY:${liability.id}`,
            date: indiaDay(liability.recoveredAt),
            kind: 'RECOVERY',
            amountPaise: byHandPaise,
            at: liability.recoveredAt.getTime(),
          });
        }
      }
      if (p.status === 'CANCELLED') {
        const cancelledAt = p.events[0]?.createdAt ?? p.updatedAt;
        lines.push({
          ...base,
          key: `CANCELLATION:${p.id}`,
          date: indiaDay(cancelledAt),
          at: cancelledAt.getTime(),
          kind: 'CANCELLATION',
          detail: p.cancelledReason && vendorSafe(p.cancelledReason),
          amountPaise: -(p.amountPaise + p.adjustmentPaise),
        });
      }
      for (const payment of p.payments) {
        const paidOn = fromDbDate(payment.paidOn) as string;
        if (payment.tdsPaise > 0) {
          lines.push({
            ...base,
            key: `TDS:${payment.id}`,
            date: paidOn,
            kind: 'TDS',
            amountPaise: -payment.tdsPaise,
            at: payment.createdAt.getTime(),
          });
        }
        lines.push({
          ...base,
          key: `PAYMENT:${payment.id}`,
          date: paidOn,
          kind: 'PAYMENT',
          detail: payment.reference,
          amountPaise: -(payment.amountPaise - payment.tdsPaise),
          at: payment.createdAt.getTime(),
        });
      }
    }
    for (const s of submissions) {
      lines.push({
        key: `SUBMISSION:${s.id}`,
        date: indiaDay(s.createdAt),
        kind: 'SUBMISSION',
        candidate: s.candidate,
        code: null,
        detail: `${s.requirement.title}, ${clientDisplayName(clientNameOf(s.requirement))}`,
        amountPaise: null,
        at: s.createdAt.getTime(),
      });
    }
    for (const j of joinings) {
      lines.push({
        key: `JOINING:${j.id}`,
        date: fromDbDate(j.joiningDate),
        kind: 'JOINING',
        candidate: j.submission.candidate,
        code: null,
        detail: null,
        amountPaise: null,
        at: j.createdAt.getTime(),
      });
    }
    for (const t of tickets) {
      lines.push({
        key: `TICKET:${t.id}`,
        date: indiaDay(t.createdAt),
        kind: 'TICKET',
        candidate: t.candidate,
        code: t.code,
        detail: `${t.subject} (${VENDOR_TICKET_STATUS_LABEL[t.status]})`,
        amountPaise: null,
        at: t.createdAt.getTime(),
      });
    }
    return lines;
  }
}
