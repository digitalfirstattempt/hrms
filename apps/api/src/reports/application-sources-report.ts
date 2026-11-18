import { applicationSourceLabel } from '@fa/shared';
import { requirementScope } from '../common/data-scope.js';
import {
  indiaDay,
  indiaDayStart,
  monthLabel,
  nextMonthStartOf,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ReportCell, ReportRow } from './dto/report.response.js';
import type {
  PageArgs,
  ReportBody,
  ReportFilters,
  RunnableReport,
} from './report-defs.js';
import { instants, type Caller, type Db } from './report-metrics.js';

/**
 * Applications by source (T-1801, Excel FLOW-019 "source filters and reports", D-2211): public job applications per India
 * month, stored source and job, with how many were made candidates. Scope is the Applications tab's: `requirementScope`
 * on the application's job, so the report and `GET /job-applications/sources` count the same rows. Search matches the
 * source tag or the job title. Months are cut in Prisma (one `groupBy` per month the data spans inside the window), so
 * the scope stays the one builder and is never rewritten as SQL.
 */
function applicationsWhere(
  user: Caller,
  f: ReportFilters,
): Prisma.JobApplicationWhereInput {
  const filters: Prisma.JobApplicationWhereInput[] = [
    { requirement: requirementScope(user) },
    { createdAt: instants(f) },
  ];
  if (f.q) {
    filters.push({
      OR: [
        { source: { contains: f.q, mode: 'insensitive' } },
        { requirement: { title: { contains: f.q, mode: 'insensitive' } } },
      ],
    });
  }
  return { AND: filters };
}

type Group = {
  month: string;
  source: string;
  requirementId: string;
  applications: number;
  converted: number;
};

/** India months `YYYY-MM` from the one holding `first` to the one holding `last`. */
export function monthsBetween(first: Date, last: Date): string[] {
  const months: string[] = [];
  const end = indiaDay(last).slice(0, 7);
  for (let day = `${indiaDay(first).slice(0, 7)}-01`; ; ) {
    const month = day.slice(0, 7);
    months.push(month);
    if (month >= end) return months;
    day = nextMonthStartOf(day);
  }
}

/** Every month, source and job group the filters match, newest month first, most applications first. */
async function groups(db: Db, user: Caller, f: ReportFilters) {
  const where = applicationsWhere(user, f);
  const [span, totalApplications, totalConverted] = await Promise.all([
    db.jobApplication.aggregate({
      where,
      _min: { createdAt: true },
      _max: { createdAt: true },
    }),
    db.jobApplication.count({ where }),
    db.jobApplication.count({
      where: { AND: [where, { candidateId: { not: null } }] },
    }),
  ]);
  const found: Group[] = [];
  if (span._min.createdAt && span._max.createdAt) {
    for (const month of monthsBetween(
      span._min.createdAt,
      span._max.createdAt,
    )) {
      const inMonth: Prisma.JobApplicationWhereInput = {
        AND: [
          where,
          {
            createdAt: {
              gte: indiaDayStart(`${month}-01`),
              lt: indiaDayStart(nextMonthStartOf(`${month}-01`)),
            },
          },
        ],
      };
      const [all, converted] = await Promise.all([
        db.jobApplication.groupBy({
          by: ['source', 'requirementId'],
          where: inMonth,
          _count: { _all: true },
        }),
        db.jobApplication.groupBy({
          by: ['source', 'requirementId'],
          where: { AND: [inMonth, { candidateId: { not: null } }] },
          _count: { _all: true },
        }),
      ]);
      const made = new Map(
        converted.map((g) => [
          `${g.source}:${g.requirementId}`,
          g._count._all,
        ]),
      );
      for (const g of all) {
        found.push({
          month,
          source: g.source,
          requirementId: g.requirementId,
          applications: g._count._all,
          converted: made.get(`${g.source}:${g.requirementId}`) ?? 0,
        });
      }
    }
  }
  found.sort(
    (a, b) =>
      b.month.localeCompare(a.month) ||
      b.applications - a.applications ||
      a.source.localeCompare(b.source) ||
      a.requirementId.localeCompare(b.requirementId),
  );
  return { found, totalApplications, totalConverted };
}

export const applicationSources: RunnableReport = {
  columns: [
    { key: 'month', label: 'Month', format: 'TEXT' },
    { key: 'source', label: 'Source', format: 'TEXT' },
    { key: 'job', label: 'Job', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'applications', label: 'Applications', format: 'COUNT' },
    { key: 'converted', label: 'Made candidates', format: 'COUNT' },
  ],
  async count(db, user, f) {
    return (await groups(db, user, f)).found.length;
  },
  async run(
    db: Db,
    user: Caller,
    f: ReportFilters,
    page: PageArgs,
  ): Promise<ReportBody> {
    const { found, totalApplications, totalConverted } = await groups(
      db,
      user,
      f,
    );
    const slice = found.slice(page.skip, page.skip + page.take);
    const jobs = await db.requirement.findMany({
      where: { id: { in: [...new Set(slice.map((g) => g.requirementId))] } },
      select: { id: true, code: true, title: true },
    });
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const rows = slice.map((g): ReportRow => {
      const job = byId.get(g.requirementId);
      const cells: ReportCell[] = [
        monthLabel(g.month),
        applicationSourceLabel(g.source),
        job?.title ?? null,
        job ? `REQ-${String(job.code).padStart(4, '0')}` : null,
        g.applications,
        g.converted,
      ];
      return { id: `${g.month}:${g.source}:${g.requirementId}`, cells };
    });
    return {
      rows,
      total: found.length,
      totals: ['Total', null, null, null, totalApplications, totalConverted],
    };
  },
};
