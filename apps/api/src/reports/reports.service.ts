import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  REPORT_EXPORT_MAX_ROWS,
  REPORT_LABEL,
  REPORT_COST_CENTRE_FILTER,
  REPORT_JOININGS_SORT,
  REPORT_STATUS_FILTER,
  canOpenReport,
  type ReportKind,
} from '@fa/shared';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { indiaDay } from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobCapacityService } from './job-capacity.service.js';
import type { CompareRecruitersQuery } from './dto/compare.query.js';
import type {
  CompareRecruiterPage,
  RecruiterComparisonResponse,
} from './dto/compare.response.js';
import type { DropoutsQuery } from './dto/dropouts.query.js';
import type { DropoutsResponse } from './dto/dropouts.response.js';
import type { WorkloadQuery } from './dto/workload.query.js';
import type { RecruiterWorkloadResponse } from './dto/workload.response.js';
import type { ExportReportQuery, ReportQuery } from './dto/report.query.js';
import type { ReportResponse } from './dto/report.response.js';
import {
  comparableRecruiters,
  compareRecruiters,
  monthWindow,
} from './recruiter-comparison.js';
import { dropoutAnalytics } from './dropout-analytics.js';
import { recruiterWorkload } from './recruiter-workload.js';
import { reportCsv } from './report-csv.js';
import { REPORTS, type ReportFilters } from './report-defs.js';
import {
  pipelineMetrics,
  reportWindow,
  successPercent,
  type Caller,
  type Metrics,
} from './report-metrics.js';

export type ReportExport = { fileName: string; csv: string; rowCount: number };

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly capacity: JobCapacityService,
  ) {}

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
      rowCount: body.rows.length,
    };
  }

  /**
   * The pipeline counts of the whole caller's scope over a window, with the numbers and rules of
   * the reports and the dashboard (T-603). The window defaults like a report's: this whole month.
   */
  async summary(
    user: Caller,
    query: { from?: string; to?: string },
    now = new Date(),
  ): Promise<PipelineSummary> {
    const { from, to } = reportWindow(query, now);
    const metrics = await this.prisma.$transaction(
      (db) => pipelineMetrics(db, user, { from, to }, {}),
      READ_TRANSACTION,
    );
    return { from, to, ...metrics, successPercent: successPercent(metrics) };
  }

  /**
   * The recruiters the caller may compare, a page of them by name (T-772): the same people as the
   * Recruiter report, so the role that opens that report opens this (403 for the rest).
   */
  async comparable(
    user: Caller,
    query: PaginationQuery,
  ): Promise<CompareRecruiterPage> {
    this.assertMayCompare(user);
    const body = await this.prisma.$transaction(
      (db) => comparableRecruiters(db, user, query, pageArgs(query)),
      READ_TRANSACTION,
    );
    return { ...body, page: query.page, pageSize: query.pageSize };
  }

  /**
   * Two to five recruiters side by side for one India month (T-772, D-046): the Recruiter report's
   * counts for the month's days and the month's targets. Every recruiter must be in the caller's
   * scope, else 404 for the request.
   */
  async compare(
    user: Caller,
    query: CompareRecruitersQuery,
    now = new Date(),
  ): Promise<RecruiterComparisonResponse> {
    this.assertMayCompare(user);
    const month = query.month ?? indiaDay(now).slice(0, 7);
    const items = await this.prisma.$transaction(
      (db) => compareRecruiters(db, user, query.userIds, month),
      READ_TRANSACTION,
    );
    return {
      month,
      ...monthWindow(month),
      generatedAt: now.toISOString(),
      items,
    };
  }

  /**
   * Who carries how much (T-844, F-111, D-157): open jobs and active candidates of the recruiters
   * the Recruiter report lists, so the role that opens that report opens this (403 for the rest).
   */
  async workload(
    user: Caller,
    query: WorkloadQuery,
    now = new Date(),
  ): Promise<RecruiterWorkloadResponse> {
    this.assertMayCompare(user);
    const agencyCapacity = await this.capacity.agencyCapacity(user.agencyId);
    const body = await this.prisma.$transaction(
      (db) =>
        recruiterWorkload(db, user, query, pageArgs(query), agencyCapacity),
      READ_TRANSACTION,
    );
    return {
      ...body,
      generatedAt: now.toISOString(),
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * No-shows, dropout reasons and funnel leakage (T-842, F-109, D-171) over the report window, for
   * the roles that open the Recruiter report (403 for the rest), inside the caller's data scope.
   */
  async dropouts(
    user: Caller,
    query: DropoutsQuery,
    now = new Date(),
  ): Promise<DropoutsResponse> {
    this.assertMayCompare(user);
    const range = reportWindow(query, now);
    const body = await this.prisma.$transaction(
      (db) => dropoutAnalytics(db, user, range),
      READ_TRANSACTION,
    );
    return { ...range, generatedAt: now.toISOString(), ...body };
  }

  private assertMayCompare(user: Caller): void {
    if (!canOpenReport(user.role, 'RECRUITER')) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
  }

  /** Checks the role and the filters; fills the window with this whole month when it is left out. */
  private filters(
    user: Caller,
    kind: ReportKind,
    query: Pick<
      ReportQuery,
      'from' | 'to' | 'q' | 'status' | 'costCentre' | 'sort'
    >,
    now: Date,
  ): ReportFilters {
    if (!canOpenReport(user.role, kind)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const { from, to } = reportWindow(query, now);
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
    const costCentre = query.costCentre || undefined;
    if (costCentre !== undefined && !REPORT_COST_CENTRE_FILTER.includes(kind)) {
      throw new BadRequestException('This report has no cost centre filter.');
    }
    if (query.sort !== undefined && !REPORT_JOININGS_SORT.includes(kind)) {
      throw new BadRequestException(
        'This report cannot be listed by joinings.',
      );
    }
    return {
      from,
      to,
      q: query.q || undefined,
      status,
      costCentre,
      sort: query.sort,
    };
  }
}
