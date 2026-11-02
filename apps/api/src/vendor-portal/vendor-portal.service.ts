import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MANAGEMENT_ROLES } from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import { CandidatesService } from '../candidates/candidates.service.js';
import type { CandidateResumeResponse } from '../candidates/dto/candidate-resume.response.js';
import type { CreateCandidateDto } from '../candidates/dto/create-candidate.dto.js';
import { normalizePhone } from '../candidates/phone.js';
import {
  isResumeMimeType,
  type UploadedResume,
} from '../candidates/resume-file.js';
import { vendorCandidateScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SubmissionsService } from '../submissions/submissions.service.js';
import { visibleTo } from './vendor-portal-requirements.service.js';
import type { ListVendorSubmissionsQuery } from './dto/list-vendor-submissions.query.js';
import type { SubmitCandidateDto } from './dto/submit-candidate.dto.js';
import type {
  VendorSubmissionPage,
  VendorSubmissionResponse,
} from './dto/vendor-submission.response.js';

const NOT_FOUND = 'This submission was not found.';

/**
 * What a vendor is told when the phone or email is already a candidate. One sentence for both
 * fields, so the answer does not say which matched, and it names no record, owner or vendor
 * (D-025 accepts that a duplicate reveals that *some* candidate has that number).
 */
export const ALREADY_IN_DATABASE =
  'We already have this candidate, so it cannot be submitted again.';

/**
 * What a vendor is told when the staff member who manages it is archived or no longer an Owner or
 * Manager (T-711). It says nothing about who or why: staff data never reaches the portal.
 */
export const SUBMISSIONS_UNAVAILABLE =
  'Submissions are not available right now. Please contact First Attempt.';

/**
 * What a vendor is told when the chosen requirement is not one it may submit against: not shared
 * with it, closed, on hold, archived, unknown, or no longer open to its manager. One sentence for
 * all of them, so an id never reveals another vendor's job or a job's state (D-051).
 */
export const REQUIREMENT_UNAVAILABLE =
  'Choose one of your assigned requirements.';

/** The fields of `VendorSubmissionResponse`: nothing about staff, clients, requirements or other vendors. */
const SUBMISSION_SELECT = {
  id: true,
  name: true,
  phone: true,
  email: true,
  currentLocation: true,
  experienceMonths: true,
  currentCtcPaise: true,
  expectedCtcPaise: true,
  noticePeriodDays: true,
  resumeFileName: true,
  resumeMimeType: true,
  resumeSizeBytes: true,
  resumeUploadedAt: true,
  vendorRemark: true,
  // Only the stage of the most recently changed submission, never its job or client.
  submissions: {
    where: { archivedAt: null },
    select: {
      stage: true,
      rejectionReason: { select: { label: true, vendorFeedback: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 1,
  },
  createdAt: true,
} satisfies Prisma.CandidateSelect;

type SubmissionRow = Prisma.CandidateGetPayload<{
  select: typeof SUBMISSION_SELECT;
}>;

function toResponse(row: SubmissionRow): VendorSubmissionResponse {
  const {
    resumeFileName,
    resumeMimeType,
    resumeSizeBytes,
    resumeUploadedAt,
    vendorRemark,
    submissions,
    createdAt,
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
    resume,
    stage: submissions[0]?.stage ?? null,
    rejection: submissions[0]?.rejectionReason ?? null,
    remark: vendorRemark,
    submittedAt: createdAt.toISOString(),
  };
}

/**
 * The vendor portal's submissions (T-701, D-040). Every query is limited to the signed-in vendor
 * (`vendorCandidateScope(vendor.id)`, non-archived); a candidate of another vendor, or one staff
 * added, is a 404, exactly like one that does not exist. A new candidate is created through
 * `CandidatesService.create` (the duplicate check stays in one place), owned by the vendor's
 * staff owner and tagged with the vendor and the consent time. With a `requirementId` (T-708,
 * D-090) the candidate also enters that requirement's pipeline, in the same transaction.
 */
@Injectable()
export class VendorPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly candidates: CandidatesService,
    private readonly submissions: SubmissionsService,
  ) {}

  /** The vendor's own submissions, newest first. */
  async list(
    vendor: VendorSession,
    query: ListVendorSubmissionsQuery,
  ): Promise<VendorSubmissionPage> {
    const filters: Prisma.CandidateWhereInput[] = [
      vendorCandidateScope(vendor.id),
      { archivedAt: null },
    ];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const match: Prisma.CandidateWhereInput[] = [
        { name: contains },
        { email: contains },
      ];
      const digits = normalizePhone(query.q) ?? query.q.replace(/\D/g, '');
      if (digits.length >= 3 && /^[\d\s()+.-]+$/.test(query.q)) {
        match.push({ phone: { contains: digits } });
      }
      filters.push({ OR: match });
    }
    const where: Prisma.CandidateWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidate.findMany({
        where,
        select: SUBMISSION_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidate.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Adds a candidate for the vendor. A taken phone or email is a 409 and an unusable requirement a
   * 400, each with a vendor-safe sentence. The candidate and its pipeline entry are one transaction:
   * a refused requirement leaves no candidate behind.
   */
  async submit(
    vendor: VendorSession,
    dto: SubmitCandidateDto,
  ): Promise<VendorSubmissionResponse> {
    const { consent: _consent, requirementId, ...fields } = dto;
    // The owner is read fresh: a candidate must never be created under someone who left or was
    // demoted, because only the Owner could see it (D-041). Archive and demotion are refused while
    // the person owns a vendor (T-711), so this is the backstop for data that predates that rule.
    const owner = await this.prisma.user.findFirst({
      where: {
        id: vendor.ownerId,
        archivedAt: null,
        role: { in: [...MANAGEMENT_ROLES] },
      },
      select: { id: true, role: true },
    });
    if (!owner) throw new ConflictException(SUBMISSIONS_UNAVAILABLE);
    const candidate: CreateCandidateDto = fields;
    const created = await this.prisma.$transaction(async (tx) => {
      if (requirementId) {
        const shared = await tx.requirement.findFirst({
          where: { AND: [{ id: requirementId }, visibleTo(vendor.id)] },
          select: { id: true },
        });
        if (!shared) throw new BadRequestException(REQUIREMENT_UNAVAILABLE);
      }
      // Each refusal is translated where it can come from and nowhere else, so an unrelated 400 or
      // 409 from the other call is never rewritten into the wrong vendor-safe sentence.
      let saved: { id: string };
      try {
        saved = await this.candidates.create(owner, candidate, tx, {
          vendorId: vendor.id,
          vendorConsentAt: new Date(),
        });
      } catch (error) {
        if (error instanceof ConflictException) {
          throw new ConflictException(ALREADY_IN_DATABASE);
        }
        throw error;
      }
      // The vendor's manager (or the Owner) is the submission's owner, so it shows on their
      // pipeline; the stage log says where it came from. `SubmissionsService` re-checks that the
      // job is open, its client active and in the manager's scope (any such refusal is a 400).
      if (requirementId) {
        try {
          await this.submissions.create(
            owner,
            { candidateId: saved.id, requirementId },
            tx,
            `Submitted by vendor ${vendor.name}.`,
          );
        } catch (error) {
          if (error instanceof BadRequestException) {
            throw new BadRequestException(REQUIREMENT_UNAVAILABLE);
          }
          throw error;
        }
      }
      return saved;
    });
    return this.findOwn(vendor, created.id);
  }

  /**
   * Stores the resume of one of the vendor's own submissions (T-301 checks: PDF/DOC/DOCX by
   * extension and magic bytes, 2 MB). 404 for anyone else's candidate.
   */
  async uploadResume(
    vendor: VendorSession,
    id: string,
    file: UploadedResume | undefined,
  ): Promise<CandidateResumeResponse> {
    await this.findOwn(vendor, id);
    return this.candidates.storeResume(id, file);
  }

  /** One of the vendor's own non-archived submissions, or 404. */
  private async findOwn(
    vendor: VendorSession,
    id: string,
  ): Promise<VendorSubmissionResponse> {
    const row = await this.prisma.candidate.findFirst({
      where: {
        AND: [{ id }, vendorCandidateScope(vendor.id), { archivedAt: null }],
      },
      select: SUBMISSION_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }
}
