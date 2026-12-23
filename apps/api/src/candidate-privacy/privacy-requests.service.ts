import { inAgency } from '../common/agency.js';
import { fromDbDate } from '../common/date-only.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PRIVACY_REQUEST_DUE_DAYS } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  customValueText,
  type CustomValues,
} from '../custom-fields/custom-fields.js';
import { shownCustomValues } from '../custom-fields/application-fields.js';
import { hiddenFieldIds } from '../custom-fields/custom-fields.service.js';
import { assertCandidateVisible } from '../candidates/candidate-visible.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { applicationReference } from '../job-applications/job-applications.service.js';
import {
  applicationsOfPerson,
  eraseCandidate,
  eraseMatchingApplications,
} from './erase-candidate.js';
import type {
  CreatePrivacyRequestDto,
  ListPrivacyRequestsQuery,
  ResolvePrivacyRequestDto,
} from './dto/privacy-request.dto.js';
import type {
  CandidateDataExportResponse,
  PrivacyRequestPage,
  PrivacyRequestResponse,
  PrivacyReviewPage,
} from './dto/privacy-request.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

export const NO_REQUEST = 'This request was not found.';
export const REQUEST_ERASED =
  'This candidate’s data was already erased. There is nothing left to ask for.';
export const REQUEST_ALREADY_OPEN =
  'This candidate already has an open request of that kind.';
export const REQUEST_NOT_OPEN = 'This request is already resolved.';
export const REJECT_NEEDS_REASON = 'Say why the request is declined.';
export const EXPORT_NOT_ACCESS =
  'Only a request for a copy of the data can be exported.';
/** The most notes or contact rows one export holds; a candidate has far fewer. */
export const EXPORT_ROW_CAP = 1000;

const REQUEST_SELECT = {
  id: true,
  kind: true,
  status: true,
  note: true,
  dueAt: true,
  createdAt: true,
  resolvedAt: true,
  resolutionNote: true,
  requestedBy: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
  candidate: { select: { id: true, code: true, name: true, erasedAt: true } },
} satisfies Prisma.CandidatePrivacyRequestSelect;

type RequestRow = Prisma.CandidatePrivacyRequestGetPayload<{
  select: typeof REQUEST_SELECT;
}>;

const candidateCode = (code: number) => `CAND-${String(code).padStart(4, '0')}`;

function toResponse(row: RequestRow, now = new Date()): PrivacyRequestResponse {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    note: row.note,
    candidate: {
      id: row.candidate.id,
      code: candidateCode(row.candidate.code),
      name: row.candidate.name,
      erased: row.candidate.erasedAt !== null,
    },
    requestedBy: row.requestedBy,
    createdAt: row.createdAt.toISOString(),
    dueAt: row.dueAt.toISOString(),
    overdue: row.status === 'OPEN' && row.dueAt < now,
    resolvedBy: row.resolvedBy,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolutionNote: row.resolutionNote,
  };
}

/**
 * Candidate data subject requests (T-839, F-106, D-262, D-263). Anyone who sees a candidate logs a request on it (scope;
 * out of scope 404). Only the Owner reads the queue, exports a copy, resolves a request and reads the review list. An
 * open request is unique per candidate and kind (partial unique index). Completing an erasure blanks the candidate's
 * personal fields in the same transaction as the status change and then removes the resume file.
 */
@Injectable()
export class PrivacyRequestsService {
  private readonly logger = new Logger(PrivacyRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly files: FileStorageService,
  ) {}

  async listForCandidate(
    caller: Caller,
    candidateId: string,
    query: PaginationQuery,
  ): Promise<PrivacyRequestPage> {
    await assertCandidateVisible(this.prisma, caller, candidateId, false);
    return this.page({ candidateId }, query);
  }

  async listAll(
    caller: Caller,
    query: ListPrivacyRequestsQuery,
  ): Promise<PrivacyRequestPage> {
    // The queue of the caller's agency: a request reaches its agency through its candidate (T-822, D-600).
    return this.page(
      {
        candidate: inAgency(caller),
        ...(query.status ? { status: query.status } : {}),
      },
      query,
      true,
    );
  }

  private async page(
    where: Prisma.CandidatePrivacyRequestWhereInput,
    query: PaginationQuery,
    openFirst = false,
  ): Promise<PrivacyRequestPage> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidatePrivacyRequest.findMany({
        where,
        select: REQUEST_SELECT,
        // The queue shows what is due first; a candidate's own list shows the newest.
        orderBy: openFirst
          ? [{ status: 'asc' }, { dueAt: 'asc' }, { id: 'asc' }]
          : [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidatePrivacyRequest.count({ where }),
    ]);
    const now = new Date();
    return {
      items: rows.map((r) => toResponse(r, now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    candidateId: string,
    dto: CreatePrivacyRequestDto,
  ): Promise<PrivacyRequestResponse> {
    await assertCandidateVisible(this.prisma, caller, candidateId, true);
    const candidate = await this.prisma.candidate.findUniqueOrThrow({
      where: { id: candidateId },
      select: { erasedAt: true },
    });
    if (candidate.erasedAt) throw new ConflictException(REQUEST_ERASED);
    const dueAt = new Date(
      Date.now() + PRIVACY_REQUEST_DUE_DAYS * 24 * 60 * 60 * 1000,
    );
    try {
      const row = await this.prisma.candidatePrivacyRequest.create({
        data: {
          candidateId,
          kind: dto.kind,
          note: dto.note ?? null,
          requestedById: caller.id,
          dueAt,
        },
        select: REQUEST_SELECT,
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(REQUEST_ALREADY_OPEN);
      throw error;
    }
  }

  /** The Owner's copy of everything held about the candidate, for an open or finished access request. */
  async exportData(
    caller: Caller,
    requestId: string,
  ): Promise<CandidateDataExportResponse> {
    const request = await this.prisma.candidatePrivacyRequest.findFirst({
      where: { id: requestId, candidate: inAgency(caller) },
      select: { kind: true, candidateId: true },
    });
    if (!request) throw new NotFoundException(NO_REQUEST);
    if (request.kind !== 'ACCESS')
      throw new BadRequestException(EXPORT_NOT_ACCESS);
    const c = await this.prisma.candidate.findUniqueOrThrow({
      where: { id: request.candidateId },
      select: {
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
        dateOfBirth: true,
        gender: true,
        sector: true,
        cvSharedWith: true,
        notes: true,
        customFields: true,
        agencyId: true,
        resumeFileName: true,
        createdAt: true,
        erasedAt: true,
        consentEvents: {
          select: {
            purpose: true,
            status: true,
            source: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
          take: EXPORT_ROW_CAP,
        },
        noteLog: {
          where: { archivedAt: null },
          select: { body: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
          take: EXPORT_ROW_CAP,
        },
        contacts: {
          select: { channel: true, outcome: true, note: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
          take: EXPORT_ROW_CAP,
        },
      },
    });
    if (c.erasedAt) throw new ConflictException(REQUEST_ERASED);
    // The person's public job forms (T-2114, D-2311): converted into them, or unconverted with their phone or email.
    const applications = await this.prisma.jobApplication.findMany({
      where: applicationsOfPerson({
        id: request.candidateId,
        phone: c.phone,
        email: c.email,
        agencyId: c.agencyId,
      }),
      select: {
        code: true,
        name: true,
        phone: true,
        email: true,
        skills: true,
        note: true,
        experienceYears: true,
        source: true,
        resumeFileName: true,
        customFields: true,
        createdAt: true,
        requirement: { select: { title: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: EXPORT_ROW_CAP,
    });
    const {
      consentEvents,
      noteLog,
      contacts,
      code,
      createdAt,
      customFields,
      agencyId,
      dateOfBirth,
      // Always null here (an erased candidate was refused above); not part of the export.
      erasedAt: _erasedAt,
      ...rest
    } = c;
    const hidden = await hiddenFieldIds(
      this.prisma,
      agencyId,
      caller.role,
      'CANDIDATE',
    );
    const values = shownCustomValues(customFields, hidden);
    // What they answered on each form (T-2511): it can differ from the candidate's value, and is held too.
    const answers = applications.map((a) =>
      shownCustomValues(a.customFields, hidden),
    );
    // Archived fields are read too: the person is owed everything held about them.
    const defs = await this.prisma.customField.findMany({
      where: {
        id: {
          in: [...new Set([values, ...answers].flatMap((v) => Object.keys(v)))],
        },
        agencyId,
        entity: 'CANDIDATE',
      },
      select: { id: true, label: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const labelled = (held: CustomValues) =>
      defs.flatMap((d) => {
        const value = held[d.id];
        return value === undefined
          ? []
          : [{ label: d.label, value: String(customValueText(value)) }];
      });
    return {
      exportedAt: new Date().toISOString(),
      customFields: labelled(values),
      profile: {
        ...rest,
        dateOfBirth: fromDbDate(dateOfBirth),
        code: candidateCode(code),
        createdAt: createdAt.toISOString(),
      },
      consent: consentEvents.map((e) => ({
        ...e,
        createdAt: e.createdAt.toISOString(),
      })),
      notes: noteLog.map((n) => ({
        body: n.body,
        createdAt: n.createdAt.toISOString(),
      })),
      contacts: contacts.map((n) => ({
        ...n,
        createdAt: n.createdAt.toISOString(),
      })),
      jobApplications: applications.map(({ code, requirement, ...a }, i) => ({
        ...a,
        customFields: labelled(answers[i] ?? {}),
        reference: applicationReference(code),
        job: requirement.title,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  /** Finishes a request. An erasure also blanks the candidate; both in one transaction, guarded on `OPEN`. */
  async complete(
    caller: Caller,
    requestId: string,
    dto: ResolvePrivacyRequestDto,
  ): Promise<PrivacyRequestResponse> {
    const resumeKeys = await this.resolve(caller, requestId, 'COMPLETED', dto);
    // After the commit: a lost file is a stray, a lost row would be an erasure that did not happen.
    for (const resumeKey of resumeKeys) {
      await this.files.remove(resumeKey).catch((error: unknown) => {
        this.logger.error(
          `Erased candidate resume file was not removed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      });
    }
    return this.one(caller, requestId);
  }

  async reject(
    caller: Caller,
    requestId: string,
    dto: ResolvePrivacyRequestDto,
  ): Promise<PrivacyRequestResponse> {
    if (!dto.note) throw new BadRequestException(REJECT_NEEDS_REASON);
    await this.resolve(caller, requestId, 'REJECTED', dto);
    return this.one(caller, requestId);
  }

  private async one(
    caller: Caller,
    requestId: string,
  ): Promise<PrivacyRequestResponse> {
    const row = await this.prisma.candidatePrivacyRequest.findFirstOrThrow({
      where: { id: requestId, candidate: inAgency(caller) },
      select: REQUEST_SELECT,
    });
    return toResponse(row);
  }

  /** Returns the resume keys to delete when an erasure just completed: the candidate's and its matching forms' (T-2114). */
  private async resolve(
    caller: Caller,
    requestId: string,
    status: 'COMPLETED' | 'REJECTED',
    dto: ResolvePrivacyRequestDto,
  ): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.candidatePrivacyRequest.findFirst({
        where: { id: requestId, candidate: inAgency(caller) },
        select: { kind: true, candidateId: true },
      });
      if (!request) throw new NotFoundException(NO_REQUEST);
      const { count } = await tx.candidatePrivacyRequest.updateMany({
        where: { id: requestId, status: 'OPEN' },
        data: {
          status,
          resolvedById: caller.id,
          resolvedAt: new Date(),
          resolutionNote: dto.note ?? null,
        },
      });
      if (count === 0) throw new ConflictException(REQUEST_NOT_OPEN);
      if (status !== 'COMPLETED' || request.kind !== 'ERASURE') return [];
      const formKeys = await eraseMatchingApplications(tx, request.candidateId);
      const own = await eraseCandidate(tx, request.candidateId, caller.id);
      return own ? [own, ...formKeys] : formKeys;
    });
  }

  /** Active candidates nobody touched for the review period; the Owner opens one and logs an erasure if it is due. */
  async reviewList(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<PrivacyReviewPage> {
    const days = await this.settings.get(
      'privacy.candidateRetentionDays',
      caller.agencyId,
    );
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const where: Prisma.CandidateWhereInput = {
      ...inAgency(caller),
      archivedAt: null,
      erasedAt: null,
      updatedAt: { lt: cutoff },
      noteLog: { none: { createdAt: { gte: cutoff } } },
      contacts: { none: { createdAt: { gte: cutoff } } },
      submissions: { none: { updatedAt: { gte: cutoff } } },
      consentEvents: { none: { createdAt: { gte: cutoff } } },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidate.findMany({
        where,
        select: {
          id: true,
          code: true,
          name: true,
          updatedAt: true,
          owner: { select: { id: true, name: true } },
        },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidate.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        code: candidateCode(r.code),
        name: r.name,
        owner: r.owner,
        lastChangedAt: r.updatedAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      days,
    };
  }
}
