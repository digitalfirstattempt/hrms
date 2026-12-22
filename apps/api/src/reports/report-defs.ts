import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABEL,
  REPORT_OTHERS_ID,
  REQUIREMENT_STATUSES,
  REQUIREMENT_STATUS_LABEL,
  VENDOR_STATUSES,
  VENDOR_STATUS_LABEL,
  type ReportKind,
} from '@fa/shared';
import {
  clientScope,
  peopleScope,
  requirementScope,
} from '../common/data-scope.js';
import { daysBetween, indiaDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  addRequirement,
  emptyCounts,
  vacancyRows,
} from '../requirements/vacancy-counts.js';
import {
  successPercent as vendorSuccessPercent,
  vendorCohorts,
  type VendorCohort,
} from '../vendors/vendor-performance.service.js';
import { vendorListWhere } from '../vendors/vendors.service.js';
import type {
  ReportCell,
  ReportColumn,
  ReportRow,
} from './dto/report.response.js';
import { applicationSources } from './application-sources-report.js';
import { FINANCE_REPORTS } from './finance-reports.js';
import {
  joiningsIn,
  metricCells,
  metricsLess,
  pipelineMetrics,
  type Caller,
  type Db,
  type Metrics,
  type ReportRange,
} from './report-metrics.js';

/** The filters every report takes: the window plus the optional search and status. */
export type ReportFilters = ReportRange & {
  q?: string;
  status?: string;
  /** An invoice's cost centre, matched whole and ignoring case; Client billing only (T-1486). */
  costCentre?: string;
  /** `joinings` lists the rows with the most joinings first, then the report's own order (`REPORT_JOININGS_SORT`). */
  sort?: 'joinings';
};

export type PageArgs = { skip: number; take: number };

/** What a report returns before it is shaped into a response: the page of rows and the totals row. */
export type ReportBody = {
  rows: ReportRow[];
  /** The named rows the filters match; the Others row is not counted. */
  total: number;
  totals: ReportCell[];
};

/** A report: how to list its rows and what each row counts. */
type ReportDef<Row> = {
  /** The columns before the pipeline numbers (name, code, status, ...). */
  lead: ReportColumn[];
  /** One page of rows plus how many rows match, with the same `where`. */
  find(
    db: Db,
    user: Caller,
    filters: ReportFilters,
    page: PageArgs,
    only?: IdFilter,
  ): Promise<{ rows: Row[]; total: number }>;
  rowId(row: Row): string;
  /** The id of the row a joining belongs to; set for the reports that can be listed by joinings. */
  joiningRow?(joining: RankedJoining): string | null;
  /** The row's own cells before the pipeline numbers. */
  leadCells(
    db: Db,
    user: Caller,
    row: Row,
    today: string,
  ): Promise<ReportCell[]>;
  /** The totals row's cells before the pipeline numbers; the first is "Total". */
  totalLead(
    db: Db,
    user: Caller,
    filters: ReportFilters,
  ): Promise<ReportCell[]>;
  /** The submissions that belong to one row. */
  rowSubmissions(row: Row): Prisma.SubmissionWhereInput;
  /** The submissions of every row the filters match. */
  totalSubmissions(
    user: Caller,
    filters: ReportFilters,
  ): Prisma.SubmissionWhereInput;
  /**
   * The lead cells of one more row for the work the caller can see that no named row holds, so the total covers all of
   * it and equals the other pipeline reports (T-2508, D-22508e). Absent = the report has no such row.
   */
  othersLead?: ReportCell[];
  /** Replaces the five pipeline columns (vendor report only). */
  numbers?: {
    columns: ReportColumn[];
    load(
      db: Db,
      user: Caller,
      filters: ReportFilters,
      ids: string[],
    ): Promise<{
      row(id: string, metrics: Metrics): ReportCell[];
      total(metrics: Metrics): ReportCell[];
    }>;
  };
};

/** Limits `find` to some rows, or leaves some out. */
type IdFilter = { in: string[] } | { notIn: string[] };

const RANKED_JOINING = {
  id: true,
  submission: {
    select: {
      ownerId: true,
      requirement: { select: { clientId: true } },
      candidate: { select: { vendorId: true } },
    },
  },
} satisfies Prisma.JoiningSelect;
type RankedJoining = Prisma.JoiningGetPayload<{
  select: typeof RANKED_JOINING;
}>;

/** Joinings read per round when a report is listed by joinings. */
const JOININGS_BATCH = 1000;

export type RunnableReport = {
  columns: ReportColumn[];
  /** How many rows the filters match, without counting any of them. */
  count(db: Db, user: Caller, filters: ReportFilters): Promise<number>;
  run(
    db: Db,
    user: Caller,
    filters: ReportFilters,
    page: PageArgs,
    today: string,
  ): Promise<ReportBody>;
};

const PIPELINE_COLUMNS: ReportColumn[] = [
  { key: 'submissions', label: 'Submissions', format: 'COUNT' },
  { key: 'interviews', label: 'Interviews', format: 'COUNT' },
  { key: 'selections', label: 'Selections', format: 'COUNT' },
  { key: 'joinings', label: 'Joinings', format: 'COUNT' },
  { key: 'success', label: 'Success %', format: 'PERCENT' },
];

/** The four pipeline counts as they are. */
const pipelineNumbers = {
  row: (_id: string, metrics: Metrics) => metricCells(metrics),
  total: metricCells,
};

/** True when the filters narrow the rows, so work outside them is not missing from the report. */
function narrowed(f: ReportFilters): boolean {
  return Boolean(f.q || f.status);
}

/**
 * One page of rows with the most joinings in the window first; equal counts, and rows with none, keep the report's own
 * order. The joinings are the Joinings column's own (`joiningsIn`), read in batches and counted per row here, because
 * Prisma cannot group by a joining's client or vendor.
 */
async function findByJoinings<Row>(
  def: ReportDef<Row>,
  joiningRow: (joining: RankedJoining) => string | null,
  db: Db,
  user: Caller,
  f: ReportFilters,
  page: PageArgs,
): Promise<{ rows: Row[]; total: number }> {
  const where = joiningsIn(user, f, def.totalSubmissions(user, f));
  const counts = new Map<string, number>();
  let after: string | undefined;
  for (;;) {
    const batch: RankedJoining[] = await db.joining.findMany({
      where:
        after === undefined ? where : { AND: [where, { id: { gt: after } }] },
      select: RANKED_JOINING,
      orderBy: { id: 'asc' },
      take: JOININGS_BATCH,
    });
    for (const joining of batch) {
      const id = joiningRow(joining);
      if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    if (batch.length < JOININGS_BATCH) break;
    after = batch[batch.length - 1].id;
  }
  const ids = [...counts.keys()];
  const joined = await def.find(
    db,
    user,
    f,
    { skip: 0, take: ids.length },
    { in: ids },
  );
  const countOf = (row: Row) => counts.get(def.rowId(row)) ?? 0;
  const ranked = [...joined.rows].sort((a, b) => countOf(b) - countOf(a));
  const top = ranked.slice(page.skip, page.skip + page.take);
  const rest = await def.find(
    db,
    user,
    f,
    {
      skip: Math.max(0, page.skip - ranked.length),
      take: page.take - top.length,
    },
    { notIn: ids },
  );
  return { rows: [...top, ...rest.rows], total: ranked.length + rest.total };
}

/** Joins a def to the shared pipeline numbers and hides its row type behind `run`. */
function defineReport<Row>(def: ReportDef<Row>): RunnableReport {
  return {
    columns: [...def.lead, ...(def.numbers?.columns ?? PIPELINE_COLUMNS)],
    async count(db, user, filters) {
      return (await def.find(db, user, filters, { skip: 0, take: 1 })).total;
    },
    async run(db, user, filters, page, today) {
      const { rows, total } =
        filters.sort === 'joinings' && def.joiningRow
          ? await findByJoinings(def, def.joiningRow, db, user, filters, page)
          : await def.find(db, user, filters, page);
      const numbers = def.numbers
        ? await def.numbers.load(db, user, filters, rows.map(def.rowId))
        : pipelineNumbers;
      const items = await Promise.all(
        rows.map(async (row): Promise<ReportRow> => {
          const [lead, metrics] = await Promise.all([
            def.leadCells(db, user, row, today),
            pipelineMetrics(db, user, filters, def.rowSubmissions(row)),
          ]);
          const id = def.rowId(row);
          return { id, cells: [...lead, ...numbers.row(id, metrics)] };
        }),
      );
      const [lead, named] = await Promise.all([
        def.totalLead(db, user, filters),
        pipelineMetrics(db, user, filters, def.totalSubmissions(user, filters)),
      ]);
      let totals = named;
      if (def.othersLead && !narrowed(filters)) {
        // Everything the caller may see. What the named rows miss is the difference, never a negated filter: SQL's NOT
        // would drop a person whose reporting line is empty.
        totals = await pipelineMetrics(db, user, filters, {});
        const others = metricsLess(totals, named);
        const isLastPage =
          page.skip + page.take >= total &&
          (page.skip === 0 || page.skip < total);
        if (isLastPage && Object.values(others).some((n) => n > 0)) {
          items.push({
            id: REPORT_OTHERS_ID,
            cells: [...def.othersLead, ...metricCells(others)],
          });
        }
      }
      return {
        rows: items,
        total,
        totals: [...lead, ...numbers.total(totals)],
      };
    },
  };
}

const contains = (q: string) => ({ contains: q, mode: 'insensitive' as const });

/** `CLI-0001`, `REQ-0001`, `VEN-0001`: the code column, zero padded to four digits. */
function padded(prefix: string, code: number): string {
  return `${prefix}-${String(code).padStart(4, '0')}`;
}

/**
 * Active recruiters in the caller's people scope, narrowed by the name search. The Recruiter report's
 * rows and the recruiter comparison (T-772) both come from it, so they offer the same people.
 */
export function recruitersWhere(
  user: Caller,
  f: Pick<ReportFilters, 'q'>,
): Prisma.UserWhereInput {
  return {
    AND: [
      peopleScope(user),
      { role: 'RECRUITER', archivedAt: null },
      f.q ? { name: contains(f.q) } : {},
    ],
  };
}

/** Active team leads in the caller's people scope. */
function teamLeadsWhere(user: Caller, f: ReportFilters): Prisma.UserWhereInput {
  return {
    AND: [
      peopleScope(user),
      { role: 'TL', archivedAt: null },
      f.q ? { name: contains(f.q) } : {},
    ],
  };
}

function clientsWhere(user: Caller, f: ReportFilters): Prisma.ClientWhereInput {
  const status = CLIENT_STATUSES.find((s) => s === f.status);
  return {
    AND: [
      clientScope(user),
      { archivedAt: null },
      status ? { status } : {},
      f.q ? { name: contains(f.q) } : {},
    ],
  };
}

function jobsWhere(
  user: Caller,
  f: ReportFilters,
): Prisma.RequirementWhereInput {
  const status = REQUIREMENT_STATUSES.find((s) => s === f.status);
  return {
    AND: [
      requirementScope(user),
      { archivedAt: null },
      status ? { status } : {},
      f.q
        ? {
            OR: [{ title: contains(f.q) }, { client: { name: contains(f.q) } }],
          }
        : {},
    ],
  };
}

/** The vendor list's own filter, so the report lists the vendors the Performance page does (T-2508). */
function vendorFilters(f: ReportFilters) {
  return { q: f.q, status: VENDOR_STATUSES.find((s) => s === f.status) };
}

/** `where`, with only (or without) some ids. */
function withIds<Where extends { AND?: unknown }>(
  where: Where,
  only: IdFilter | undefined,
): Where | { AND: [Where, { id: IdFilter }] } {
  return only ? { AND: [where, { id: only }] } : where;
}

const recruiters = defineReport({
  lead: [
    { key: 'recruiter', label: 'Recruiter', format: 'TEXT' },
    { key: 'teamLead', label: 'Team lead', format: 'TEXT' },
  ],
  async find(db, user, f, page, only) {
    const where = withIds(recruitersWhere(user, f), only);
    const [rows, total] = await Promise.all([
      db.user.findMany({
        where,
        select: { id: true, name: true, reportsTo: { select: { name: true } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...page,
      }),
      db.user.count({ where }),
    ]);
    return { rows, total };
  },
  rowId: (row) => row.id,
  leadCells: (_db, _user, row) =>
    Promise.resolve([row.name, row.reportsTo?.name ?? null]),
  totalLead: () => Promise.resolve(['Total', null]),
  rowSubmissions: (row) => ({ ownerId: row.id }),
  totalSubmissions: (user, f) => ({ owner: recruitersWhere(user, f) }),
  joiningRow: (joining) => joining.submission.ownerId,
  othersLead: ['Others', null],
});

const teams = defineReport({
  lead: [
    { key: 'teamLead', label: 'Team lead', format: 'TEXT' },
    { key: 'recruiters', label: 'Recruiters', format: 'COUNT' },
  ],
  async find(db, user, f, page, only) {
    const where = withIds(teamLeadsWhere(user, f), only);
    const [rows, total] = await Promise.all([
      db.user.findMany({
        where,
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...page,
      }),
      db.user.count({ where }),
    ]);
    return { rows, total };
  },
  rowId: (row) => row.id,
  leadCells: async (db, _user, row) => [
    row.name,
    await db.user.count({
      where: { role: 'RECRUITER', archivedAt: null, reportsToId: row.id },
    }),
  ],
  totalLead: async (db, user, f) => [
    'Total',
    await db.user.count({
      where: {
        role: 'RECRUITER',
        archivedAt: null,
        reportsTo: teamLeadsWhere(user, f),
      },
    }),
  ],
  // A team is the lead and the people who report to them, as the TL data scope reads it.
  rowSubmissions: (row) => ({
    owner: { OR: [{ id: row.id }, { reportsToId: row.id }] },
  }),
  totalSubmissions: (user, f) => ({
    owner: {
      OR: [teamLeadsWhere(user, f), { reportsTo: teamLeadsWhere(user, f) }],
    },
  }),
  othersLead: ['Others', null],
});

const clients = defineReport({
  lead: [
    { key: 'client', label: 'Client', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'status', label: 'Status', format: 'TEXT' },
    { key: 'manager', label: 'Manager', format: 'TEXT' },
    { key: 'openings', label: 'Open openings', format: 'COUNT' },
  ],
  async find(db, user, f, page, only) {
    const where = withIds(clientsWhere(user, f), only);
    const [rows, total] = await Promise.all([
      db.client.findMany({
        where,
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          manager: { select: { name: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...page,
      }),
      db.client.count({ where }),
    ]);
    return { rows, total };
  },
  rowId: (row) => row.id,
  leadCells: async (db, user, row) => [
    row.name,
    padded('CLI', row.code),
    CLIENT_STATUS_LABEL[row.status],
    row.manager.name,
    await openOpenings(db, user, { clientId: row.id }),
  ],
  totalLead: async (db, user, f) => [
    'Total',
    null,
    null,
    null,
    await openOpenings(db, user, { client: clientsWhere(user, f) }),
  ],
  rowSubmissions: (row) => ({ requirement: { clientId: row.id } }),
  totalSubmissions: (user, f) => ({
    requirement: { client: clientsWhere(user, f) },
  }),
  joiningRow: (joining) => joining.submission.requirement.clientId,
  othersLead: ['Other clients', null, null, null, null],
});

/**
 * Openings still to fill over the open requirements the caller can see (T-2507): the openings less the ones
 * Joined candidates fill, the same sum as Open vacancies on the Requirements page.
 */
async function openOpenings(
  db: Db,
  user: Caller,
  where: Prisma.RequirementWhereInput,
): Promise<number> {
  const counts = emptyCounts();
  const rows = vacancyRows(db, {
    AND: [requirementScope(user), { archivedAt: null, status: 'OPEN' }, where],
  });
  for await (const chunk of rows) {
    for (const job of chunk) addRequirement(counts, job);
  }
  return counts.open;
}

const jobs = defineReport({
  lead: [
    { key: 'job', label: 'Requirement', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'client', label: 'Client', format: 'TEXT' },
    { key: 'status', label: 'Status', format: 'TEXT' },
    { key: 'openings', label: 'Openings', format: 'COUNT' },
    { key: 'age', label: 'Age (days)', format: 'DAYS' },
  ],
  async find(db, user, f, page, only) {
    const where = withIds(jobsWhere(user, f), only);
    const [rows, total] = await Promise.all([
      db.requirement.findMany({
        where,
        select: {
          id: true,
          code: true,
          title: true,
          status: true,
          openings: true,
          createdAt: true,
          client: { select: { name: true } },
        },
        orderBy: [{ code: 'desc' }],
        ...page,
      }),
      db.requirement.count({ where }),
    ]);
    return { rows, total };
  },
  rowId: (row) => row.id,
  // Age counts from the day the requirement was added, for open requirements only.
  leadCells: (_db, _user, row, today) =>
    Promise.resolve([
      row.title,
      padded('REQ', row.code),
      row.client.name,
      REQUIREMENT_STATUS_LABEL[row.status],
      row.openings,
      row.status === 'OPEN'
        ? Math.max(0, daysBetween(indiaDay(row.createdAt), today))
        : null,
    ]),
  totalLead: async (db, user, f) => {
    const sum = await db.requirement.aggregate({
      where: jobsWhere(user, f),
      _sum: { openings: true },
    });
    return ['Total', null, null, null, sum._sum.openings ?? 0, null];
  },
  rowSubmissions: (row) => ({ requirementId: row.id }),
  totalSubmissions: (user, f) => ({ requirement: jobsWhere(user, f) }),
  othersLead: ['Other jobs', null, null, null, null, null],
});

const vendors = defineReport({
  lead: [
    { key: 'vendor', label: 'Vendor', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'status', label: 'Status', format: 'TEXT' },
  ],
  async find(db, user, f, page, only) {
    const where = withIds(vendorListWhere(user, vendorFilters(f)), only);
    const [rows, total] = await Promise.all([
      db.vendor.findMany({
        where,
        select: { id: true, code: true, name: true, status: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...page,
      }),
      db.vendor.count({ where }),
    ]);
    return { rows, total };
  },
  rowId: (row) => row.id,
  leadCells: (_db, _user, row) =>
    Promise.resolve([
      row.name,
      padded('VEN', row.code),
      VENDOR_STATUS_LABEL[row.status],
    ]),
  totalLead: () => Promise.resolve(['Total', null, null]),
  rowSubmissions: (row) => ({ candidate: { vendorId: row.id } }),
  totalSubmissions: (user, f) => ({
    candidate: { vendor: vendorListWhere(user, vendorFilters(f)) },
  }),
  joiningRow: (joining) => joining.submission.candidate.vendorId,
  numbers: {
    columns: [
      { key: 'supplied', label: 'Candidates supplied', format: 'COUNT' },
      { key: 'selected', label: 'Ever selected', format: 'COUNT' },
      { key: 'placed', label: 'Placed', format: 'COUNT' },
      { key: 'success', label: 'Success %', format: 'PERCENT' },
      { key: 'submissions', label: 'Submissions', format: 'COUNT' },
      { key: 'interviews', label: 'Interviews', format: 'COUNT' },
      { key: 'joinings', label: 'Joinings', format: 'COUNT' },
    ],
    async load(db, user, f, ids) {
      const { byVendor, totals } = await vendorCohorts(
        db,
        user,
        { ...vendorFilters(f), from: f.from, to: f.to },
        ids,
      );
      const none: VendorCohort = { supplied: 0, selected: 0, placed: 0 };
      return {
        row: (id, metrics) => vendorCells(byVendor.get(id) ?? none, metrics),
        total: (metrics) => vendorCells(totals, metrics),
      };
    },
  },
});

/** The cohort numbers with the Performance page's own success rate (D-049), then the activity in the window. */
function vendorCells(cohort: VendorCohort, metrics: Metrics): ReportCell[] {
  return [
    cohort.supplied,
    cohort.selected,
    cohort.placed,
    vendorSuccessPercent(cohort.placed, cohort.supplied),
    metrics.submissions,
    metrics.interviews,
    metrics.joinings,
  ];
}

export const REPORTS: Record<ReportKind, RunnableReport> = {
  RECRUITER: recruiters,
  TEAM: teams,
  CLIENT: clients,
  JOB: jobs,
  VENDOR: vendors,
  APPLICATION_SOURCES: applicationSources,
  ...FINANCE_REPORTS,
};
