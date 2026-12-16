import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { siteKeyOf } from '@fa/shared';
import { indiaDay } from '../common/date-only.js';
import { invoiceClientScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Caller } from '../cost-sheet/cost-sheet-sql.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  StaffingBulkQuery,
  StaffingBulkRaiseDto,
} from './dto/staffing-bulk.dto.js';
import type {
  StaffingBulkClient,
  StaffingBulkPage,
  StaffingBulkRaised,
  StaffingBulkResult,
  StaffingBulkRow,
} from './dto/staffing-bulk.response.js';
import { StaffingInvoicesService } from './staffing-invoices.service.js';

/** The reason an HTTP error carries, or null for a bug (which must not read as a client problem). */
function reasonOf(e: unknown): string | null {
  return e instanceof HttpException ? e.message : null;
}

const CHECK_FAILED = 'This could not be checked. Try again.';
const RAISE_FAILED = 'This invoice could not be raised. Try again.';

/**
 * Raise the month's payroll staffing invoices for every client in one go (T-1071, F-168, D-1124). It adds no billing
 * rule: each row is the single-client `preview` and each raise is the single-client `raise`, so the numbers, GST,
 * extras and locks are the ones a one-by-one raise uses. A failing row is reported and the others still go.
 */
@Injectable()
export class StaffingBulkService {
  private readonly logger = new Logger(StaffingBulkService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly staffing: StaffingInvoicesService,
  ) {}

  private assertMonth(month: string, now: Date) {
    if (month > indiaDay(now).slice(0, 7)) {
      throw new BadRequestException(
        "A month that has not started can't be invoiced.",
      );
    }
  }

  async preview(
    caller: Caller,
    query: StaffingBulkQuery,
    now: Date = new Date(),
  ): Promise<StaffingBulkPage> {
    this.assertMonth(query.month, now);
    const where: Prisma.ClientWhereInput = {
      AND: [
        invoiceClientScope(caller),
        {
          archivedAt: null,
          serviceType: { in: ['PAYROLL_STAFFING', 'BOTH'] },
          ...(query.q
            ? { name: { contains: query.q, mode: 'insensitive' } }
            : {}),
        },
      ],
    };
    const [total, clients] = await this.prisma.$transaction(
      [
        this.prisma.client.count({ where }),
        this.prisma.client.findMany({
          where,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          select: { id: true, name: true },
          ...pageArgs(query),
        }),
      ],
      READ_TRANSACTION,
    );
    const items: StaffingBulkClient[] = [];
    for (const c of clients) {
      items.push({
        clientId: c.id,
        clientName: c.name,
        rows: await this.rowsFor(caller, c.id, query.month, now),
      });
    }
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** One row for a client billed once, one per site for a client billed per site. */
  private async rowsFor(
    caller: Caller,
    clientId: string,
    month: string,
    now: Date,
  ): Promise<StaffingBulkRow[]> {
    let sites: (string | null)[] = [null];
    try {
      const found = await this.staffing.sites(caller, { clientId, month });
      if (found.mode === 'PER_SITE' && found.sites.length > 0) {
        sites = found.sites.map((s) => s.site);
      }
    } catch (e) {
      return [this.problemRow(null, this.reason(e, CHECK_FAILED))];
    }
    const rows: StaffingBulkRow[] = [];
    for (const site of sites) {
      try {
        const p = await this.staffing.preview(
          caller,
          { clientId, month, site },
          now,
        );
        rows.push({
          site,
          status: p.existingInvoice ? 'INVOICED' : 'READY',
          problem: null,
          headcount: p.basis.headcount,
          subtotalPaise: p.subtotalPaise,
          totalPaise: p.totalPaise,
          warning: p.warning,
          invoice: p.existingInvoice,
        });
      } catch (e) {
        rows.push(this.problemRow(site, this.reason(e, CHECK_FAILED)));
      }
    }
    return rows;
  }

  /** The sentence a row shows: an HTTP error's own, else `fallback` (the raw message of a bug is only logged by name). */
  private reason(e: unknown, fallback: string): string {
    const known = reasonOf(e);
    if (known !== null) return known;
    this.logger.error(
      `Bulk staffing invoice row failed: ${e instanceof Error ? e.name : 'unknown error'}`,
    );
    return fallback;
  }

  private problemRow(site: string | null, problem: string): StaffingBulkRow {
    return {
      site,
      status: 'PROBLEM',
      problem,
      headcount: null,
      subtotalPaise: null,
      totalPaise: null,
      warning: null,
      invoice: null,
    };
  }

  /**
   * Raises the ticked invoices one after another, each in its own transaction on the next gapless number. The
   * client-approved extras the preview ticks are billed, as a one-by-one raise of the untouched preview would.
   * `onRaised` runs after each success (the controller emits the webhook there).
   */
  async raise(
    caller: Caller,
    dto: StaffingBulkRaiseDto,
    onRaised: (r: { invoiceId: string; clientId: string }) => Promise<void>,
    now: Date = new Date(),
  ): Promise<StaffingBulkRaised> {
    this.assertMonth(dto.month, now);
    const seen = new Set<string>();
    for (const item of dto.items) {
      const key = `${item.clientId}|${siteKeyOf(item.site ?? '')}`;
      if (seen.has(key)) {
        throw new BadRequestException('An invoice is ticked twice.');
      }
      seen.add(key);
    }
    const names = new Map(
      (
        await this.prisma.client.findMany({
          where: {
            AND: [
              { id: { in: dto.items.map((i) => i.clientId) } },
              invoiceClientScope(caller),
              { archivedAt: null },
            ],
          },
          select: { id: true, name: true },
        })
      ).map((c) => [c.id, c.name]),
    );
    const results: StaffingBulkResult[] = [];
    for (const item of dto.items) {
      const base = {
        clientId: item.clientId,
        clientName: names.get(item.clientId) ?? null,
        site: item.site ?? null,
      };
      try {
        const body = {
          clientId: item.clientId,
          month: dto.month,
          site: item.site ?? null,
          invoiceDate: dto.invoiceDate ?? null,
        };
        const p = await this.staffing.preview(caller, body, now);
        const invoice = await this.staffing.raise(
          caller,
          {
            ...body,
            extraIds: p.availableExtras
              .filter((e) => e.included)
              .map((e) => e.id),
          },
          now,
        );
        results.push({
          ...base,
          invoice: { id: invoice.id, number: invoice.number },
          totalPaise: invoice.totalPaise,
          error: null,
        });
        try {
          await onRaised({ invoiceId: invoice.id, clientId: item.clientId });
        } catch (hook) {
          // The invoice is written; a failed hook must not add a second, failed row for it.
          this.reason(hook, RAISE_FAILED);
        }
      } catch (e) {
        const error = this.reason(e, RAISE_FAILED);
        results.push({ ...base, invoice: null, totalPaise: null, error });
      }
    }
    const raised = results.filter((r) => r.invoice).length;
    return { raised, failed: results.length - raised, results };
  }
}
