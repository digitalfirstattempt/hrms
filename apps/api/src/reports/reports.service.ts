import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  REPORT_EXPORT_MAX_ROWS,
  REPORT_LABEL,
  REPORT_STATUS_FILTER,
  canOpenReport,
  type ReportKind,
} from '@fa/shared';
import { pageArgs } from '../common/pagination.query.js';
import { indiaDay, monthStartOf } from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ExportReportQuery, ReportQuery } from './dto/report.query.js';
import type { ReportResponse } from './dto/report.response.js';
import { reportCsv } from './report-csv.js';
import { REPORTS, type ReportFilters } from './report-defs.js';
import type { Caller } from './report-metrics.js';

/** A report counts thousands of small queries for a full export; give the transaction room (D-046). */
const TRANSACTION = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  timeout: 60_000,
  maxWait: 10_000,
} as const;

export type ReportExport = { fileName: string; csv: string };

/**
 * The standard reports (T-602, D-046). Every number is counted here, in one repeatable-read
 * transaction, with the caller's data scope `AND`ed into each query (`report-metrics.ts`). The
 * CSV export runs the same code as the screen and writes the cells it returns, so the file and the
 * page agree by construction.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    user: Caller,
    kind: ReportKind,
    query: ReportQuery,
    now = new Date(),
  ): Promise<ReportResponse> {
    const filters = this.filters(user, kind, query, now);
    const report = REPORTS[kind];
    const body = await this.prisma.$transaction(
      (db) => report.run(db, user, filters, pageArgs(query), indiaDay(now)),
      TRANSACTION,
    );
    return {
      kind,
      title: REPORT_LABEL[kind],
      from: filters.from,
      to: filters.to,
      generatedAt: now.toISOString(),
      columns: report.columns,
      items: body.rows,
      total: body.total,
      page: query.page,
      pageSize: query.pageSize,
      totals: body.totals,
    };
  }

  /**
   * Every row the filters match, as a CSV. At most `REPORT_EXPORT_MAX_ROWS` rows: a bigger
   * report is refused with a sentence, never cut short, so the file always matches the screen.
   */
  async export(
    user: Caller,
    kind: ReportKind,
    query: ExportReportQuery,
    now = new Date(),
  ): Promise<ReportExport> {
    const filters = this.filters(user, kind, query, now);
    const report = REPORTS[kind];
    const body = await this.prisma.$transaction(async (db) => {
      const total = await report.count(db, user, filters);
      if (total > REPORT_EXPORT_MAX_ROWS) {
        throw new BadRequestException(
          `This report has ${total} rows and an export holds at most ${REPORT_EXPORT_MAX_ROWS}. Search or pick a status to narrow it, then export again.`,
        );
      }
      return report.run(
        db,
        user,
        filters,
        { skip: 0, take: REPORT_EXPORT_MAX_ROWS },
        indiaDay(now),
      );
    }, TRANSACTION);
    return {
      fileName: `${REPORT_LABEL[kind].toLowerCase().replaceAll(' ', '-')}-${filters.from}-to-${filters.to}.csv`,
      csv: reportCsv(
        report.columns,
        body.rows.map((row) => row.cells),
        body.totals,
      ),
    };
  }

  /** Checks the role and the filters; fills the window with this month so far when it is left out. */
  private filters(
    user: Caller,
    kind: ReportKind,
    query: Pick<ReportQuery, 'from' | 'to' | 'q' | 'status'>,
    now: Date,
  ): ReportFilters {
    if (!canOpenReport(user.role, kind)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const today = indiaDay(now);
    const from = query.from ?? monthStartOf(today);
    const to = query.to ?? today;
    if (from > to) {
      throw new BadRequestException(
        'The from date must be on or before the to date.',
      );
    }
    const status = query.status || undefined;
    if (status !== undefined) {
      const allowed = REPORT_STATUS_FILTER[kind];
      if (!allowed) {
        throw new BadRequestException('This report has no status filter.');
      }
      if (!allowed.values.includes(status)) {
        throw new BadRequestException(`Choose a valid ${allowed.noun}.`);
      }
    }
    return { from, to, q: query.q || undefined, status };
  }
}
