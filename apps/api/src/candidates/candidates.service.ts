import type { ReadStream } from 'node:fs';
import { canSeeVendorSeats, type Role } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  indiaDayStart,
  toDbDate,
} from '../common/date-only.js';
import {
  candidateScope,
  candidateWriteScope,
  submissionScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { changedFieldIds } from '../custom-fields/custom-field-trail.js';
import {
  applyCustomChanges,
  compareCustom,
  customFilterWhere,
  liveFieldOf,
  normalizeCustomChanges,
  readCustomValues,
  type CustomChanges,
} from '../custom-fields/custom-fields.js';
import { hiddenFieldIds } from '../custom-fields/custom-fields.service.js';
import {
  recordCandidateProfileRead,
  recordSensitiveRead,
} from '../common/sensitive-read.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { hasSubmissionWhere } from './candidate-stage.js';
import { contactBlockedIds } from './contact-rule.js';
import type {
  CandidateDuplicatesResponse,
  CandidateLastContact,
  CandidateLatestSubmission,
  CandidatePage,
  CandidateResponse,
} from './dto/candidate.response.js';
import type { CandidateResumeResponse } from './dto/candidate-resume.response.js';
import type { CheckDuplicatesQuery } from './dto/check-duplicates.query.js';
import type { CreateCandidateDto } from './dto/create-candidate.dto.js';
import type { ListCandidatesQuery } from './dto/list-candidates.query.js';
import type { UpdateCandidateDto } from './dto/update-candidate.dto.js';
import {
  isResumeMimeType,
  RESUME_MAX_BYTES,
  resumeType,
  storedFileName,
  type ResumeMimeType,
  type UploadedResume,
} from './resume-file.js';
import { yearsBefore } from '@fa/shared';
import { phoneSearchDigits } from './phone.js';
import { RESUME_TOO_LARGE } from './resume-upload.interceptor.js';
import { parseResumeText } from './resume-parse.js';
import { resumeText } from './resume-text.js';
import type { ParsedResumeResponse } from './dto/parsed-resume.response.js';
import { LimitsService } from '../limits/limits.service.js';
import {
  backInPipelineIds,
  dropsFor,
  latestOutcomeCalls,
  notInterestedCalls,
  notInterestedWhere,
} from './not-interested.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** Who a new candidate belongs to: only its `id` (the owner) is read. */
type Owner = Pick<SessionUser, 'id' | 'agencyId'> &
  Partial<Pick<SessionUser, 'role'>>;

/** The live custom fields of an agency that `role` may see and fill in (T-990, D-945); no role (a vendor) sees all. */
export function fieldsFor(
  agencyId: string,
  role: Role | undefined,
): Prisma.CustomFieldWhereInput {
  return {
    agencyId,
    entity: 'CANDIDATE',
    archivedAt: null,
    ...(role && role !== 'BOSS'
      ? { NOT: { hiddenFromRoles: { has: role } } }
      : {}),
  };
}

/** Set when a vendor submits the candidate through the portal (T-701, D-040). */
export type VendorOrigin = {
  vendorId: string;
  vendorConsentAt: Date;
  /** The portal login (main or seat) that added it (T-886, D-369). */
  submittedByVendorUserId: string | null;
  /** The recruiter the vendor is mapped to now, kept on the candidate for good (T-1902, D-1735). */
  vendorRecruiterId?: string | null;
};

/** Most matches a sort by a custom field orders in memory (T-986, D-933). */
const CUSTOM_SORT_MAX = 5000;
const NOT_FOUND = 'This candidate was not found.';
const NO_RESUME = 'This candidate has no resume yet.';
const NOT_A_VENDOR_CANDIDATE =
  'This candidate was not submitted by a vendor, so there is no vendor to leave a remark for.';
const VENDOR_SOURCE_FIXED =
  'A candidate a vendor sent keeps Vendor as the source.';
const NO_FILE = 'Choose a resume file to upload.';
const EMPTY_FILE = 'The resume file is empty.';
const WRONG_TYPE = 'The resume must be a PDF, DOC or DOCX file.';
export const PHONE_TAKEN = 'A candidate with this phone number already exists.';
export const EMAIL_TAKEN = 'A candidate with this email already exists.';
export const CANDIDATE_DUPLICATE =
  'A candidate with this phone number or email already exists.';

/** Largest value of a Prisma `Int` column; a bigger code in `q` can't match. */
const INT_MAX = 2_147_483_647;

/** The fields of `CandidateResponse` every role that may see a candidate reads. `vendorSeat` is added per caller by `candidateSelect`. */
const CANDIDATE_SELECT = {
  id: true,
  code: true,
  name: true,
  phone: true,
  email: true,
  currentCompany: true,
  experienceMonths: true,
  currentCtcPaise: true,
  expectedCtcPaise: true,
  noticePeriodDays: true,
  currentLocation: true,
  education: true,
  skills: true,
  ownsTwoWheeler: true,
  notes: true,
  dateOfBirth: true,
  gender: true,
  sector: true,
  source: true,
  cvSharedWith: true,
  customFields: true,
  vendor: { select: { id: true, code: true, name: true } },
  /** The recruiter credited with a vendor's application (T-1902). */
  vendorRecruiter: { select: { id: true, name: true } },
  vendorRemark: true,
  resumeFileName: true,
  resumeMimeType: true,
  resumeSizeBytes: true,
  resumeUploadedAt: true,
  owner: { select: { id: true, name: true } },
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.CandidateSelect;

/**
 * `CANDIDATE_SELECT` plus the vendor login that added the candidate, only for `canSeeVendorSeats` roles (Owner and
 * Manager, T-1140, D-432): a seat's name is the vendor's staff, so everyone else gets `vendorSeat: null`. No caller
 * (a fresh `create`) selects none; a new candidate's seat is read back through `findOne`.
 */
function candidateSelect(caller?: Pick<Caller, 'role'>) {
  return {
    ...CANDIDATE_SELECT,
    submittedByVendorUser:
      caller && canSeeVendorSeats(caller.role)
        ? { select: { id: true, name: true, isMain: true } }
        : false,
  } satisfies Prisma.CandidateSelect;
}

type CandidateRow = Prisma.CandidateGetPayload<{
  select: ReturnType<typeof candidateSelect>;
}>;

/** The fields of `CandidateMatch`. */
const MATCH_SELECT = {
  id: true,
  code: true,
  name: true,
  phone: true,
  email: true,
  archivedAt: true,
} satisfies Prisma.CandidateSelect;

/** The `dateOfBirth` column from the request's `YYYY-MM-DD`; nothing when the body left it out. 400 for a day in the future (T-1647). */
export function birthColumn(dateOfBirth: string | null | undefined) {
  if (dateOfBirth === undefined) return {};
  if (dateOfBirth !== null && dateOfBirth > indiaDay(new Date())) {
    throw new BadRequestException('The date of birth cannot be in the future.');
  }
  return { dateOfBirth: dateOfBirth === null ? null : toDbDate(dateOfBirth) };
}

function toResponse(row: CandidateRow): CandidateResponse {
  const {
    resumeFileName,
    resumeMimeType,
    resumeSizeBytes,
    resumeUploadedAt,
    createdAt,
    archivedAt,
    customFields,
    dateOfBirth,
    submittedByVendorUser,
    ...fields
  } = row;
  let resume: CandidateResumeResponse | null = null;
  // The resume columns are all set or all null (CHECK candidates_resume_complete).
  if (
    resumeFileName &&
    resumeMimeType &&
    resumeSizeBytes !== null &&
    resumeUploadedAt
  ) {
    if (!isResumeMimeType(resumeMimeType)) {
      throw new Error(`Candidate ${row.id} has an unknown resume type.`);
    }
    resume = {
      fileName: resumeFileName,
      mimeType: resumeMimeType,
      sizeBytes: resumeSizeBytes,
      uploadedAt: resumeUploadedAt.toISOString(),
    };
  }
  return {
    ...fields,
    dateOfBirth: fromDbDate(dateOfBirth),
    // Only a recruiter seat is named (T-1140, D-432); the vendor's main login is the agency itself.
    vendorSeat:
      submittedByVendorUser &&
      !submittedByVendorUser.isMain &&
      submittedByVendorUser.name
        ? { id: submittedByVendorUser.id, name: submittedByVendorUser.name }
        : null,
    customFields: readCustomValues(customFields),
    resume,
    createdAt: createdAt.toISOString(),
    archivedAt: archivedAt?.toISOString() ?? null,
  };
}

/**
 * The `q` filter of the candidate list: the name, email, current company or skills contain the text
 * (ignoring case); a number-like `q` with 3 or more digits matches phones that contain those
 * digits; `CAND-0012` or `12` matches that code.
 */
export function candidateSearch(q: string): Prisma.CandidateWhereInput {
  const contains = { contains: q, mode: 'insensitive' } as const;
  const or: Prisma.CandidateWhereInput[] = [
    { name: contains },
    { email: contains },
    { currentCompany: contains },
    { skills: contains },
  ];
  // A whole number typed as `+91 98765-43210` is looked up in its stored form.
  const digits = phoneSearchDigits(q);
  if (digits) or.push({ phone: { contains: digits } });
  const code = /^(?:CAND-?)?(\d{1,10})$/i.exec(q);
  if (code && Number(code[1]) <= INT_MAX) or.push({ code: Number(code[1]) });
  return { OR: or };
}

/**
 * The `dateOfBirth` bounds for an age range on today's India day (T-2056, D-2121): `minAge` or more is born on or
 * before `yearsBefore(today, minAge)`, `maxAge` or less is born after `yearsBefore(today, maxAge + 1)`. Unknown birth
 * dates are left out. 400 when the range is upside down.
 */
export function ageFilters(
  minAge: number | undefined,
  maxAge: number | undefined,
  now: Date,
): Prisma.CandidateWhereInput[] {
  if (minAge === undefined && maxAge === undefined) return [];
  if (minAge !== undefined && maxAge !== undefined && minAge > maxAge) {
    throw new BadRequestException({
      statusCode: 400,
      message: [AGE_ORDER],
      error: 'Bad Request',
      fields: { maxAge: [AGE_ORDER] },
    });
  }
  const today = indiaDay(now);
  const born: Prisma.DateTimeNullableFilter = {};
  const latest = minAge === undefined ? null : yearsBefore(today, minAge);
  const earliest = maxAge === undefined ? null : yearsBefore(today, maxAge + 1);
  if (latest) born.lte = toDbDate(latest);
  if (earliest) born.gt = toDbDate(earliest);
  return [{ dateOfBirth: born }];
}

/**
 * The `createdAt` bounds for "added between" (T-2335, ORG-028): both India days inclusive, so `from` starts at 00:00 IST
 * and `to` ends where the next India day starts. 400 when `from` is after `to`.
 */
export function createdFilters(
  from: string | undefined,
  to: string | undefined,
): { createdAt: Prisma.DateTimeFilter }[] {
  if (!from && !to) return [];
  if (from && to && from > to) {
    throw new BadRequestException({
      statusCode: 400,
      message: [CREATED_ORDER],
      error: 'Bad Request',
      fields: { createdTo: [CREATED_ORDER] },
    });
  }
  const added: Prisma.DateTimeFilter = {};
  if (from) added.gte = indiaDayStart(from);
  if (to) added.lt = indiaDayStart(addDays(to, 1));
  return [{ createdAt: added }];
}

/**
 * The newest contact of each candidate on one page (T-2458): one read bounded by the page's ids, newest first, one row
 * per candidate. A candidate never contacted has no entry.
 */
export async function lastContactsFor(
  prisma: Pick<PrismaService, 'candidateContact'>,
  candidateIds: string[],
): Promise<Map<string, CandidateLastContact>> {
  const out = new Map<string, CandidateLastContact>();
  if (candidateIds.length === 0) return out;
  const rows = await prisma.candidateContact.findMany({
    where: { candidateId: { in: candidateIds } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    distinct: ['candidateId'],
    select: { candidateId: true, outcome: true, note: true, createdAt: true },
  });
  for (const row of rows) {
    out.set(row.candidateId, {
      outcome: row.outcome,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    });
  }
  return out;
}

/**
 * The newest live submission of each candidate on one page that the caller can see (T-2467, D-22467): its job title,
 * client name and stage, plus how many such submissions the candidate has. Two reads bounded by the page's ids and
 * `submissionScope`; a candidate with none has no entry. With `match` (the list's stage, status or client filter) the job
 * shown is the newest one that matches it, so a row under "Joined" never reads another job's stage (T-2508); the number
 * still counts every job.
 */
export async function latestSubmissionsFor(
  prisma: Pick<PrismaService, 'submission'>,
  caller: Caller,
  candidateIds: string[],
  match: Prisma.SubmissionWhereInput[] = [],
): Promise<Map<string, CandidateLatestSubmission>> {
  const out = new Map<string, CandidateLatestSubmission>();
  if (candidateIds.length === 0) return out;
  const where: Prisma.SubmissionWhereInput = {
    AND: [
      submissionScope(caller),
      LIVE_SUBMISSION,
      { candidateId: { in: candidateIds } },
    ],
  };
  const [rows, counts] = await Promise.all([
    prisma.submission.findMany({
      where: match.length > 0 ? { AND: [where, ...match] } : where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      distinct: ['candidateId'],
      select: {
        id: true,
        candidateId: true,
        stage: true,
        status: true,
        requirement: {
          select: { title: true, client: { select: { name: true } } },
        },
      },
    }),
    prisma.submission.groupBy({
      by: ['candidateId'],
      where,
      orderBy: { candidateId: 'asc' },
      _count: { _all: true },
    }),
  ]);
  const totals = new Map(counts.map((c) => [c.candidateId, c._count._all]));
  for (const row of rows) {
    out.set(row.candidateId, {
      id: row.id,
      requirementTitle: row.requirement.title,
      clientName: row.requirement.client.name,
      stage: row.stage,
      status: row.status,
      count: totals.get(row.candidateId) ?? 1,
    });
  }
  return out;
}

/**
 * A submission that keeps its candidate "In pipeline" (T-2476, D-22475 line 2): live (`LIVE_SUBMISSION`) and still
 * moving, so not `DROPPED` (out) or `JOINED` (done). Compose it with `submissionScope` of the caller.
 */
export const IN_PIPELINE_SUBMISSION: Prisma.SubmissionWhereInput = {
  AND: [LIVE_SUBMISSION, { stage: { notIn: ['DROPPED', 'JOINED'] } }],
};

/** The `inPipeline` filter of the list: candidates with (`true`) or without (`false`) such a submission in scope. */
export function inPipelineWhere(
  caller: Caller,
  inPipeline: boolean,
): Prisma.CandidateWhereInput {
  const match: Prisma.SubmissionWhereInput = {
    AND: [submissionScope(caller), IN_PIPELINE_SUBMISSION],
  };
  return inPipeline
    ? { submissions: { some: match } }
    : { submissions: { none: match } };
}

/**
 * Ids of the candidates on one page that are in pipeline for the caller (T-2476): one read bounded by the page's ids,
 * one row per candidate (`distinct`). A page with no candidates reads nothing.
 */
export async function inPipelineIdsFor(
  prisma: Pick<PrismaService, 'submission'>,
  caller: Caller,
  candidateIds: string[],
): Promise<Set<string>> {
  if (candidateIds.length === 0) return new Set();
  const rows = await prisma.submission.findMany({
    where: {
      AND: [
        submissionScope(caller),
        IN_PIPELINE_SUBMISSION,
        { candidateId: { in: candidateIds } },
      ],
    },
    distinct: ['candidateId'],
    select: { candidateId: true },
    take: candidateIds.length,
  });
  return new Set(rows.map((r) => r.candidateId));
}

/**
 * Ids of the candidates on one page the caller may change (`candidateWriteScope`, T-2529): one read bounded by the page's
 * ids. A page with no candidates reads nothing.
 */
export async function editableIdsFor(
  prisma: Pick<PrismaService, 'candidate'>,
  caller: Caller,
  candidateIds: string[],
): Promise<Set<string>> {
  if (candidateIds.length === 0) return new Set();
  const rows = await prisma.candidate.findMany({
    where: {
      AND: [
        { id: { in: candidateIds } },
        candidateWriteScope(caller),
        { archivedAt: null },
      ],
    },
    select: { id: true },
    take: candidateIds.length,
  });
  return new Set(rows.map((r) => r.id));
}

const CREATED_ORDER = 'The from date cannot be after the to date.';

const AGE_ORDER = 'The lowest age cannot be above the highest age.';

export type ResumeDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: ResumeMimeType;
  sizeBytes: number;
};

/**
 * Candidates (T-301 resume, T-302 database, D-025). Every read and write is limited to
 * `candidateScope`; writes also to candidates that are not archived. Anything else is 404.
 * Phone and email are unique across all candidates, archived or not, in any scope (409).
 */
@Injectable()
export class CandidatesService {
  private readonly logger = new Logger(CandidatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  /** Candidates in the caller's scope, newest first. Archived ones are left out. */
  async list(
    caller: Caller,
    query: ListCandidatesQuery,
  ): Promise<CandidatePage> {
    const filters: Prisma.CandidateWhereInput[] = [
      candidateScope(caller),
      { archivedAt: null },
    ];
    if (query.location) {
      filters.push({
        currentLocation: { contains: query.location, mode: 'insensitive' },
      });
    }
    if (query.maxNoticePeriodDays !== undefined) {
      filters.push({ noticePeriodDays: { lte: query.maxNoticePeriodDays } });
    }
    if (query.education) {
      filters.push({
        education: { contains: query.education, mode: 'insensitive' },
      });
    }
    if (query.sector) {
      filters.push({
        sector: { contains: query.sector, mode: 'insensitive' },
      });
    }
    if (query.ownerId) filters.push({ ownerId: query.ownerId });
    if (query.vendorId) filters.push({ vendorId: query.vendorId });
    if (query.source) filters.push({ source: query.source });
    if (query.gender) filters.push({ gender: query.gender });
    filters.push(...ageFilters(query.minAge, query.maxAge, new Date()));
    filters.push(...createdFilters(query.createdFrom, query.createdTo));
    const submission: Prisma.SubmissionWhereInput[] = [];
    if (query.stage || query.status || query.clientId) {
      if (query.stage) submission.push({ stage: query.stage });
      if (query.status) submission.push({ status: query.status });
      if (query.clientId) {
        submission.push({ requirement: { clientId: query.clientId } });
      }
      filters.push(hasSubmissionWhere(submissionScope(caller), submission));
    }
    if (query.inPipeline !== undefined) {
      filters.push(inPipelineWhere(caller, query.inPipeline));
    }
    if (query.q) filters.push(candidateSearch(query.q));
    if (query.notInterested) {
      const calls = await notInterestedCalls(this.prisma, caller.agencyId);
      filters.push(
        notInterestedWhere(
          caller,
          calls.map((c) => c.candidateId),
          await backInPipelineIds(this.prisma, caller, calls),
        ),
      );
    }
    if (query.lastOutcome) {
      const calls = await latestOutcomeCalls(
        this.prisma,
        caller.agencyId,
        query.lastOutcome,
      );
      filters.push({ id: { in: calls.map((c) => c.candidateId) } });
    }
    if (query.customValue && !query.customField) {
      throw new BadRequestException({
        statusCode: 400,
        message: ['Choose the field to filter by.'],
        error: 'Bad Request',
        fields: { customField: ['Choose the field to filter by.'] },
      });
    }
    const defs =
      query.customField || query.sortField
        ? await this.prisma.customField.findMany({
            where: fieldsFor(caller.agencyId, caller.role),
            select: { id: true, label: true, type: true, options: true },
          })
        : [];
    if (query.customField && query.customValue) {
      filters.push(
        customFilterWhere(
          liveFieldOf(defs, query.customField, 'customField'),
          query.customValue,
        ),
      );
    }
    const where: Prisma.CandidateWhereInput = { AND: filters };
    const result = query.sortField
      ? await this.listByCustomField(
          caller,
          query,
          where,
          liveFieldOf(defs, query.sortField, 'sortField').id,
        )
      : await this.listNewest(caller, query, where);
    const ids = result.items.map((c) => c.id);
    const [lastContacts, latestSubmissions, drops, inPipeline, editable] =
      await Promise.all([
        lastContactsFor(this.prisma, ids),
        latestSubmissionsFor(
          this.prisma,
          caller,
          ids,
          submission.length === 0 && query.inPipeline
            ? [IN_PIPELINE_SUBMISSION]
            : submission,
        ),
        query.notInterested ? dropsFor(this.prisma, caller, ids) : null,
        inPipelineIdsFor(this.prisma, caller, ids),
        editableIdsFor(this.prisma, caller, ids),
      ]);
    // Only the rows the caller may write to can be called (T-2548); the others need no read.
    const callable = result.items
      .filter((c) => editable.has(c.id) && !c.archivedAt && !c.vendor)
      .map((c) => c.id);
    const blocked = await contactBlockedIds(
      this.prisma,
      caller.id,
      callable,
      lastContacts,
      new Date(),
    );
    const contactable = new Set(callable.filter((id) => !blocked.has(id)));
    return {
      ...result,
      items: result.items.map((c) => ({
        ...c,
        lastContact: lastContacts.get(c.id) ?? null,
        latestSubmission: latestSubmissions.get(c.id) ?? null,
        inPipeline: inPipeline.has(c.id),
        canEdit: editable.has(c.id),
        canContact: contactable.has(c.id),
        ...(drops ? { drop: drops.get(c.id) ?? null } : {}),
      })),
    };
  }

  /** One page of the list, newest first. */
  private async listNewest(
    caller: Caller,
    query: ListCandidatesQuery,
    where: Prisma.CandidateWhereInput,
  ): Promise<CandidatePage> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidate.findMany({
        where,
        select: candidateSelect(caller),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidate.count({ where }),
    ]);
    return {
      items: await this.hide(caller, rows.map(toResponse)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The list ordered by one custom field (T-986, D-933). The values sit in a JSON column, so the matches' ids and
   * values (at most `CUSTOM_SORT_MAX`, else a 400 asking to narrow) are ordered here, one page is cut and only that
   * page is read in full. Candidates with no value come last whatever the direction; ties keep newest first.
   */
  private async listByCustomField(
    caller: Caller,
    query: ListCandidatesQuery,
    where: Prisma.CandidateWhereInput,
    fieldId: string,
  ): Promise<CandidatePage> {
    const found = await this.prisma.candidate.findMany({
      where,
      select: { id: true, customFields: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: CUSTOM_SORT_MAX + 1,
    });
    if (found.length > CUSTOM_SORT_MAX) {
      throw new BadRequestException(
        `Too many candidates match to sort by a custom field (more than ${CUSTOM_SORT_MAX}). Narrow the search, then sort again.`,
      );
    }
    const dir = query.sortDir ?? 'asc';
    const ordered = found
      .map((c, i) => ({
        id: c.id,
        i,
        value: readCustomValues(c.customFields)[fieldId],
      }))
      .sort((a, b) => compareCustom(a.value, b.value, dir) || a.i - b.i);
    const ids = ordered
      .slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
      .map((c) => c.id);
    const rows = ids.length
      ? await this.prisma.candidate.findMany({
          where: { AND: [where, { id: { in: ids } }] },
          select: candidateSelect(caller),
        })
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      items: await this.hide(
        caller,
        ids.flatMap((id) => {
          const row = byId.get(id);
          return row ? [toResponse(row)] : [];
        }),
      ),
      total: found.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One candidate in the caller's scope, archived or not, and whether the caller may change it; 404 otherwise. */
  async findOne(caller: Caller, id: string): Promise<CandidateResponse> {
    const row = await this.prisma.candidate.findFirst({
      where: { AND: [{ id }, candidateScope(caller)] },
      select: candidateSelect(caller),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const [shown] = await this.hide(caller, [toResponse(row)]);
    // The profile carries the phone, email and birth date (T-2154, D-22154b).
    await recordCandidateProfileRead(this.prisma, caller.id, id);
    const editable =
      row.archivedAt === null &&
      (await this.prisma.candidate.findFirst({
        where: { AND: [{ id }, candidateWriteScope(caller)] },
        select: { id: true },
      })) !== null;
    return { ...shown, canEdit: editable };
  }

  /** Drops the values of custom fields hidden from the caller's role (T-990, D-945); the Owner keeps every value. */
  private async hide(
    caller: Owner,
    items: CandidateResponse[],
  ): Promise<CandidateResponse[]> {
    if (!caller.role || caller.role === 'BOSS') return items;
    const hidden = await hiddenFieldIds(
      this.prisma,
      caller.agencyId,
      caller.role,
      'CANDIDATE',
    );
    if (hidden.size === 0) return items;
    return items.map((item) => ({
      ...item,
      customFields: Object.fromEntries(
        Object.entries(item.customFields).filter(([id]) => !hidden.has(id)),
      ),
    }));
  }

  /**
   * Whether a phone number or email already belongs to a candidate, so a form can warn before
   * it is sent. A match outside the caller's scope only sets the flag: its details don't leak.
   */
  async checkDuplicates(
    caller: Caller,
    query: CheckDuplicatesQuery,
  ): Promise<CandidateDuplicatesResponse> {
    const taken = await this.duplicates(
      caller.agencyId,
      query.phone,
      query.email,
    );
    const matches = taken.length
      ? await this.scopedMatches(
          taken.map((c) => c.id),
          candidateScope(caller),
        )
      : [];
    return {
      phoneTaken: !!query.phone && taken.some((c) => c.phone === query.phone),
      emailTaken: !!query.email && taken.some((c) => c.email === query.email),
      matches: matches.map((m) => ({
        ...m,
        archivedAt: m.archivedAt?.toISOString() ?? null,
      })),
    };
  }

  /**
   * Adds a candidate owned by `owner` (the caller; for a vendor's submission the vendor's staff
   * owner, T-701). A taken phone or email is 409. Pass `db` to write inside the caller's
   * `$transaction` (lead conversion, T-306); the duplicate check runs on the same client, so the
   * transaction holds one pooled connection, not two. `vendor` marks
   * the candidate as submitted by that vendor, with the consent time.
   */
  async create(
    owner: Owner,
    dto: CreateCandidateDto,
    db: Prisma.TransactionClient = this.prisma,
    vendor?: VendorOrigin,
  ): Promise<CandidateResponse> {
    await this.assertUnique(
      owner.agencyId,
      dto.phone,
      dto.email,
      undefined,
      db,
    );
    const { customFields, dateOfBirth, ...rest } = dto;
    const columns = { ...rest, ...birthColumn(dateOfBirth) };
    const changes = customFields
      ? await this.customChanges(db, owner.agencyId, owner.role, customFields)
      : null;
    const values = changes ? applyCustomChanges({}, changes) : null;
    try {
      const row = await db.candidate.create({
        data: {
          ...columns,
          ...(values && { customFields: values }),
          ownerId: owner.id,
          agencyId: owner.agencyId,
          // A vendor's candidate is always a vendor candidate, whatever the form said (T-2056, D-2121).
          ...(vendor && { ...vendor, source: 'VENDOR' as const }),
        },
        select: candidateSelect(),
      });
      // Which fields were filled in, never the values (T-2420, D-22407).
      await this.logCustomValueChange(
        db,
        owner,
        row.id,
        changedFieldIds({}, values ?? {}),
      );
      return toResponse(row);
    } catch (error) {
      await this.explainUniqueViolation(
        owner.agencyId,
        error,
        dto.phone,
        dto.email,
      );
      throw error;
    }
  }

  /**
   * Edits an active candidate in scope. A phone or email taken by another candidate is 409; one
   * archived since the scope check is 404.
   */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateCandidateDto,
  ): Promise<CandidateResponse> {
    await this.findInScope(caller, id, true);
    const remark = dto.vendorRemark !== undefined && dto.vendorRemark !== null;
    if (remark || dto.source !== undefined) {
      const current = await this.prisma.candidate.findFirst({
        where: { id },
        select: { vendorId: true },
      });
      if (remark && !current?.vendorId) {
        throw new BadRequestException(NOT_A_VENDOR_CANDIDATE);
      }
      if (
        current?.vendorId &&
        dto.source !== undefined &&
        dto.source !== 'VENDOR'
      ) {
        throw new BadRequestException(VENDOR_SOURCE_FIXED);
      }
    }
    await this.assertUnique(caller.agencyId, dto.phone, dto.email, id);
    const { customFields, dateOfBirth, ...rest } = dto;
    const columns = { ...rest, ...birthColumn(dateOfBirth) };
    const changes = customFields
      ? await this.customChanges(
          this.prisma,
          caller.agencyId,
          caller.role,
          customFields,
        )
      : null;
    try {
      // Written only while still active: archived in between (an archive landing after the scope
      // check) is a 404, never a write to an archived record. Same guard as `archive`.
      if (changes) {
        await this.updateWithCustomFields(caller, id, columns, changes);
      } else {
        const { count } = await this.prisma.candidate.updateMany({
          where: { id, archivedAt: null },
          data: columns,
        });
        if (count === 0) throw new NotFoundException(NOT_FOUND);
      }
    } catch (error) {
      await this.explainUniqueViolation(
        caller.agencyId,
        error,
        dto.phone,
        dto.email,
        id,
      );
      throw error;
    }
    const row = await this.prisma.candidate.findUniqueOrThrow({
      where: { id },
      select: candidateSelect(caller),
    });
    return (await this.hide(caller, [toResponse(row)]))[0];
  }

  /**
   * Checks the custom values of a request against the live fields (T-845, D-323). Read on `db`, so a create inside the
   * caller's transaction holds one pooled connection.
   */
  private async customChanges(
    db: Pick<Prisma.TransactionClient, 'customField'>,
    agencyId: string,
    role: Role | undefined,
    input: Record<string, unknown>,
  ): Promise<CustomChanges> {
    if (Object.keys(input).length === 0) return {};
    const defs = await db.customField.findMany({
      where: fieldsFor(agencyId, role),
      select: { id: true, label: true, type: true, options: true },
    });
    return normalizeCustomChanges(defs, input);
  }

  /**
   * One `candidate_custom_value_changes` row: who, when and the ids of the fields whose value changed (T-2420, D-22407,
   * D-22420). Never a value, so the trail holds no personal data. Nothing is written when no value changed.
   */
  private async logCustomValueChange(
    db: Pick<Prisma.TransactionClient, 'candidateCustomValueChange'>,
    actor: Pick<Caller, 'id' | 'agencyId'>,
    candidateId: string,
    fieldIds: string[],
  ): Promise<void> {
    if (fieldIds.length === 0) return;
    await db.candidateCustomValueChange.create({
      data: {
        agencyId: actor.agencyId,
        candidateId,
        fieldIds,
        changedById: actor.id,
      },
    });
  }

  /**
   * The columns and the merged custom values in one transaction: the row is locked first, so two edits of different
   * custom fields at once both land instead of the later one overwriting the whole object.
   */
  private async updateWithCustomFields(
    caller: Caller,
    id: string,
    columns: Prisma.CandidateUpdateManyMutationInput,
    changes: CustomChanges,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ customFields: Prisma.JsonValue }[]>`
        SELECT "customFields" FROM "candidates"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!locked) throw new NotFoundException(NOT_FOUND);
      const values = applyCustomChanges(locked.customFields, changes);
      await tx.candidate.update({
        where: { id },
        data: { ...columns, customFields: values },
      });
      await this.logCustomValueChange(
        tx,
        caller,
        id,
        changedFieldIds(locked.customFields, values),
      );
    });
  }

  /**
   * Archives a candidate (never deletes). The phone and email stay taken, so the same person
   * can't be added again as a new candidate. Archived in between (a second archive at once) is
   * a 404, so the first archive's time is never overwritten.
   */
  async archive(caller: Caller, id: string): Promise<CandidateResponse> {
    await this.findInScope(caller, id, true);
    const { count } = await this.prisma.candidate.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    const row = await this.prisma.candidate.findUniqueOrThrow({
      where: { id },
      select: candidateSelect(caller),
    });
    return (await this.hide(caller, [toResponse(row)]))[0];
  }

  /**
   * Reads a resume's text and gives the fields it names, for the recruiter to check (T-1647). Nothing is stored.
   * The upload interceptor stops a file over `RESUME_MAX_BYTES` before it is buffered.
   */
  async parseResume(
    file: UploadedResume | undefined,
  ): Promise<ParsedResumeResponse> {
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    const type = resumeType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);
    const text = await resumeText(file.buffer, type);
    if (!text || text.trim() === '') {
      return {
        textFound: false,
        name: null,
        phone: null,
        email: null,
        dateOfBirth: null,
        gender: null,
        skills: null,
        education: null,
        experienceMonths: null,
      };
    }
    return {
      textFound: true,
      ...parseResumeText(text, indiaDay(new Date())),
    };
  }

  /**
   * Stores the candidate's resume, replacing the one they had (D-023). The new file is
   * written first, then the row is switched to it under a row lock, then the old file is
   * deleted. A failed switch deletes the new file, so no row points at a missing file.
   */
  async uploadResume(
    caller: Caller,
    id: string,
    file: UploadedResume | undefined,
  ): Promise<CandidateResumeResponse> {
    await this.findInScope(caller, id, true);
    return this.storeResume(id, file);
  }

  /**
   * The checks and the replace of `uploadResume` without the scope check, for a caller whose
   * access to candidate `id` was already decided: staff by `candidateScope`, a vendor by owning
   * the submission (T-701).
   */
  async storeResume(
    id: string,
    file: UploadedResume | undefined,
  ): Promise<CandidateResumeResponse> {
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > RESUME_MAX_BYTES) {
      throw new BadRequestException(RESUME_TOO_LARGE);
    }
    const type = resumeType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);

    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    const resume = {
      resumeKey: key,
      resumeFileName: storedFileName(file.originalname, type.extension),
      resumeMimeType: type.mimeType,
      resumeSizeBytes: file.size,
      resumeUploadedAt: new Date(),
    };
    let oldKey: string | null;
    try {
      oldKey = await this.prisma.$transaction(async (tx) => {
        // Row lock: Prisma can't express FOR UPDATE. Two uploads at once would otherwise both
        // read the same old key, and one new file would be left with no row.
        const [locked] = await tx.$queryRaw<
          {
            resumeKey: string | null;
            resumeSizeBytes: number | null;
            agencyId: string;
          }[]
        >`
          SELECT "resumeKey", "resumeSizeBytes", "agencyId" FROM "candidates"
          WHERE "id" = ${id} AND "archivedAt" IS NULL
          FOR UPDATE`;
        if (!locked) throw new NotFoundException(NOT_FOUND);
        // Only the growth over the resume this one replaces counts (T-1572, D-836).
        await this.limits.assertWithin(
          tx,
          locked.agencyId,
          'STORAGE_BYTES',
          file.size - (locked.resumeSizeBytes ?? 0),
        );
        await tx.candidate.update({ where: { id }, data: resume });
        return locked.resumeKey;
      });
    } catch (error) {
      await this.storage.remove(key);
      throw error;
    }
    if (oldKey) await this.removeReplaced(oldKey);
    return {
      fileName: resume.resumeFileName,
      mimeType: resume.resumeMimeType,
      sizeBytes: resume.resumeSizeBytes,
      uploadedAt: resume.resumeUploadedAt.toISOString(),
    };
  }

  /** The candidate's current resume file, opened for streaming. */
  async downloadResume(caller: Caller, id: string): Promise<ResumeDownload> {
    const candidate = await this.findInScope(caller, id);
    const { resumeKey, resumeFileName, resumeMimeType } = candidate;
    if (!resumeKey || !resumeFileName || !resumeMimeType) {
      throw new NotFoundException(NO_RESUME);
    }
    if (!isResumeMimeType(resumeMimeType)) {
      throw new Error(`Candidate ${id} has an unknown resume type.`);
    }
    const file = await this.storage.read(resumeKey);
    if (!file) {
      // The row points at a file that is gone (restored DB without the volume, or a manual delete).
      this.logger.error(`Resume file missing for candidate ${id}.`);
      throw new NotFoundException(NO_RESUME);
    }
    await recordSensitiveRead(this.prisma, caller.id, 'CANDIDATE_RESUME', {
      candidateId: id,
    });
    return {
      stream: file.stream,
      fileName: resumeFileName,
      mimeType: resumeMimeType,
      sizeBytes: file.size,
    };
  }

  /**
   * An active candidate the caller can see, or 404 (out of scope looks like missing). A write is checked against
   * `candidateWriteScope`: a wider record scope reads more, it does not edit more (T-865, D-591).
   */
  private async findInScope(caller: Caller, id: string, forWrite = false) {
    const candidate = await this.prisma.candidate.findFirst({
      where: {
        AND: [
          { id },
          forWrite ? candidateWriteScope(caller) : candidateScope(caller),
          { archivedAt: null },
        ],
      },
      select: { resumeKey: true, resumeFileName: true, resumeMimeType: true },
    });
    if (!candidate) throw new NotFoundException(NOT_FOUND);
    return candidate;
  }

  /**
   * Candidates of the agency other than `exceptId` that have this phone number or this email, in any scope
   * and archived or not: the per-agency unique indexes cover them all (D-600). At most one per field. Another
   * agency's candidate with the same phone is no duplicate, and is never looked at.
   */
  private duplicates(
    agencyId: string,
    phone: string | undefined,
    email: string | null | undefined,
    exceptId?: string,
    db: Pick<Prisma.TransactionClient, 'candidate'> = this.prisma,
  ) {
    const or: Prisma.CandidateWhereInput[] = [];
    if (phone) or.push({ phone });
    if (email) or.push({ email });
    if (or.length === 0) return Promise.resolve([]);
    const filters: Prisma.CandidateWhereInput[] = [{ OR: or }, { agencyId }];
    if (exceptId) filters.push({ id: { not: exceptId } });
    return db.candidate.findMany({
      where: { AND: filters },
      select: { id: true, phone: true, email: true },
      take: 2,
    });
  }

  /** The candidates among `ids` (from the agency-bound `duplicates`) that `scope` lets the caller see, archived or not. */
  private scopedMatches(
    ids: string[],
    scope: Prisma.CandidateWhereInput,
    db: Pick<Prisma.TransactionClient, 'candidate'> = this.prisma,
  ) {
    return db.candidate.findMany({
      where: { AND: [{ id: { in: ids } }, scope] },
      select: MATCH_SELECT,
      orderBy: { code: 'asc' },
    });
  }

  /**
   * The candidate a conversion or a vendor's submission should attach to instead of adding a second row (T-2478,
   * D-22475 line 10): the one active candidate of the agency with this phone or email, when `scope` lets the caller
   * reach it. `scope` is the caller's write scope (`candidateWriteScope`) for a staff conversion (T-2483, amending
   * D-22478) and `vendorCandidateScope` plus `archivedAt: null` for the portal. `null` when no candidate has either. 409 `CANDIDATE_DUPLICATE` when the
   * match is outside `scope` or archived, or when the phone and the email belong to two different candidates: the
   * sentence never says which, so nothing about an out-of-scope candidate leaks. Pass `db` inside a transaction.
   */
  async linkableDuplicate(
    agencyId: string,
    phone: string | undefined,
    email: string | null | undefined,
    scope: Prisma.CandidateWhereInput,
    db: Pick<Prisma.TransactionClient, 'candidate'> = this.prisma,
  ): Promise<string | null> {
    const taken = await this.duplicates(agencyId, phone, email, undefined, db);
    if (taken.length === 0) return null;
    const ids = [...new Set(taken.map((c) => c.id))];
    if (ids.length > 1) throw new ConflictException(CANDIDATE_DUPLICATE);
    const [match] = await this.scopedMatches(ids, scope, db);
    if (!match || match.archivedAt) {
      throw new ConflictException(CANDIDATE_DUPLICATE);
    }
    return match.id;
  }

  /**
   * 409 with a sentence that names the taken field (phone first) when one is taken. Public so the bulk import (T-840)
   * can check a row without writing it. Inside a
   * transaction pass its client as `db`; a second query on `this.prisma` would need another
   * pooled connection while the transaction holds one.
   */
  async assertUnique(
    agencyId: string,
    phone: string | undefined,
    email: string | null | undefined,
    exceptId?: string,
    db: Pick<Prisma.TransactionClient, 'candidate'> = this.prisma,
  ) {
    const taken = await this.duplicates(agencyId, phone, email, exceptId, db);
    if (phone && taken.some((c) => c.phone === phone)) {
      throw new ConflictException(PHONE_TAKEN);
    }
    if (email && taken.some((c) => c.email === email)) {
      throw new ConflictException(EMAIL_TAKEN);
    }
  }

  /**
   * A write that lost a race for the same phone or email hits the unique index (P2002): throw
   * the same sentence as the check before it, or a generic duplicate sentence when the re-check
   * finds nothing. Any other error is left to the caller to rethrow.
   * The check runs on `this.prisma` on purpose: after a P2002 the caller's transaction is aborted
   * and can run nothing more.
   */
  private async explainUniqueViolation(
    agencyId: string,
    error: unknown,
    phone: string | undefined,
    email: string | null | undefined,
    exceptId?: string,
  ) {
    if (isUniqueViolation(error)) {
      await this.assertUnique(agencyId, phone, email, exceptId);
      throw new ConflictException(CANDIDATE_DUPLICATE);
    }
  }

  /**
   * The upload already succeeded, so a failure to delete the replaced file only leaves an
   * orphan on disk: log it for clean-up instead of failing the request.
   */
  private async removeReplaced(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete replaced resume ${key}: ${(error as Error).message}`,
      );
    }
  }
}
