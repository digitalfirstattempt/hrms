import { BadRequestException } from '@nestjs/common';
import {
  BUILDER_FILTER,
  CANDIDATE_FIELDS_MAX,
  CUSTOM_COLUMN_PREFIX,
  builderColumnsFor,
  customBuilderColumn,
  type BuilderColumn,
  stageName,
  INVOICE_STANDING_LABEL,
  type BuilderDataset,
  type CustomFieldEntity,
  type InvoiceStanding,
  type Stage,
  VENDOR_STATUS_LABEL,
} from '@fa/shared';
import {
  candidateScope,
  clientScope,
  invoiceScope,
  joiningScope,
  requirementScope,
  submissionScope,
  vendorScope,
} from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import {
  LIVE_SUBMISSION,
  submissionSearch,
} from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  customValueText,
  readCustomValues,
} from '../custom-fields/custom-fields.js';
import { loadPipelineRules } from '../pipeline-config/pipeline-rules.js';
import { outstandingOf, standingOf } from '../invoices/gst.js';
import { overrideApproved } from '../invoices/rate-snapshot.js';
import { standingWhere } from '../invoices/invoice-totals.js';
import type { ReportCell } from './dto/report.response.js';
import type { PageArgs } from './report-defs.js';
import {
  instants,
  type Caller,
  type Db,
  type ReportRange,
} from './report-metrics.js';

/**
 * The datasets of the custom report builder (T-797, D-131, F-073). Each dataset is a fixed query over
 * one table: the caller's data scope, the live rule and the date range are `AND`ed into one `where`
 * that `count` and `find` share, so the preview total, every page and the downloaded file agree.
 * Every column the dataset can show is in `BUILDER_COLUMNS` (`@fa/shared`); `find` returns each row's
 * value for all of them and the service keeps the ones asked for. The job fee, the one column a
 * role may be refused, is added to the `select` only when `fee` is true.
 */

/** What the job fee column reads: the fee and whether it is in force (T-2508). */
const JOB_FEE_SELECT = {
  feePaise: true,
  approvalStatus: true,
  commercialStatus: true,
} as const;

/** The columns are left out of the row when the caller may not read the fee or did not choose it. */
type JobFeeRow = {
  feePaise?: number | null;
  approvalStatus?: string;
  commercialStatus?: string;
};

/** The job's own fee while it is in force (`overrideApproved`); blank = the client's fee applies (T-2508, D-22508f). */
function jobFeeInForce(job: JobFeeRow): number | null {
  const { feePaise, approvalStatus, commercialStatus } = job;
  if (feePaise == null || !approvalStatus || !commercialStatus) return null;
  return overrideApproved({ approvalStatus, commercialStatus })
    ? feePaise
    : null;
}

/** The filters of a builder query: the window, the search and the dataset's own filter (stage or standing). */
export type BuilderFilters = ReportRange & { q?: string; filter?: string };

/** One row: its id and a value per column key. */
export type BuilderRow = { id: string; values: Record<string, ReportCell> };

export type BuilderDatasetDef = {
  count(
    db: Db,
    user: Caller,
    f: BuilderFilters,
    today: string,
  ): Promise<number>;
  find(
    db: Db,
    user: Caller,
    f: BuilderFilters,
    page: PageArgs,
    today: string,
    fee: boolean,
  ): Promise<BuilderRow[]>;
};

/** The datasets that carry custom fields, and the entity of those fields (T-986; clients T-2421, D-22407). */
const CUSTOM_ENTITY: Partial<Record<BuilderDataset, CustomFieldEntity>> = {
  CANDIDATES: 'CANDIDATE',
  CLIENTS: 'CLIENT',
  VENDORS: 'VENDOR',
  REQUIREMENTS: 'REQUIREMENT',
};

/**
 * The columns a role is offered for a dataset: the fixed list, and for candidates one column per live custom field of
 * the caller's agency (T-986, D-933), oldest field first; vendors get the same for the live vendor fields (T-2423,
 * D-22407). The one place the offered list is built for the API.
 */
export async function offeredColumns(
  db: Pick<Prisma.TransactionClient, 'customField'>,
  user: Pick<Caller, 'role' | 'agencyId'>,
  dataset: BuilderDataset,
): Promise<BuilderColumn[]> {
  const fixed = builderColumnsFor(user.role, dataset);
  const entity = CUSTOM_ENTITY[dataset];
  if (!entity) return fixed;
  const fields = await db.customField.findMany({
    where: {
      agencyId: user.agencyId,
      entity,
      archivedAt: null,
      // A field hidden from the caller's role is not offered as a column (T-990, D-945).
      ...(user.role === 'BOSS'
        ? {}
        : { NOT: { hiddenFromRoles: { has: user.role } } }),
    },
    select: { id: true, label: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: CANDIDATE_FIELDS_MAX,
  });
  return [...fixed, ...fields.map(customBuilderColumn)];
}

/** The custom-field entity whose fields a dataset offers as `cf:<id>` columns. */

const contains = (q: string) => ({ contains: q, mode: 'insensitive' as const });

function padded(prefix: string, code: number): string {
  return `${prefix}-${String(code).padStart(4, '0')}`;
}

/** `Date` to its India day. */
const day = (at: Date) => indiaDay(at);

/** `@db.Date` bounds of the window. */
function dateRange(f: ReportRange): { gte: Date; lte: Date } {
  return { gte: toDbDate(f.from), lte: toDbDate(f.to) };
}

/** The stage or standing a request names, or a 400. `undefined` = no filter. */
export function builderFilterValue(
  dataset: BuilderDataset,
  value: string | undefined,
): string | undefined {
  if (!value) return undefined;
  const allowed = BUILDER_FILTER[dataset];
  if (!allowed) {
    throw new BadRequestException('This dataset has no filter.');
  }
  if (!allowed.values.includes(value)) {
    throw new BadRequestException(`Choose a valid ${allowed.noun}.`);
  }
  return value;
}

/** `CAND-0042`, `cand42` or `42` match that candidate's code. */
function candidateCodeOf(q: string): number | null {
  const match = /^(?:cand-?)?(\d{1,9})$/i.exec(q.trim());
  return match ? Number(match[1]) : null;
}

// ---------------------------------------------------------------------------------------------
// Candidates

function candidatesWhere(
  user: Caller,
  f: BuilderFilters,
): Prisma.CandidateWhereInput {
  const code = f.q ? candidateCodeOf(f.q) : null;
  return {
    AND: [
      candidateScope(user),
      { archivedAt: null },
      { createdAt: instants(f) },
      f.q
        ? {
            OR: [{ name: contains(f.q) }, ...(code === null ? [] : [{ code }])],
          }
        : {},
    ],
  };
}

const candidates: BuilderDatasetDef = {
  count: (db, user, f) =>
    db.candidate.count({ where: candidatesWhere(user, f) }),
  async find(db, user, f, page) {
    const rows = await db.candidate.findMany({
      where: candidatesWhere(user, f),
      select: {
        id: true,
        code: true,
        name: true,
        currentCompany: true,
        currentLocation: true,
        experienceMonths: true,
        noticePeriodDays: true,
        education: true,
        createdAt: true,
        customFields: true,
        owner: { select: { name: true } },
        vendor: { select: { name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: page.skip,
      take: page.take,
    });
    return rows.map((r) => ({
      id: r.id,
      values: {
        // One value per stored custom value, keyed `cf:<field id>` (T-986, D-933); the service keeps the live ones asked for.
        ...Object.fromEntries(
          Object.entries(readCustomValues(r.customFields)).map(([id, v]) => [
            `${CUSTOM_COLUMN_PREFIX}${id}`,
            customValueText(v),
          ]),
        ),
        code: padded('CAND', r.code),
        name: r.name,
        recruiter: r.owner.name,
        vendor: r.vendor?.name ?? null,
        currentCompany: r.currentCompany,
        currentLocation: r.currentLocation,
        experienceMonths: r.experienceMonths,
        noticePeriodDays: r.noticePeriodDays,
        education: r.education,
        added: day(r.createdAt),
      },
    }));
  },
};

// ---------------------------------------------------------------------------------------------
// Requirements (jobs, T-2422, D-22407)

function requirementsWhere(
  user: Caller,
  f: BuilderFilters,
): Prisma.RequirementWhereInput {
  return {
    AND: [
      requirementScope(user),
      { archivedAt: null },
      { createdAt: instants(f) },
      f.q
        ? {
            OR: [
              { title: contains(f.q) },
              { location: contains(f.q) },
              { client: { name: contains(f.q) } },
            ],
          }
        : {},
    ],
  };
}

const requirements: BuilderDatasetDef = {
  count: (db, user, f) =>
    db.requirement.count({ where: requirementsWhere(user, f) }),
  async find(db, user, f, page, _today, fee) {
    const rows = await db.requirement.findMany({
      where: requirementsWhere(user, f),
      select: {
        id: true,
        code: true,
        title: true,
        status: true,
        priority: true,
        openings: true,
        location: true,
        createdAt: true,
        customFields: true,
        client: { select: { name: true } },
        ...(fee ? JOB_FEE_SELECT : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: page.skip,
      take: page.take,
    });
    return rows.map((r) => ({
      id: r.id,
      values: {
        // One value per stored custom value, keyed `cf:<field id>`; the service keeps the live ones asked for.
        ...Object.fromEntries(
          Object.entries(readCustomValues(r.customFields)).map(([id, v]) => [
            `${CUSTOM_COLUMN_PREFIX}${id}`,
            customValueText(v),
          ]),
        ),
        code: padded('REQ', r.code),
        title: r.title,
        client: r.client.name,
        status: r.status,
        priority: r.priority,
        openings: r.openings,
        location: r.location,
        jobFee: jobFeeInForce(r),
        added: day(r.createdAt),
      },
    }));
  },
};

// ---------------------------------------------------------------------------------------------
// Submissions and joinings share the candidate, job, client and recruiter columns.

/** What a submission contributes to a row; the job fee only when the caller may read it. */
function submissionSelect(fee: boolean) {
  return {
    candidate: { select: { code: true, name: true } },
    owner: { select: { name: true } },
    requirement: {
      select: {
        code: true,
        title: true,
        client: { select: { name: true } },
        ...(fee ? JOB_FEE_SELECT : {}),
      },
    },
  } satisfies Prisma.SubmissionSelect;
}

type SubmissionBrief = {
  candidate: { code: number; name: string };
  owner: { name: string };
  requirement: {
    code: number;
    title: string;
    client: { name: string };
  } & JobFeeRow;
};

function briefValues(s: SubmissionBrief): Record<string, ReportCell> {
  return {
    candidateCode: padded('CAND', s.candidate.code),
    candidate: s.candidate.name,
    jobCode: padded('REQ', s.requirement.code),
    job: s.requirement.title,
    client: s.requirement.client.name,
    recruiter: s.owner.name,
    jobFee: jobFeeInForce(s.requirement),
  };
}

function submissionsWhere(
  user: Caller,
  f: BuilderFilters,
): Prisma.SubmissionWhereInput {
  return {
    AND: [
      submissionScope(user),
      LIVE_SUBMISSION,
      { createdAt: instants(f) },
      // `builderFilterValue` has checked it is one of `STAGES`.
      f.filter ? { stage: f.filter as Stage } : {},
      f.q ? submissionSearch(f.q) : {},
    ],
  };
}

const submissions: BuilderDatasetDef = {
  count: (db, user, f) =>
    db.submission.count({ where: submissionsWhere(user, f) }),
  async find(db, user, f, page, _today, fee) {
    const rules = await loadPipelineRules(db, user.agencyId);
    const rows = await db.submission.findMany({
      where: submissionsWhere(user, f),
      select: {
        id: true,
        stage: true,
        createdAt: true,
        updatedAt: true,
        ...submissionSelect(fee),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: page.skip,
      take: page.take,
    });
    return rows.map((r) => ({
      id: r.id,
      values: {
        ...briefValues(r),
        stage: stageName(rules, r.stage),
        submitted: day(r.createdAt),
        updated: day(r.updatedAt),
      },
    }));
  },
};

function joiningsWhere(
  user: Caller,
  f: BuilderFilters,
): Prisma.JoiningWhereInput {
  return {
    AND: [
      joiningScope(user),
      JOINED_JOINING,
      { joiningDate: dateRange(f) },
      f.q ? { submission: submissionSearch(f.q) } : {},
    ],
  };
}

const joinings: BuilderDatasetDef = {
  count: (db, user, f) => db.joining.count({ where: joiningsWhere(user, f) }),
  async find(db, user, f, page, _today, fee) {
    const rows = await db.joining.findMany({
      where: joiningsWhere(user, f),
      select: {
        id: true,
        joiningDate: true,
        submission: { select: submissionSelect(fee) },
      },
      orderBy: [{ joiningDate: 'desc' }, { id: 'asc' }],
      skip: page.skip,
      take: page.take,
    });
    return rows.map((r) => ({
      id: r.id,
      values: {
        ...briefValues(r.submission),
        joiningDate: fromDbDate(r.joiningDate),
      },
    }));
  },
};

// ---------------------------------------------------------------------------------------------
// Invoices

function invoicesWhere(
  db: Db,
  user: Caller,
  f: BuilderFilters,
  today: string,
): Prisma.InvoiceWhereInput {
  return {
    AND: [
      invoiceScope(user),
      { invoiceDate: dateRange(f) },
      // `builderFilterValue` has checked it is one of `INVOICE_STANDINGS`.
      f.filter
        ? standingWhere(f.filter as InvoiceStanding, today, db.invoice.fields)
        : {},
      f.q
        ? { OR: [{ clientName: contains(f.q) }, { number: contains(f.q) }] }
        : {},
    ],
  };
}

const invoices: BuilderDatasetDef = {
  count: (db, user, f, today) =>
    db.invoice.count({ where: invoicesWhere(db, user, f, today) }),
  async find(db, user, f, page, today) {
    const rows = await db.invoice.findMany({
      where: invoicesWhere(db, user, f, today),
      select: {
        id: true,
        number: true,
        clientName: true,
        invoiceDate: true,
        dueDate: true,
        status: true,
        subtotalPaise: true,
        cgstPaise: true,
        sgstPaise: true,
        igstPaise: true,
        totalPaise: true,
        settledPaise: true,
      },
      orderBy: [{ invoiceDate: 'desc' }, { number: 'desc' }, { id: 'asc' }],
      skip: page.skip,
      take: page.take,
    });
    return rows.map((r) => {
      const dueDate = fromDbDate(r.dueDate);
      return {
        id: r.id,
        values: {
          number: r.number,
          client: r.clientName,
          invoiceDate: fromDbDate(r.invoiceDate),
          dueDate,
          standing:
            INVOICE_STANDING_LABEL[standingOf({ ...r, dueDate }, today)],
          subtotal: r.subtotalPaise,
          gst: r.cgstPaise + r.sgstPaise + r.igstPaise,
          total: r.totalPaise,
          settled: r.settledPaise,
          outstanding: outstandingOf(r),
        },
      };
    });
  },
};

// ---------------------------------------------------------------------------------------------
// Clients (T-2421, D-22421): code, name, status and manager, plus the live custom client fields.

/** `CLI-0042`, `cli42` or `42` match that client's code. */
function clientCodeOf(q: string): number | null {
  const match = /^(?:cli-?)?(\d{1,9})$/i.exec(q.trim());
  return match ? Number(match[1]) : null;
}

function clientsWhere(
  user: Caller,
  f: BuilderFilters,
): Prisma.ClientWhereInput {
  const code = f.q ? clientCodeOf(f.q) : null;
  return {
    AND: [
      clientScope(user),
      { archivedAt: null },
      { createdAt: instants(f) },
      f.q
        ? {
            OR: [{ name: contains(f.q) }, ...(code === null ? [] : [{ code }])],
          }
        : {},
    ],
  };
}

const clients: BuilderDatasetDef = {
  count: (db, user, f) => db.client.count({ where: clientsWhere(user, f) }),
  async find(db, user, f, page) {
    const rows = await db.client.findMany({
      where: clientsWhere(user, f),
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        createdAt: true,
        customFields: true,
        manager: { select: { name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: page.skip,
      take: page.take,
    });
    return rows.map((r) => ({
      id: r.id,
      values: {
        // One value per stored custom value; the service keeps the live ones the role is offered.
        ...Object.fromEntries(
          Object.entries(readCustomValues(r.customFields)).map(([id, v]) => [
            `${CUSTOM_COLUMN_PREFIX}${id}`,
            customValueText(v),
          ]),
        ),
        code: padded('CLI', r.code),
        name: r.name,
        status: r.status,
        manager: r.manager.name,
        added: day(r.createdAt),
      },
    }));
  },
};

// Vendors (T-2423, D-22407)

/** `VEN-0042`, `ven42` or `42` match that vendor's code. */
function vendorCodeOf(q: string): number | null {
  const match = /^(?:ven-?)?(\d{1,9})$/i.exec(q.trim());
  return match ? Number(match[1]) : null;
}

function vendorsWhere(
  user: Caller,
  f: BuilderFilters,
): Prisma.VendorWhereInput {
  const code = f.q ? vendorCodeOf(f.q) : null;
  return {
    AND: [
      vendorScope(user),
      { archivedAt: null },
      { createdAt: instants(f) },
      f.q
        ? {
            OR: [{ name: contains(f.q) }, ...(code === null ? [] : [{ code }])],
          }
        : {},
    ],
  };
}

const vendors: BuilderDatasetDef = {
  count: (db, user, f) => db.vendor.count({ where: vendorsWhere(user, f) }),
  async find(db, user, f, page) {
    const rows = await db.vendor.findMany({
      where: vendorsWhere(user, f),
      select: {
        id: true,
        code: true,
        name: true,
        city: true,
        status: true,
        createdAt: true,
        customFields: true,
        owner: { select: { name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: page.skip,
      take: page.take,
    });
    return rows.map((r) => ({
      id: r.id,
      values: {
        // Same `cf:<field id>` keys as candidates; the columns offered to the role decide which are kept.
        ...Object.fromEntries(
          Object.entries(readCustomValues(r.customFields)).map(([id, v]) => [
            `${CUSTOM_COLUMN_PREFIX}${id}`,
            customValueText(v),
          ]),
        ),
        code: padded('VEN', r.code),
        name: r.name,
        city: r.city,
        status: VENDOR_STATUS_LABEL[r.status],
        manager: r.owner.name,
        added: day(r.createdAt),
      },
    }));
  },
};

export const BUILDER_DATASET_DEFS: Record<BuilderDataset, BuilderDatasetDef> = {
  CANDIDATES: candidates,
  REQUIREMENTS: requirements,
  SUBMISSIONS: submissions,
  JOININGS: joinings,
  INVOICES: invoices,
  CLIENTS: clients,
  VENDORS: vendors,
};
