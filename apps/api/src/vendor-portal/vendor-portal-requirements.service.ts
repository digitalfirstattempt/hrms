import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CANDIDATE_FIELDS_MAX,
  CLIENT_CUSTOM_FIELDS_MAX,
  MAX_PRESCREEN_QUESTIONS,
} from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import { isResumeMimeType } from '../candidates/resume-file.js';
import { CLIENT_CUSTOM_FIELD_ORDER } from '../clients/client-custom-field-select.js';
import { FileStorageService } from '../common/file-storage.service.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { pageArgs } from '../common/pagination.query.js';
import { indiaDay } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { slabsOf } from '../requirements/requirement-payout-terms.service.js';
import { clientNameOf } from '../common/client-name.js';
import { maskedClientFields } from '../submissions/client-field-answers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type { RespondToRequirementDto } from './dto/respond-to-requirement.dto.js';
import type {
  ListPortalRequirementsQuery,
  PortalJobResponse,
  PortalJobPayoutTermResponse,
  PortalRequiredCustomField,
  PortalRequirementPage,
  PortalRequirementResponse,
} from './dto/portal-requirement.response.js';
import { paymentDaysOn, paymentDaysVersions } from './vendor-payment-days.js';
import {
  JD_ZIP_FILE_NAME,
  JD_ZIP_MAX,
  jdFileName,
  jdText,
  jdZip,
} from './jd-file.js';

const NOT_FOUND = 'This requirement was not found.';
const NO_JD_FILE = 'This requirement has no JD file.';
const NONE_SHARED = 'No requirements have been shared with you yet.';
export const TOO_MANY_FOR_ZIP = `You have more than ${JD_ZIP_MAX} available requirements. Download them one at a time.`;

/**
 * The job fields of `PortalRequirementResponse`: nothing about the fee, staff or other vendors. The client's
 * name is read only to pass on when the requirement says to show it (`clientNameOf`, T-2054, D-2151).
 */
const JD_SELECT = {
  id: true,
  title: true,
  location: true,
  salaryMinPaise: true,
  salaryMaxPaise: true,
  salaryBasis: true,
  description: true,
  showClientName: true,
  client: { select: { name: true, requiredSubmissionFields: true } },
} satisfies Prisma.RequirementSelect;

type JdRow = Prisma.RequirementGetPayload<{ select: typeof JD_SELECT }>;

/** The job as a vendor may see it: the client's name only when the requirement shows it, else null. */
export function portalJob({ showClientName, client, ...job }: JdRow) {
  return {
    ...job,
    clientName: clientNameOf({ showClientName, client }),
    // The extra candidate fields the client needs (T-2316); the field names only, never anything else of the client.
    requiredSubmissionFields: client.requiredSubmissionFields,
  };
}

/** `JD_SELECT`, the questions and this vendor's own answer: the fields of `PortalRequirementResponse` (`myResponse` is mapped from `vendorResponses`). */
const requirementSelect = (vendorId: string) =>
  ({
    ...JD_SELECT,
    // The client's own live questions (T-2457a, D-22502): here and not in `JD_SELECT`, which the JD zip shares.
    client: {
      select: {
        ...JD_SELECT.client.select,
        submissionCustomFields: {
          where: { archivedAt: null },
          select: {
            id: true,
            label: true,
            type: true,
            options: true,
            required: true,
          },
          orderBy: CLIENT_CUSTOM_FIELD_ORDER,
          take: CLIENT_CUSTOM_FIELDS_MAX,
        },
      },
    },
    // The JD file's details, never its storage key (T-2151b, D-22151b).
    jdFileName: true,
    jdFileMimeType: true,
    jdFileSizeBytes: true,
    // Read only to decide whether the agency's required custom fields apply (T-2406); never sent.
    publishedToVendors: true,
    // Only this vendor's row: the where is the scope, never another vendor's answer (T-879, D-259).
    vendorResponses: {
      where: { vendorId },
      select: { response: true, note: true, respondedAt: true },
      take: 1,
    },
    // Live questions only, without the answer key (`knockout`, `expectedYes`, `minNumber`, `score`, D-181).
    prescreenQuestions: {
      where: { archivedAt: null },
      select: { id: true, text: true, type: true, mandatory: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_PRESCREEN_QUESTIONS,
    },
  }) satisfies Prisma.RequirementSelect;

type PortalRow = Prisma.RequirementGetPayload<{
  select: ReturnType<typeof requirementSelect>;
}>;

/**
 * The agency's live required-at-submission fields as a vendor fills them (T-2406, D-22406): the shape of
 * `PortalRequiredCustomField`, nothing else of the field's settings.
 */
const REQUIRED_FIELD_SELECT = {
  id: true,
  label: true,
  type: true,
  options: true,
  hint: true,
} satisfies Prisma.CustomFieldSelect;

function toResponse(
  {
    vendorResponses,
    prescreenQuestions,
    jdFileName,
    jdFileMimeType,
    jdFileSizeBytes,
    publishedToVendors,
    ...job
  }: PortalRow,
  requiredFields: PortalRequiredCustomField[],
): PortalRequirementResponse {
  return {
    ...portalJob(job),
    // A published job skips the agency's required fields (D-945), so the vendor is asked for none there.
    requiredCustomFields: publishedToVendors ? [] : requiredFields,
    // Asked on a published job too: the put-forward checks them there as well (D-22502). A question that names a
    // confidential client reads "Confidential Client" instead.
    clientFields: job.showClientName
      ? job.client.submissionCustomFields
      : maskedClientFields(job.client.submissionCustomFields, job.client.name),
    jdFile:
      jdFileName && jdFileMimeType && jdFileSizeBytes
        ? {
            fileName: jdFileName,
            mimeType: jdFileMimeType,
            sizeBytes: jdFileSizeBytes,
          }
        : null,
    prescreenQuestions,
    myResponse: vendorResponses[0] ?? null,
  };
}

export type JdDownload = { fileName: string; content: Buffer };

/**
 * The requirements shared with the signed-in vendor, for the portal (T-705, D-051). Every query is
 * limited by `visibleTo` (through `VendorVisibilityService.visibleWhere`, D-360); one that is not shared with this vendor, is
 * closed or archived, or does not exist is the same 404, so no id reveals another vendor's job.
 */
@Injectable()
export class VendorPortalRequirementsService {
  private readonly logger = new Logger(VendorPortalRequirementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VendorVisibilityService,
    private readonly storage: FileStorageService,
  ) {}

  async list(
    vendor: VendorSession,
    query: ListPortalRequirementsQuery,
  ): Promise<PortalRequirementPage> {
    const filters: Prisma.RequirementWhereInput[] = [
      await this.visibility.visibleWhere(vendor),
    ];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ OR: [{ title: contains }, { location: contains }] });
    }
    const where: Prisma.RequirementWhereInput = { AND: filters };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.requirement.findMany({
        where,
        select: requirementSelect(vendor.id),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirement.count({ where }),
    ]);
    const required = await this.requiredFields(vendor);
    return {
      items: items.map((row) => toResponse(row, required)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async findOne(
    vendor: VendorSession,
    id: string,
  ): Promise<PortalRequirementResponse> {
    const row = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, await this.visibility.visibleWhere(vendor)] },
      select: requirementSelect(vendor.id),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row, await this.requiredFields(vendor));
  }

  /** The vendor's agency's live required-at-submission fields, oldest first (T-2406, D-22406). */
  private requiredFields(
    vendor: VendorSession,
  ): Promise<PortalRequiredCustomField[]> {
    return this.prisma.customField.findMany({
      where: {
        agencyId: vendor.agencyId,
        entity: 'CANDIDATE',
        archivedAt: null,
        requiredAtSubmission: true,
      },
      select: REQUIRED_FIELD_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: CANDIDATE_FIELDS_MAX,
    });
  }

  /**
   * The payout term the Manager set for this vendor on a job shared with it (T-1791, Excel FLOW-015). Only
   * this vendor's own row, through the same visibility rule as the job; no staff, client or other vendor
   * field is read. 404 when the job is not visible; `term: null` when it is and no term is set (T-2412), so the
   * vendor's default terms apply. The vendor's own payment days in force today come with or without a term (T-2561,
   * D-22561), by the rule of its Lineups; the replacement days stay with the term (D-22523 line 10).
   */
  async payoutTerm(
    vendor: VendorSession,
    id: string,
    now: Date = new Date(),
  ): Promise<PortalJobPayoutTermResponse> {
    const job = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, await this.visibility.visibleWhere(vendor)] },
      select: { id: true, replacementDays: true },
    });
    if (!job) throw new NotFoundException(NOT_FOUND);
    const term = await this.prisma.requirementPayoutTerm.findFirst({
      where: { requirementId: id, vendorId: vendor.id },
      select: {
        kind: true,
        amountPaise: true,
        basisPoints: true,
        slabs: true,
        updatedAt: true,
      },
    });
    const [versions, standard] = await Promise.all([
      paymentDaysVersions(this.prisma, vendor.id),
      this.prisma.vendor.findUniqueOrThrow({
        where: { id: vendor.id },
        select: { payoutDays: true },
      }),
    ]);
    const paymentDays = paymentDaysOn(
      versions,
      standard.payoutDays,
      indiaDay(now),
    );
    if (!term) return { term: null, paymentDays };
    return {
      paymentDays,
      term: {
        kind: term.kind,
        amountPaise: term.amountPaise,
        basisPoints: term.basisPoints,
        slabs: slabsOf(term.slabs),
        replacementDays: job.replacementDays,
        updatedAt: term.updatedAt.toISOString(),
      },
    };
  }

  /**
   * Records the vendor's answer to a job it can see (T-879, D-258): accept, interested or decline,
   * changed in place. The job must pass `visibleTo`; otherwise 404, like a read. Never blocks a submit.
   */
  async respond(
    vendor: VendorSession,
    id: string,
    dto: RespondToRequirementDto,
  ): Promise<PortalJobResponse> {
    const job = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, await this.visibility.visibleWhere(vendor)] },
      select: { id: true },
    });
    if (!job) throw new NotFoundException(NOT_FOUND);
    const data = {
      response: dto.response,
      note: dto.note ?? null,
      respondedAt: new Date(),
    };
    return this.prisma.vendorJobResponse.upsert({
      where: {
        vendorId_requirementId: { vendorId: vendor.id, requirementId: id },
      },
      create: { vendorId: vendor.id, requirementId: id, ...data },
      update: data,
      select: { response: true, note: true, respondedAt: true },
    });
  }

  /** The job description as a UTF-8 text file (`jdText`). */
  async jd(vendor: VendorSession, id: string): Promise<JdDownload> {
    const row = await this.findOne(vendor, id);
    return {
      fileName: jdFileName(row.title),
      content: Buffer.from(jdText(row), 'utf8'),
    };
  }

  /**
   * The JD file staff attached to a job shared with this vendor (T-2151b, D-22151b), opened for streaming. The job must
   * pass `visibleTo` like every portal read; a job not shared, closed, archived or without a file is 404.
   */
  async jdFile(vendor: VendorSession, id: string): Promise<StoredFile> {
    const row = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, await this.visibility.visibleWhere(vendor)] },
      select: { jdFileKey: true, jdFileName: true, jdFileMimeType: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const { jdFileKey, jdFileName, jdFileMimeType } = row;
    if (!jdFileKey || !jdFileName || !jdFileMimeType) {
      throw new NotFoundException(NO_JD_FILE);
    }
    if (!isResumeMimeType(jdFileMimeType)) {
      throw new Error(`Requirement ${id} has an unknown JD file type.`);
    }
    const file = await this.storage.read(jdFileKey);
    if (!file) {
      this.logger.error(`JD file missing for requirement ${id}.`);
      throw new NotFoundException(NO_JD_FILE);
    }
    return {
      stream: file.stream,
      fileName: jdFileName,
      mimeType: jdFileMimeType,
      sizeBytes: file.size,
    };
  }

  /**
   * Every open requirement shared with the vendor as one zip, a text file per job (T-708). Only the
   * portal fields go in; the client's name only when the job shows it (D-2151). 404 when nothing is
   * shared, 400 when more than `JD_ZIP_MAX` are.
   */
  async jdZip(vendor: VendorSession): Promise<JdDownload> {
    const rows = await this.prisma.requirement.findMany({
      where: await this.visibility.visibleWhere(vendor),
      select: JD_SELECT,
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      take: JD_ZIP_MAX + 1,
    });
    if (rows.length === 0) throw new NotFoundException(NONE_SHARED);
    if (rows.length > JD_ZIP_MAX)
      throw new BadRequestException(TOO_MANY_FOR_ZIP);
    return {
      fileName: JD_ZIP_FILE_NAME,
      content: jdZip(rows.map(portalJob)),
    };
  }
}
