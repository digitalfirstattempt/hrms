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
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ExportReportQuery, ReportQuery } from './dto/report.query.js';
import type { ReportResponse } from './dto/report.response.js';
import { reportCsv } from './report-csv.js';
import { REPORTS, type ReportFilters } from './report-defs.js';
import {
  pipelineMetrics,
  successPercent,
  type Caller,
  type Metrics,
} from './report-metrics.js';

export type ReportExport = { fileName: string; csv: string };

/** The four pipeline counts and the success rate over a window, for everything the caller may see. */
export type PipelineSummary = Metrics & {
  from: string;
  to: string;
  successPercent: number | null;
};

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
      READ_TRANSACTION,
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
    }, READ_TRANSACTION);
    return {
      fileName: `${REPORT_LABEL[kind].toLowerCase().replaceAll(' ', '-')}-${filters.from}-to-${filters.to}.csv`,
      csv: reportCsv(
        report.columns,
        body.rows.map((row) => row.cells),
        body.totals,
      ),
    };
  }

  /**
   * The pipeline counts of the whole caller's scope over a window, with the numbers and rules of
   * the reports and the dashboard (T-603). The window defaults like a report's: this month so far.
   */
  async summary(
    user: Caller,
    query: { from?: string; to?: string },
    now = new Date(),
  ): Promise<PipelineSummary> {
    const { from, to } = this.window(query, now);
    const metrics = await this.prisma.$transaction(
      (db) => pipelineMetrics(db, user, { from, to }, {}),
      READ_TRANSACTION,
    );
    return { from, to, ...metrics, successPercent: successPercent(metrics) };
  }

  /** The window of a report: this month so far when `from` or `to` is left out. */
  private window(
    query: { from?: string; to?: string },
    now: Date,
  ): { from: string; to: string } {
    const today = indiaDay(now);
    const from = query.from ?? monthStartOf(today);
    const to = query.to ?? today;
    if (from > to) {
      throw new BadRequestException(
        'The from date must be on or before the to date.',
      );
    }
    return { from, to };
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
    const { from, to } = this.window(query, now);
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
