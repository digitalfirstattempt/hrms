import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  APPLICATION_CALL_STATUS_NONE,
  JOB_APPLICATION_READ_ROLES,
  type ApplicationCallStatus,
  type ApplicationCallStatusFilter,
  type ContactOutcome,
  applicationSourceLabel,
  isApplicationCallStatus,
  applyLinkPath,
  cleanApplicationSource,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { recordCallOutcome } from '../candidates/call-outcome-contact.js';
import { CandidatesService } from '../candidates/candidates.service.js';
import { blockReason } from '../candidates/reengagement.service.js';
import {
  applicationAnswers,
  applicationFields,
  fillEmptyCustomValues,
  shownCustomValues,
} from '../custom-fields/application-fields.js';
import {
  type CustomValues,
  readCustomValues,
} from '../custom-fields/custom-fields.js';
import { hiddenFieldIds } from '../custom-fields/custom-fields.service.js';
import type { CreateCandidateDto } from '../candidates/dto/create-candidate.dto.js';
import {
  type UploadedResume,
  isResumeMimeType,
  resumeType,
  storedFileName,
} from '../candidates/resume-file.js';
import { createNotifications } from '../common/create-notifications.js';
import { FileStorageService } from '../common/file-storage.service.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { LimitsService, PlanLimitException } from '../limits/limits.service.js';
import { inAgency } from '../common/agency.js';
import { addDays, indiaDayStart } from '../common/date-only.js';
import {
  candidateScope,
  candidateWriteScope,
  requirementScope,
} from '../common/data-scope.js';
import { type PaginationQuery, pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SubmissionsService } from '../submissions/submissions.service.js';
import {
  type AlignedJob,
  alignedJobOf,
  newestAlignments,
} from './aligned-for.js';
import { newApplyToken } from './apply-token.js';
import type {
  ApplicationSourceCountsQuery,
  ApplyDto,
  ConvertAndSubmitDto,
  ListJobApplicationsQuery,
  SetCallStatusDto,
  SetRemarkDto,
} from './dto/job-applications.dto.js';
import type {
  ApplicationSourceCountsResponse,
  ApplyLinkResponse,
  ApplyReceiptResponse,
  JobApplicationCallChangePage,
  JobApplicationPage,
  JobApplicationResponse,
  LimitedJobApplicationResponse,
  PublicJobResponse,
} from './dto/job-applications.response.js';

type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'reportsToId' | 'agencyId' | 'recordScope' | 'branch'
>;

export const JOB_NOT_OPEN = 'This job is not open for applications.';

/**
 * Forms kept per phone per job (T-1716, D-1707). Past it the form still answers like a first one but stores
 * nothing, so the reply never says whether a number applied.
 */
export const MAX_APPLICATIONS_PER_PHONE = 3;

/** Most sources the report lists; a source tag is free text, so the list is cut here and `total` still counts all. */
export const SOURCE_COUNTS_MAX = 50;

export function applicationReference(code: number): string {
  return `APP-${String(code).padStart(4, '0')}`;
}

export const APPLICATION_NOT_FOUND = 'Application not found.';
export const REQUIREMENT_NOT_FOUND = 'Requirement not found.';
export const ALREADY_CONVERTED =
  'This application is already a candidate. Open the candidate instead.';
export const NO_APPLICATION_RESUME = 'This application has no resume.';
export const APPLY_EMPTY_RESUME = 'The resume file is empty.';
export const APPLY_WRONG_RESUME = 'The resume must be a PDF, DOC or DOCX file.';

/** A second person trying to pick an application someone already picked (T-2473). */
export function alreadyPickedMessage(name: string): string {
  return `${name} already picked this application.`;
}

/** The bell notice the people on a job get for a new application (T-1712). */
export function newApplicationMessage(
  name: string,
  job: string,
  code: number,
): string {
  return `New application from ${name} for ${job} (${applicationReference(code)}).`;
}

/**
 * The candidate an application becomes (T-1712): name, phone and email as sent, years as months, source Website
 * (T-2084), and a note saying where it came from with the applicant's skills and note. The optional profile (T-2481)
 * goes to the matching candidate fields: location to currentLocation, qualification to education, industry to sector,
 * current company and CTC as they are. Used only for a new candidate; a linked one keeps its own values.
 */
export function candidateFromApplication(app: {
  code: number;
  name: string;
  phone: string;
  email: string | null;
  skills: string | null;
  note: string | null;
  source: string;
  experienceYears: number | null;
  location: string | null;
  qualification: string | null;
  industry: string | null;
  currentCompany: string | null;
  currentCtcPaise: number | null;
  requirement: { title: string };
}): CreateCandidateDto {
  const notes = [
    `Applied for ${app.requirement.title} through the job page (${applicationReference(app.code)}, source ${applicationSourceLabel(app.source)}).`,
    app.skills && `Skills: ${app.skills}`,
    app.note,
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    name: app.name,
    phone: app.phone,
    email: app.email,
    experienceMonths:
      app.experienceYears === null ? null : app.experienceYears * 12,
    currentLocation: app.location,
    education: app.qualification,
    sector: app.industry,
    currentCompany: app.currentCompany,
    currentCtcPaise: app.currentCtcPaise,
    notes,
    source: 'WEBSITE',
  };
}

/** The note on the Interested contact a one-step conversion logs (T-2095, D-2310). */
export function interestedNote(job: string, reference: string): string {
  return `Interested in ${job}, confirmed when ${reference} was made a candidate and put forward.`;
}

/** A public job is open while its requirement is open, approved and not archived. */
const OPEN_JOB = {
  archivedAt: null,
  status: 'OPEN',
  approvalStatus: 'APPROVED',
} satisfies Prisma.RequirementWhereInput;

const SELECT = {
  id: true,
  code: true,
  name: true,
  phone: true,
  email: true,
  skills: true,
  note: true,
  source: true,
  utmMedium: true,
  utmCampaign: true,
  viewedAt: true,
  experienceYears: true,
  location: true,
  qualification: true,
  industry: true,
  currentCompany: true,
  currentCtcPaise: true,
  customFields: true,
  remark: true,
  remarkedAt: true,
  resumeFileName: true,
  resumeSizeBytes: true,
  convertedAt: true,
  createdAt: true,
  viewedBy: { select: { id: true, name: true } },
  remarkedBy: { select: { id: true, name: true } },
  convertedBy: { select: { id: true, name: true } },
  candidate: { select: { id: true, code: true } },
  callStatus: true,
  callStatusAt: true,
  callStatusBy: { select: { id: true, name: true } },
  pickedAt: true,
  pickedBy: { select: { id: true, name: true } },
  requirement: {
    select: {
      id: true,
      code: true,
      title: true,
      client: { select: { id: true, name: true } },
    },
  },
  alignedRequirement: {
    select: {
      id: true,
      code: true,
      title: true,
      client: { select: { id: true, name: true } },
    },
  },
  // `as const`, not `satisfies Prisma.JobApplicationSelect`: the nested requirement selects under `satisfies` tripled the
  // API typecheck's type count and ran tsc out of its default heap (like T-2468). The `select:` uses still check it.
} as const;

type Row = Prisma.JobApplicationGetPayload<{ select: typeof SELECT }>;

/**
 * What is read of an application outside the caller's scope (T-2517, D-22517). `createdAt` and the candidate id only decide
 * Aligned for and are not answered. Never add contact details, answers, notes or a call's who and when.
 */
const LIMITED_SELECT = {
  id: true,
  name: true,
  createdAt: true,
  callStatus: true,
  candidate: { select: { id: true } },
  pickedBy: SELECT.pickedBy,
  requirement: SELECT.requirement,
  alignedRequirement: SELECT.alignedRequirement,
} as const;

type LimitedRow = Prisma.JobApplicationGetPayload<{
  select: typeof LIMITED_SELECT;
}>;

function jobOf(r: AlignedJob) {
  return { id: r.id, code: r.code, title: r.title };
}

/** The CHECK keeps the column to the four call statuses; anything else reads as not called. */
function callStatusOf(
  row: Pick<LimitedRow, 'callStatus'>,
): ApplicationCallStatus | null {
  return row.callStatus !== null && isApplicationCallStatus(row.callStatus)
    ? row.callStatus
    : null;
}

/**
 * Aligned for (T-2510, D-22510): the job they were last put on, else the one a one-step conversion stored (its
 * submission may be archived since), else the job applied for while they are Interested in it. Otherwise nothing yet.
 */
function alignedForOf(
  row: Pick<LimitedRow, 'callStatus' | 'requirement' | 'alignedRequirement'>,
  latest: AlignedJob | null,
): JobApplicationResponse['alignedFor'] {
  const aligned =
    latest ??
    row.alignedRequirement ??
    (row.callStatus === 'INTERESTED' ? row.requirement : null);
  return aligned && { requirement: jobOf(aligned), client: aligned.client };
}

function respondLimited(
  row: LimitedRow,
  latest: AlignedJob | null,
): LimitedJobApplicationResponse {
  return {
    id: row.id,
    limited: true,
    name: row.name,
    requirement: jobOf(row.requirement),
    callStatus: callStatusOf(row),
    pickedBy: row.pickedBy,
    alignedFor: alignedForOf(row, latest),
  };
}

function respond(
  row: Row,
  latest: AlignedJob | null,
  customFields: CustomValues,
): JobApplicationResponse {
  const {
    resumeFileName,
    resumeSizeBytes,
    requirement,
    alignedRequirement: _aligned,
    ...rest
  } = row;
  return {
    ...rest,
    limited: false,
    customFields,
    requirement: jobOf(requirement),
    callStatus: callStatusOf(row),
    callStatusAt: row.callStatusAt?.toISOString() ?? null,
    pickedAt: row.pickedAt?.toISOString() ?? null,
    alignedFor: alignedForOf(row, latest),
    resume:
      resumeFileName !== null && resumeSizeBytes !== null
        ? { fileName: resumeFileName, sizeBytes: resumeSizeBytes }
        : null,
    viewedAt: row.viewedAt?.toISOString() ?? null,
    remarkedAt: row.remarkedAt?.toISOString() ?? null,
    convertedAt: row.convertedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Escapes nothing: Prisma binds the text, `contains` is a plain substring match. */
function words(text: string): string[] {
  return text.split(/\s+/).filter((w) => w.length > 0);
}

function callStatusFilter(
  status: ApplicationCallStatusFilter,
): Prisma.JobApplicationWhereInput {
  return {
    callStatus: status === APPLICATION_CALL_STATUS_NONE ? null : status,
  };
}

/** Erasure turns the phone into `erased-<candidate id>` (`erase-candidate.ts`); a phone someone typed is digits. */
const NOT_ERASED = {
  NOT: { phone: { startsWith: 'erased-' } },
} satisfies Prisma.JobApplicationWhereInput;

/** The query keys that read only what a limited row shows; any other one, also a filter added later, leaves limited rows out. */
const LIMITED_QUERY_KEYS: ReadonlySet<string> = new Set<
  keyof ListJobApplicationsQuery
>(['page', 'pageSize', 'everyone', 'q', 'requirementId', 'callStatus']);

/**
 * The agency's applications a caller may find as limited rows (T-2517, D-22517), or null when a filter on something such a
 * row does not show is set: a match would confirm what is hidden. For the same reason the text search is only on the name
 * and the job title, never the phone. It also matches rows in the caller's scope; `list` answers those in full.
 */
function limitedFilters(
  caller: Caller,
  query: ListJobApplicationsQuery,
): Prisma.JobApplicationWhereInput | null {
  const onHidden = Object.entries(query).some(
    ([key, value]) =>
      !LIMITED_QUERY_KEYS.has(key) &&
      value !== undefined &&
      value !== '' &&
      value !== false,
  );
  if (onHidden) return null;
  const filters: Prisma.JobApplicationWhereInput[] = [
    { requirement: { client: inAgency(caller) } },
    NOT_ERASED,
  ];
  if (query.requirementId) filters.push({ requirementId: query.requirementId });
  if (query.callStatus) filters.push(callStatusFilter(query.callStatus));
  if (query.q) {
    filters.push({
      OR: [
        { name: { contains: query.q, mode: 'insensitive' } },
        { requirement: { title: { contains: query.q, mode: 'insensitive' } } },
      ],
    });
  }
  return { AND: filters };
}

/**
 * Public job posting and applications (T-1645, D-1190). The public side holds only a token and never reads a
 * client, candidate or staff record; the staff side reads applications through the requirement's data scope.
 */
@Injectable()
export class JobApplicationsService {
  private readonly logger = new Logger(JobApplicationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly candidates: CandidatesService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
    private readonly webhooks: WebhookDeliveryService,
    private readonly submissions: SubmissionsService,
  ) {}

  // --- public ---

  /** The job, and one more page view on it (T-1712): counted only while the page is live. */
  async publicJob(token: string): Promise<PublicJobResponse> {
    // Best effort and not awaited: a failed counter write never fails or slows the public page. The route is already
    // throttled per IP by `JobApplyThrottleGuard`, which bounds these writes.
    void Promise.resolve()
      .then(() =>
        this.prisma.requirement.updateMany({
          where: { applyToken: token, ...OPEN_JOB },
          data: { applyPageViews: { increment: 1 } },
        }),
      )
      .catch((error: unknown) =>
        this.logger.warn(
          `Page view not counted: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    const job = await this.prisma.requirement.findFirst({
      where: { applyToken: token, ...OPEN_JOB },
      select: {
        title: true,
        location: true,
        description: true,
        experienceMinYears: true,
        experienceMaxYears: true,
        qualification: true,
        industry: true,
        salaryMinPaise: true,
        salaryMaxPaise: true,
        salaryBasis: true,
        showClientName: true,
        client: {
          select: {
            name: true,
            agencyId: true,
            agency: { select: { name: true } },
          },
        },
      },
    });
    if (!job) throw new NotFoundException(JOB_NOT_OPEN);
    // The client's name only when the requirement shows it (T-2054, D-2151).
    const { showClientName, client, ...shown } = job;
    return {
      ...shown,
      agencyName: client.agency.name,
      clientName: showClientName ? client.name : null,
      // Only the fields the Owner put on the application forms (T-2511, D-22511).
      customFields: await applicationFields(this.prisma, client.agencyId),
    };
  }

  /**
   * Stores one form (D-1190, D-1707) with its optional resume (T-1712) and tells the people on the job. The file is
   * checked and written first and removed again whenever the row does not keep it. When the agency's storage plan is
   * full the form is kept without the resume (`resumeKept: false`): an applicant cannot fix a plan limit.
   */
  async apply(
    token: string,
    dto: ApplyDto,
    file?: UploadedResume,
  ): Promise<ApplyReceiptResponse> {
    const job = await this.prisma.requirement.findFirst({
      where: { applyToken: token, ...OPEN_JOB },
      select: { id: true, title: true, client: { select: { agencyId: true } } },
    });
    if (!job) throw new NotFoundException(JOB_NOT_OPEN);
    // Checked before the file is written, so a refused answer leaves no stray file (T-2511).
    const answers = await applicationAnswers(
      this.prisma,
      job.client.agencyId,
      dto.customFields,
    );
    const resume = file ? await this.writeResume(file) : null;
    const where = { requirementId: job.id, phone: dto.phone };
    let receipt: ApplyReceiptResponse & { storedResume: boolean };
    try {
      // One lock per job and phone, so two forms sent at once cannot both pass the count (T-1716).
      receipt = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`job_application:${job.id}:${dto.phone}`}))`;
        const sent = await tx.jobApplication.count({ where });
        if (sent >= MAX_APPLICATIONS_PER_PHONE) {
          // Same answer as a first application; the newest form's code stands in for a new one.
          const latest = await tx.jobApplication.findFirstOrThrow({
            where,
            orderBy: { createdAt: 'desc' },
            select: { code: true },
          });
          return {
            reference: applicationReference(latest.code),
            resumeKept: true,
            storedResume: false,
          };
        }
        let keep = resume !== null;
        if (resume) {
          try {
            await this.limits.assertWithin(
              tx,
              job.client.agencyId,
              'STORAGE_BYTES',
              resume.resumeSizeBytes,
            );
          } catch (error) {
            if (!(error instanceof PlanLimitException)) throw error;
            keep = false;
          }
        }
        const row = await tx.jobApplication.create({
          data: {
            requirementId: job.id,
            name: dto.name,
            phone: dto.phone,
            email: dto.email ?? null,
            skills: dto.skills ?? null,
            experienceYears: dto.experienceYears ?? null,
            location: dto.location ?? null,
            qualification: dto.qualification ?? null,
            industry: dto.industry ?? null,
            currentCompany: dto.currentCompany ?? null,
            currentCtcPaise: dto.currentCtcPaise ?? null,
            ...(Object.keys(answers).length > 0 && { customFields: answers }),
            note: dto.note ?? null,
            source: cleanApplicationSource(dto.source),
            utmMedium: dto.utmMedium ?? null,
            utmCampaign: dto.utmCampaign ?? null,
            ...(keep && resume),
          },
          select: { code: true },
        });
        await this.notifyAssigned(tx, job, dto.name, row.code);
        return {
          reference: applicationReference(row.code),
          resumeKept: keep || resume === null,
          storedResume: keep,
        };
      });
    } catch (error) {
      if (resume) await this.storage.remove(resume.resumeKey);
      throw error;
    }
    if (resume && !receipt.storedResume) {
      await this.storage.remove(resume.resumeKey);
    }
    return { reference: receipt.reference, resumeKept: receipt.resumeKept };
  }

  /** Checks a resume like the candidate upload (PDF, DOC or DOCX by its bytes) and writes it under a new key. */
  private async writeResume(file: UploadedResume) {
    if (file.size === 0) throw new BadRequestException(APPLY_EMPTY_RESUME);
    const type = resumeType(file);
    if (!type) throw new BadRequestException(APPLY_WRONG_RESUME);
    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    return {
      resumeKey: key,
      resumeFileName: storedFileName(file.originalname, type.extension),
      resumeMimeType: type.mimeType,
      resumeSizeBytes: file.size,
    };
  }

  /**
   * One bell notice per active person assigned to the job (T-1712), in the form's transaction. The assignment is
   * what puts the job in their scope, so the notice never shows them an application they cannot open.
   */
  private async notifyAssigned(
    tx: Prisma.TransactionClient,
    job: { id: string; title: string; client: { agencyId: string } },
    name: string,
    code: number,
  ): Promise<void> {
    const people = await tx.requirementAssignment.findMany({
      where: {
        requirementId: job.id,
        user: { archivedAt: null, agencyId: job.client.agencyId },
      },
      select: { userId: true },
    });
    const message = newApplicationMessage(name, job.title, code);
    await createNotifications(
      tx,
      people.map((p) => ({
        userId: p.userId,
        kind: 'JOB_APPLICATION_RECEIVED' as const,
        message,
      })),
    );
  }

  // --- staff: the link ---

  private async writable(caller: Caller, requirementId: string) {
    const requirement = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id: requirementId },
          requirementScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true, applyToken: true },
    });
    if (!requirement) throw new NotFoundException('Requirement not found.');
    return requirement;
  }

  private async linkOf(
    requirementId: string,
    token: string | null,
  ): Promise<ApplyLinkResponse> {
    const applicationCount = await this.prisma.jobApplication.count({
      where: { requirementId },
    });
    const { applyPageViews } = await this.prisma.requirement.findUniqueOrThrow({
      where: { id: requirementId },
      select: { applyPageViews: true },
    });
    return {
      token,
      path: token ? applyLinkPath(token) : null,
      applicationCount,
      pageViews: applyPageViews,
    };
  }

  async link(
    caller: Caller,
    requirementId: string,
  ): Promise<ApplyLinkResponse> {
    const requirement = await this.prisma.requirement.findFirst({
      where: { AND: [{ id: requirementId }, requirementScope(caller)] },
      select: { id: true, applyToken: true },
    });
    if (!requirement) throw new NotFoundException('Requirement not found.');
    return this.linkOf(requirement.id, requirement.applyToken);
  }

  /** Makes the link if there is none and keeps the one that exists. */
  async enable(
    caller: Caller,
    requirementId: string,
  ): Promise<ApplyLinkResponse> {
    const requirement = await this.writable(caller, requirementId);
    if (requirement.applyToken) {
      return this.linkOf(requirement.id, requirement.applyToken);
    }
    const token = newApplyToken();
    // Guarded on "no token yet", so two clicks at once make one link.
    await this.prisma.requirement.updateMany({
      where: { id: requirement.id, applyToken: null },
      data: { applyToken: token },
    });
    const fresh = await this.prisma.requirement.findUniqueOrThrow({
      where: { id: requirement.id },
      select: { applyToken: true },
    });
    return this.linkOf(requirement.id, fresh.applyToken);
  }

  /** Takes the page down; an old link is a 404 from then on. Applications already sent stay. */
  async disable(
    caller: Caller,
    requirementId: string,
  ): Promise<ApplyLinkResponse> {
    const requirement = await this.writable(caller, requirementId);
    await this.prisma.requirement.update({
      where: { id: requirement.id },
      data: { applyToken: null },
    });
    return this.linkOf(requirement.id, null);
  }

  // --- staff: the Applications tab ---

  /** Scope and every filter but the source: the list and the source counts share it, so a chip's number is the list it opens (T-2508). */
  private baseFilters(
    caller: Caller,
    query: ApplicationSourceCountsQuery,
  ): Prisma.JobApplicationWhereInput[] {
    const filters: Prisma.JobApplicationWhereInput[] = [
      { requirement: requirementScope(caller) },
    ];
    if (query.requirementId)
      filters.push({ requirementId: query.requirementId });
    if (query.createdFrom || query.createdTo) {
      // Both days inclusive, India days.
      filters.push({
        createdAt: {
          ...(query.createdFrom && { gte: indiaDayStart(query.createdFrom) }),
          ...(query.createdTo && {
            lt: indiaDayStart(addDays(query.createdTo, 1)),
          }),
        },
      });
    }
    if (query.experienceMin !== undefined)
      filters.push({ experienceYears: { gte: query.experienceMin } });
    if (query.experienceMax !== undefined)
      filters.push({ experienceYears: { lte: query.experienceMax } });
    if (query.unviewed) filters.push({ viewedAt: null });
    if (query.callStatus) filters.push(callStatusFilter(query.callStatus));
    for (const word of words(query.skill ?? '')) {
      filters.push({
        OR: [
          { skills: { contains: word, mode: 'insensitive' } },
          { note: { contains: word, mode: 'insensitive' } },
        ],
      });
    }
    if (query.q) {
      filters.push({
        OR: [
          { name: { contains: query.q, mode: 'insensitive' } },
          { phone: { contains: query.q } },
          {
            requirement: { title: { contains: query.q, mode: 'insensitive' } },
          },
        ],
      });
    }
    return filters;
  }

  /** Applications per source (FLOW-019 reports), under the caller's scope and the list's other filters, most first. */
  async sourceCounts(
    caller: Caller,
    query: ApplicationSourceCountsQuery,
  ): Promise<ApplicationSourceCountsResponse> {
    const where: Prisma.JobApplicationWhereInput = {
      AND: this.baseFilters(caller, query),
    };
    const [groups, total] = await this.prisma.$transaction(
      [
        this.prisma.jobApplication.groupBy({
          by: ['source'],
          where,
          _count: { source: true },
          orderBy: [{ _count: { source: 'desc' } }, { source: 'asc' }],
          take: SOURCE_COUNTS_MAX,
        }),
        this.prisma.jobApplication.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: groups.map((g) => ({ source: g.source, count: g._count.source })),
      total,
    };
  }

  /** Writes or clears the staff remark; each real change leaves a row (who, from, to). Same text is a no-op. */
  async setRemark(
    caller: Caller,
    id: string,
    dto: SetRemarkDto,
  ): Promise<JobApplicationResponse> {
    await this.prisma.$transaction(async (tx) => {
      const found = await tx.jobApplication.findFirst({
        where: { AND: [{ id }, { requirement: requirementScope(caller) }] },
        select: { id: true },
      });
      if (!found) throw new NotFoundException(APPLICATION_NOT_FOUND);
      // Row lock so two edits at once log the same `from` only once.
      await tx.$executeRaw`SELECT 1 FROM "job_applications" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.jobApplication.findUniqueOrThrow({
        where: { id },
        select: { remark: true },
      });
      const next = dto.remark ?? null;
      if (before.remark === next) return;
      await tx.jobApplication.update({
        where: { id },
        data: {
          remark: next,
          remarkedAt: next === null ? null : new Date(),
          remarkedById: next === null ? null : caller.id,
        },
      });
      await tx.jobApplicationRemarkChange.create({
        data: {
          applicationId: id,
          fromRemark: before.remark,
          toRemark: next,
          changedById: caller.id,
        },
      });
    });
    return this.one(caller, id);
  }

  /**
   * Logs a call on an application (T-2472, D-22472): the latest status with who and when, and one row per call (who,
   * when, from, to, note). Setting the same status again changes nothing and writes no history row, whatever the
   * note. The first call also picks the application for the caller when nobody has (T-2473). On a converted
   * application a real change is also copied to the candidate's contact log in the same transaction (T-2494, D-22494,
   * `recordCallOutcome`; application locked first, then the candidate, like conversion), so Candidates shows it as the
   * last outcome. Without a candidate nothing more is written.
   */
  async setCallStatus(
    caller: Caller,
    id: string,
    dto: SetCallStatusDto,
  ): Promise<JobApplicationResponse> {
    await this.inScope(caller, id);
    await this.prisma.$transaction(async (tx) => {
      // Row lock so two calls logged at once each read the `from` the other wrote.
      await tx.$executeRaw`SELECT 1 FROM "job_applications" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.jobApplication.findUniqueOrThrow({
        where: { id },
        select: { callStatus: true, pickedById: true, candidateId: true },
      });
      const changed = await this.writeCallStatus(tx, caller, id, before, {
        status: dto.status,
        note: dto.note ?? null,
      });
      if (!changed) return;
      if (before.candidateId !== null) {
        await recordCallOutcome(tx, {
          candidateId: before.candidateId,
          agencyId: caller.agencyId,
          status: dto.status,
          contactedById: caller.id,
          note: dto.note ?? null,
        });
      }
    });
    return this.one(caller, id);
  }

  /**
   * The one writer of an application's call status (T-2472, T-2510), under the caller's row lock: the status with who
   * and when, its call log row and, while nobody has picked the application, the pick with its log row (T-2481). The
   * status it already has writes nothing; returns whether it changed.
   */
  private async writeCallStatus(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    before: { callStatus: ContactOutcome | null; pickedById: string | null },
    call: { status: ApplicationCallStatus; note: string | null },
  ): Promise<boolean> {
    if (before.callStatus === call.status) return false;
    const now = new Date();
    await tx.jobApplication.update({
      where: { id },
      data: {
        callStatus: call.status,
        callStatusAt: now,
        callStatusById: caller.id,
        ...(before.pickedById === null && {
          pickedById: caller.id,
          pickedAt: now,
        }),
      },
    });
    await tx.jobApplicationCallChange.create({
      data: {
        applicationId: id,
        fromStatus: before.callStatus,
        toStatus: call.status,
        note: call.note,
        changedById: caller.id,
      },
    });
    // The first call picked it: the pick log (T-2481) shows it in the Audit Center like a Pick.
    if (before.pickedById === null) {
      await tx.jobApplicationPick.create({
        data: { applicationId: id, pickedById: caller.id },
      });
    }
    return true;
  }

  /**
   * Picks the application for the caller (T-2473): set once. Picking one you already picked changes nothing; one
   * somebody else picked is 409 with their name. A pick writes one `job_application_picks` row (T-2481), which the
   * Audit Center lists as "Application picked".
   */
  async pick(caller: Caller, id: string): Promise<JobApplicationResponse> {
    await this.inScope(caller, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "job_applications" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.jobApplication.findUniqueOrThrow({
        where: { id },
        select: { pickedBy: { select: { id: true, name: true } } },
      });
      if (before.pickedBy?.id === caller.id) return;
      if (before.pickedBy) {
        throw new ConflictException(alreadyPickedMessage(before.pickedBy.name));
      }
      await tx.jobApplication.update({
        where: { id },
        data: { pickedById: caller.id, pickedAt: new Date() },
      });
      await tx.jobApplicationPick.create({
        data: { applicationId: id, pickedById: caller.id },
      });
    });
    return this.one(caller, id);
  }

  /** The calls logged on an application in scope (T-2472), newest first. */
  async callLog(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<JobApplicationCallChangePage> {
    await this.inScope(caller, id);
    const where = { applicationId: id };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.jobApplicationCallChange.findMany({
          where,
          select: {
            id: true,
            fromStatus: true,
            toStatus: true,
            note: true,
            createdAt: true,
            changedBy: { select: { id: true, name: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.jobApplicationCallChange.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: rows.flatMap((r) =>
        isApplicationCallStatus(r.toStatus)
          ? [
              {
                ...r,
                fromStatus:
                  r.fromStatus !== null && isApplicationCallStatus(r.fromStatus)
                    ? r.fromStatus
                    : null,
                toStatus: r.toStatus,
                createdAt: r.createdAt.toISOString(),
              },
            ]
          : [],
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private async one(
    caller: Caller,
    id: string,
  ): Promise<JobApplicationResponse> {
    const row = await this.prisma.jobApplication.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
    const [response] = await this.respondAll(caller, [row]);
    return response;
  }

  /** The rows as answered, with the job each was last aligned for: one extra read for the page (T-2510). */
  private async respondAll(
    caller: Caller,
    rows: Row[],
  ): Promise<JobApplicationResponse[]> {
    const [newest, custom] = await Promise.all([
      newestAlignments(this.prisma, caller, rows),
      this.customValuesOf(caller, rows),
    ]);
    return rows.map((row) =>
      respond(row, alignedJobOf(row, newest), custom.get(row.id) ?? {}),
    );
  }

  /**
   * The custom values each row shows (T-2511), by application id: the applicant's own answers, and once it is a candidate
   * the candidate's. A candidate is read through `candidateScope`: an application is in scope by its job, which does not
   * open a colleague's candidate, so such a row keeps the applicant's answers. One read per page, plus the hidden fields of
   * the role when a value is shown.
   */
  private async customValuesOf(
    caller: Caller,
    rows: Row[],
  ): Promise<Map<string, CustomValues>> {
    const ids = [...new Set(rows.flatMap((r) => r.candidate?.id ?? []))];
    const candidates =
      ids.length === 0
        ? []
        : await this.prisma.candidate.findMany({
            where: { AND: [{ id: { in: ids } }, candidateScope(caller)] },
            select: { id: true, customFields: true },
            take: ids.length,
          });
    const byCandidate = new Map(candidates.map((c) => [c.id, c.customFields]));
    const stored = rows.map((row) => ({
      id: row.id,
      values:
        (row.candidate && byCandidate.get(row.candidate.id)) ??
        row.customFields,
    }));
    const answered = stored.some(
      (r) => Object.keys(readCustomValues(r.values)).length > 0,
    );
    if (!answered) return new Map();
    const hidden = await hiddenFieldIds(
      this.prisma,
      caller.agencyId,
      caller.role,
      'CANDIDATE',
    );
    return new Map(
      stored.map((r) => [r.id, shownCustomValues(r.values, hidden)]),
    );
  }

  async list(
    caller: Caller,
    query: ListJobApplicationsQuery,
  ): Promise<JobApplicationPage> {
    const filters = this.baseFilters(caller, query);
    if (query.source)
      filters.push({ source: cleanApplicationSource(query.source) });
    const where: Prisma.JobApplicationWhereInput = { AND: filters };
    if (query.everyone) return this.listEveryone(caller, query, where);
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.jobApplication.findMany({
          where,
          select: SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.jobApplication.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: await this.respondAll(caller, rows),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The caller's own list (`own`) plus every other application of the agency as a limited row (T-2517, D-22517). The page is
   * read with the limited columns; only its rows in the caller's scope are then read in full, so nothing hidden is ever
   * loaded for the others. The agency-wide part does not go through `requirementScope`, so the role is checked here.
   */
  private async listEveryone(
    caller: Caller,
    query: ListJobApplicationsQuery,
    own: Prisma.JobApplicationWhereInput,
  ): Promise<JobApplicationPage> {
    const { page, pageSize } = query;
    if (!JOB_APPLICATION_READ_ROLES.some((r) => r === caller.role)) {
      return { items: [], total: 0, page, pageSize };
    }
    const others = limitedFilters(caller, query);
    const where: Prisma.JobApplicationWhereInput = others
      ? { OR: [own, others] }
      : own;
    const [found, total] = await this.prisma.$transaction(
      [
        this.prisma.jobApplication.findMany({
          where,
          select: LIMITED_SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.jobApplication.count({ where }),
      ],
      READ_TRANSACTION,
    );
    if (found.length === 0) return { items: [], total, page, pageSize };
    const rows = await this.prisma.jobApplication.findMany({
      where: {
        AND: [
          { id: { in: found.map((row) => row.id) } },
          { requirement: requirementScope(caller) },
        ],
      },
      select: SELECT,
      take: found.length,
    });
    const inScope = new Set(rows.map((row) => row.id));
    const outside = found.filter((row) => !inScope.has(row.id));
    const [full, newest] = await Promise.all([
      this.respondAll(caller, rows),
      newestAlignments(this.prisma, caller, outside),
    ]);
    const answered = new Map<string, JobApplicationPage['items'][number]>([
      ...full.map((row) => [row.id, row] as const),
      ...outside.map(
        (row) =>
          [row.id, respondLimited(row, alignedJobOf(row, newest))] as const,
      ),
    ]);
    return {
      items: found.flatMap((row) => answered.get(row.id) ?? []),
      total,
      page,
      pageSize,
    };
  }

  /** Records the first time staff open an application; later opens change nothing. */
  async markViewed(
    caller: Caller,
    id: string,
  ): Promise<JobApplicationResponse> {
    const scope: Prisma.JobApplicationWhereInput = {
      AND: [{ id }, { requirement: requirementScope(caller) }],
    };
    const found = await this.prisma.jobApplication.findFirst({
      where: scope,
      select: { id: true },
    });
    if (!found) throw new NotFoundException(APPLICATION_NOT_FOUND);
    await this.prisma.jobApplication.updateMany({
      where: { id, viewedAt: null },
      data: { viewedAt: new Date(), viewedById: caller.id },
    });
    return this.one(caller, id);
  }

  /** An application in the caller's scope, or 404. Only the roles that read applications get one. */
  private async inScope(caller: Caller, id: string): Promise<void> {
    if (!JOB_APPLICATION_READ_ROLES.some((r) => r === caller.role)) {
      throw new NotFoundException(APPLICATION_NOT_FOUND);
    }
    const found = await this.prisma.jobApplication.findFirst({
      where: { AND: [{ id }, { requirement: requirementScope(caller) }] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(APPLICATION_NOT_FOUND);
  }

  /**
   * Turns an application into a candidate owned by the caller (T-1712), like a lead conversion (D-031): the row is
   * locked and a second conversion is 409. The resume moves to the candidate, so the file is kept and counted once.
   * Source is Website (T-2084). Who and when stay on the application.
   *
   * A phone or email that already belongs to a candidate (T-2478, D-22475 line 10): when that candidate is active and
   * in the caller's write scope (`candidateWriteScope`, T-2483 amending D-22478) the application links to it instead of
   * adding a second row. A match the caller may only read is 409 like one outside the scope, before any write. Its
   * owner, vendor and source are never changed; the application's resume moves only when the candidate has none; no
   * `candidate.created` webhook goes out. A match outside the scope, an archived one, or a phone and email that belong
   * to two different candidates is 409 `CANDIDATE_DUPLICATE` with nothing written.
   *
   * With `putForward` (T-2095, D-2310) the same transaction also logs the Interested contact the caller confirmed
   * and puts the candidate forward on the application's job through `SubmissionsService.createScreened` with the
   * Interested gate on (D-2241), so the job's pre-screening, required fields and open-job checks all apply. Any
   * refusal there (a linked candidate already on the job is 409 `ALREADY_SUBMITTED`) undoes the conversion too. Its
   * `customFields` (T-2406, D-22406) go on a new candidate through `CandidatesService.create`, so the
   * required-at-submission fields can be filled in the same step; a linked candidate keeps its own values.
   *
   * T-2481: a linked candidate put forward first passes `blockReason` (409 with its sentence, nothing written); the
   * resume moves onto a linked candidate only inside `candidateWriteScope` (always true since T-2483, kept as a guard);
   * the optional profile the applicant typed
   * goes only to a new candidate.
   *
   * T-2511 (D-22511): the applicant's custom field answers fill the candidate's empty custom fields, new or linked
   * (`fillEmptyCustomValues`); a value already there, or typed in the put-forward step, stays.
   *
   * T-2510 (D-22510): without `putForward` the application's call status is copied to the candidate as a contact
   * (`copyCallStatus`), left out when `blockReason` refuses the linked candidate. With `putForward` the application
   * itself becomes Interested (`writeCallStatus`, with its call and pick log rows).
   */
  async convert(
    caller: Caller,
    id: string,
    putForward?: ConvertAndSubmitDto,
  ): Promise<JobApplicationResponse> {
    await this.inScope(caller, id);
    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "job_applications" WHERE "id" = ${id} FOR UPDATE`;
      const app = await tx.jobApplication.findUniqueOrThrow({
        where: { id },
        select: {
          code: true,
          name: true,
          phone: true,
          email: true,
          skills: true,
          note: true,
          source: true,
          experienceYears: true,
          location: true,
          qualification: true,
          industry: true,
          currentCompany: true,
          currentCtcPaise: true,
          customFields: true,
          candidateId: true,
          callStatus: true,
          callStatusAt: true,
          callStatusById: true,
          pickedById: true,
          resumeKey: true,
          resumeFileName: true,
          resumeMimeType: true,
          resumeSizeBytes: true,
          createdAt: true,
          requirementId: true,
          requirement: { select: { title: true } },
        },
      });
      if (app.candidateId) throw new ConflictException(ALREADY_CONVERTED);
      // The same person already on file and workable by the caller: attach to that candidate (T-2478, D-22475 line 10).
      // Write scope, not read scope (T-2483): the contact and put forward below write on the candidate, so a match the
      // caller may only read is 409 `CANDIDATE_DUPLICATE` here, before anything is written.
      const existingId = await this.candidates.linkableDuplicate(
        caller.agencyId,
        app.phone,
        app.email,
        candidateWriteScope(caller),
        tx,
      );
      // A linked candidate is approached under the re-engagement rules (T-2481, D-184, D-185): the same refusal as
      // logging a contact on them (do not contact, cool-down, retries, a partner agency's candidate, a live pipeline),
      // checked under the same candidate row lock before anything is written. A new candidate has nothing to check.
      // A plain link whose application already has a call status asks the same question before copying it (T-2510): a
      // refusal there only leaves the contact out, so a do not contact is never written over and the link still works.
      let contactBlocked = false;
      if (existingId && (putForward || app.callStatus)) {
        await tx.$executeRaw`SELECT 1 FROM "candidates" WHERE "id" = ${existingId} FOR UPDATE`;
        const reason = await blockReason(
          tx,
          existingId,
          new Date(),
          putForward
            ? { callerId: caller.id, outcome: 'INTERESTED' }
            : { callerId: app.callStatusById, outcome: app.callStatus },
        );
        if (reason && putForward) throw new ConflictException(reason);
        contactBlocked = reason !== null;
      }
      const candidate = existingId
        ? { id: existingId }
        : await this.candidates.create(
            caller,
            putForward?.customFields
              ? {
                  ...candidateFromApplication(app),
                  customFields: putForward.customFields,
                }
              : candidateFromApplication(app),
            tx,
          );
      // The applicant's answers fill the custom fields that are still empty (T-2511, D-22511), before the put forward
      // checks the required ones: on a new candidate every field the caller did not send in this step (one sent blank
      // stays blank), on a linked one inside the write scope.
      const typed = existingId ? {} : (putForward?.customFields ?? {});
      await fillEmptyCustomValues(
        tx,
        candidate.id,
        existingId ? candidateWriteScope(caller) : {},
        Object.fromEntries(
          Object.entries(readCustomValues(app.customFields)).filter(
            ([fieldId]) => !(fieldId in typed),
          ),
        ),
        caller,
      );
      // The file moves only to a candidate without one: a linked candidate keeps its own resume (a new one has none).
      // Writing a file onto a linked candidate is an edit, so it also needs the caller's write scope (T-2481); a
      // candidate the caller may only read keeps its record and the application keeps the file.
      let moveResume = false;
      if (app.resumeKey) {
        const empty = { id: candidate.id, resumeKey: null };
        const { count } = await tx.candidate.updateMany({
          where: existingId
            ? { AND: [empty, candidateWriteScope(caller)] }
            : empty,
          data: {
            resumeKey: app.resumeKey,
            resumeFileName: app.resumeFileName,
            resumeMimeType: app.resumeMimeType,
            resumeSizeBytes: app.resumeSizeBytes,
            resumeUploadedAt: app.createdAt,
          },
        });
        moveResume = count > 0;
      }
      await tx.jobApplication.update({
        where: { id },
        data: {
          candidateId: candidate.id,
          convertedAt: new Date(),
          convertedById: caller.id,
          ...(moveResume && {
            resumeKey: null,
            resumeFileName: null,
            resumeMimeType: null,
            resumeSizeBytes: null,
          }),
        },
      });
      if (putForward) {
        const reference = applicationReference(app.code);
        const target = await this.putForwardTarget(
          tx,
          caller,
          app,
          putForward.requirementId,
        );
        if (target.id !== app.requirementId) {
          await tx.jobApplication.update({
            where: { id },
            data: { alignedRequirementId: target.id },
          });
        }
        const note = interestedNote(target.title, reference);
        await tx.candidateContact.create({
          data: {
            candidateId: candidate.id,
            contactedById: caller.id,
            channel: putForward.channel,
            outcome: 'INTERESTED',
            note,
          },
        });
        // The confirmed interest is the application's call status too (T-2510): the contact above is its one contact.
        await this.writeCallStatus(tx, caller, id, app, {
          status: 'INTERESTED',
          note,
        });
        await this.submissions.createScreened(
          caller,
          {
            candidateId: candidate.id,
            requirementId: target.id,
            answers: putForward.answers,
            clientFieldAnswers: putForward.clientFieldAnswers,
          },
          {
            db: tx,
            requireInterested: true,
            // The client form is asked here as in Add to requirement (T-2519), so no put forward skips it.
            askClientFields: true,
            note: `Put forward from application ${reference}.`,
          },
        );
      } else if (!contactBlocked) {
        await this.copyCallStatus(tx, caller, id, candidate.id, app);
      }
      return { candidateId: candidate.id, created: !existingId };
    });
    // After the commit (T-989): a failed queue never undoes the conversion. A linked candidate is not new.
    if (outcome.created) {
      await this.webhooks.emit(
        'candidate.created',
        { candidateId: outcome.candidateId },
        caller.agencyId,
      );
    }
    return this.one(caller, id);
  }

  /**
   * Copies the call status an application had before it became a candidate into the candidate's contact log (T-2510,
   * D-22510), so Candidates and the Interested gate know it: credited to whoever logged the call, at the time of the
   * call, with that call's note. Nothing for an application nobody called.
   */
  private async copyCallStatus(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    candidateId: string,
    app: {
      callStatus: ContactOutcome | null;
      callStatusAt: Date | null;
      callStatusById: string | null;
    },
  ): Promise<void> {
    const { callStatus: status, callStatusAt, callStatusById } = app;
    // The CHECK keeps the three together and the status to the four; the guard narrows the types.
    if (!status || !isApplicationCallStatus(status)) return;
    if (!callStatusAt || !callStatusById) return;
    const call = await tx.jobApplicationCallChange.findFirst({
      where: { applicationId: id, toStatus: status },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { note: true },
    });
    await recordCallOutcome(tx, {
      candidateId,
      agencyId: caller.agencyId,
      status,
      contactedById: callStatusById,
      note: call?.note ?? null,
      at: callStatusAt,
    });
  }

  /**
   * The job a one-step conversion puts the applicant forward to (T-2473): the one applied for, or another job in the
   * caller's scope (404 otherwise), which the application then keeps as "Aligned for". `createScreened` runs the
   * job's own open and screening checks on either.
   */
  private async putForwardTarget(
    tx: Prisma.TransactionClient,
    caller: Caller,
    app: { requirementId: string; requirement: { title: string } },
    requirementId: string | undefined,
  ): Promise<{ id: string; title: string }> {
    if (!requirementId || requirementId === app.requirementId) {
      return { id: app.requirementId, title: app.requirement.title };
    }
    const target = await tx.requirement.findFirst({
      where: { AND: [{ id: requirementId }, requirementScope(caller)] },
      select: { id: true, title: true },
    });
    if (!target) throw new NotFoundException(REQUIREMENT_NOT_FOUND);
    return target;
  }

  /** The resume sent with an application in scope, opened for streaming (T-1712). */
  async downloadResume(caller: Caller, id: string): Promise<StoredFile> {
    await this.inScope(caller, id);
    const app = await this.prisma.jobApplication.findUniqueOrThrow({
      where: { id },
      select: { resumeKey: true, resumeFileName: true, resumeMimeType: true },
    });
    const { resumeKey, resumeFileName, resumeMimeType } = app;
    if (!resumeKey || !resumeFileName || !resumeMimeType) {
      throw new NotFoundException(NO_APPLICATION_RESUME);
    }
    if (!isResumeMimeType(resumeMimeType)) {
      this.logger.error(`Application ${id} has an unknown resume type.`);
      throw new InternalServerErrorException(
        'The resume could not be opened. Please try again later.',
      );
    }
    const file = await this.storage.read(resumeKey);
    if (!file) {
      this.logger.error(`Resume file missing for application ${id}.`);
      throw new NotFoundException(NO_APPLICATION_RESUME);
    }
    // An applicant's resume is personal data like a candidate's (T-2154, D-22154b).
    try {
      await recordSensitiveRead(this.prisma, caller.id, 'APPLICATION_RESUME', {
        jobApplicationId: id,
      });
    } catch (error) {
      // The file is open but never handed out: close it so the handle is not left until garbage collection.
      file.stream.destroy();
      throw error;
    }
    return {
      stream: file.stream,
      fileName: resumeFileName,
      mimeType: resumeMimeType,
      sizeBytes: file.size,
    };
  }
}
