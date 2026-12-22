import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABEL,
  REQUIREMENT_STATUSES,
  REQUIREMENT_STATUS_LABEL,
  VENDOR_STATUSES,
  VENDOR_STATUS_LABEL,
  type ReportKind,
} from '@fa/shared';
import {
  candidateScope,
  clientScope,
  peopleScope,
  requirementScope,
  vendorScope,
} from '../common/data-scope.js';
import { daysBetween, indiaDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  addRequirement,
  emptyCounts,
  vacancyRows,
} from '../requirements/vacancy-counts.js';
import type {
  ReportCell,
  ReportColumn,
  ReportRow,
} from './dto/report.response.js';
import { applicationSources } from './application-sources-report.js';
import { FINANCE_REPORTS } from './finance-reports.js';
import {
  instants,
  metricCells,
  pipelineMetrics,
  type Caller,
  type Db,
  type ReportRange,
} from './report-metrics.js';

/** The filters every report takes: the window plus the optional search and status. */
export type ReportFilters = ReportRange & {
  q?: string;
  status?: string;
  /** An invoice's cost centre, matched whole and ignoring case; Client billing only (T-1486). */
  costCentre?: string;
};

export type PageArgs = { skip: number; take: number };

/** What a report returns before it is shaped into a response: the page of rows and the totals row. */
export type ReportBody = {
  rows: ReportRow[];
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
  ): Promise<{ rows: Row[]; total: number }>;
  rowId(row: Row): string;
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
  /** Candidates supplied (vendor report only): a column between the lead and the pipeline numbers. */
  supplied?: {
    row(row: Row): Prisma.CandidateWhereInput;
    total(user: Caller, filters: ReportFilters): Prisma.CandidateWhereInput;
  };
};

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

const SUPPLIED_COLUMN: ReportColumn = {
  key: 'supplied',
  label: 'Candidates supplied',
  format: 'COUNT',
};

/** Joins a def to the shared pipeline numbers and hides its row type behind `run`. */
function defineReport<Row>(def: ReportDef<Row>): RunnableReport {
  const { supplied } = def;
  return {
    columns: [
      ...def.lead,
      ...(supplied ? [SUPPLIED_COLUMN] : []),
      ...PIPELINE_COLUMNS,
    ],
    async count(db, user, filters) {
      return (await def.find(db, user, filters, { skip: 0, take: 1 })).total;
    },
    async run(db, user, filters, page, today) {
      const { rows, total } = await def.find(db, user, filters, page);
      const items = await Promise.all(
        rows.map(async (row): Promise<ReportRow> => {
          const [lead, count, metrics] = await Promise.all([
            def.leadCells(db, user, row, today),
            supplied
              ? db.candidate.count({
                  where: {
                    AND: [
                      candidateScope(user),
                      { archivedAt: null },
                      supplied.row(row),
                      { createdAt: instants(filters) },
                    ],
                  },
                })
              : Promise.resolve(null),
            pipelineMetrics(db, user, filters, def.rowSubmissions(row)),
          ]);
          return {
            id: def.rowId(row),
            cells: [
              ...lead,
              ...(count === null ? [] : [count]),
              ...metricCells(metrics),
            ],
          };
        }),
      );
      const [lead, count, metrics] = await Promise.all([
        def.totalLead(db, user, filters),
        supplied
          ? db.candidate.count({
              where: {
                AND: [
                  candidateScope(user),
                  { archivedAt: null },
                  supplied.total(user, filters),
                  { createdAt: instants(filters) },
                ],
              },
            })
          : Promise.resolve(null),
        pipelineMetrics(db, user, filters, def.totalSubmissions(user, filters)),
      ]);
      return {
        rows: items,
        total,
        totals: [
          ...lead,
          ...(count === null ? [] : [count]),
          ...metricCells(metrics),
        ],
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

function vendorsWhere(user: Caller, f: ReportFilters): Prisma.VendorWhereInput {
  const status = VENDOR_STATUSES.find((s) => s === f.status);
  return {
    AND: [
      vendorScope(user),
      { archivedAt: null },
      status ? { status } : {},
      f.q ? { name: contains(f.q) } : {},
    ],
  };
}

const recruiters = defineReport({
  lead: [
    { key: 'recruiter', label: 'Recruiter', format: 'TEXT' },
    { key: 'teamLead', label: 'Team lead', format: 'TEXT' },
  ],
  async find(db, user, f, page) {
    const where = recruitersWhere(user, f);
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
});

const teams = defineReport({
  lead: [
    { key: 'teamLead', label: 'Team lead', format: 'TEXT' },
    { key: 'recruiters', label: 'Recruiters', format: 'COUNT' },
  ],
  async find(db, user, f, page) {
    const where = teamLeadsWhere(user, f);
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
});

const clients = defineReport({
  lead: [
    { key: 'client', label: 'Client', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'status', label: 'Status', format: 'TEXT' },
    { key: 'manager', label: 'Manager', format: 'TEXT' },
    { key: 'openings', label: 'Open openings', format: 'COUNT' },
  ],
  async find(db, user, f, page) {
    const where = clientsWhere(user, f);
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
  async find(db, user, f, page) {
    const where = jobsWhere(user, f);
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
});

const vendors = defineReport({
  lead: [
    { key: 'vendor', label: 'Vendor', format: 'TEXT' },
    { key: 'code', label: 'Code', format: 'CODE' },
    { key: 'status', label: 'Status', format: 'TEXT' },
  ],
  async find(db, user, f, page) {
    const where = vendorsWhere(user, f);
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
    candidate: { vendor: vendorsWhere(user, f) },
  }),
  supplied: {
    row: (row) => ({ vendorId: row.id }),
    total: (user, f) => ({ vendor: vendorsWhere(user, f) }),
  },
});

export const REPORTS: Record<ReportKind, RunnableReport> = {
  RECRUITER: recruiters,
  TEAM: teams,
  CLIENT: clients,
  JOB: jobs,
  VENDOR: vendors,
  APPLICATION_SOURCES: applicationSources,
  ...FINANCE_REPORTS,
};
