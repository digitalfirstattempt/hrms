import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CLIENT_ONBOARDING_MAX_DOCUMENTS,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  clientOnboardingCode,
  type ClientOnboardingDocumentKind,
} from '@fa/shared';
import { storedFileName } from '../candidates/resume-file.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PublicOnboardingDocumentResponse,
  PublicOnboardingLinkResponse,
  PublicOnboardingReceiptResponse,
} from './dto/onboarding.response.js';
import type { SubmitOnboardingDto } from './dto/submit-onboarding.dto.js';
import { LINK_NOT_AVAILABLE, hashOnboardingToken } from './onboarding-token.js';
import { LimitsService } from '../limits/limits.service.js';

const ALREADY_SENT = 'Your company details were already sent.';
const SEND_DETAILS_FIRST = 'Send your company details before the documents.';
const TOO_MANY_DOCUMENTS = `You can send at most ${CLIENT_ONBOARDING_MAX_DOCUMENTS} documents.`;
const NO_FILE = 'Choose a document to upload.';
const EMPTY_FILE = 'The document is empty.';
const WRONG_TYPE = 'The document must be a PDF, JPG or PNG file.';

type OpenLink = {
  id: string;
  createdBy: { agency: { name: string } };
  companyHint: string | null;
  expiresAt: Date;
  submission: { id: string; status: string; code: number } | null;
};

/**
 * What a client does through an onboarding link (T-830, F-097, D-324). No session: the secret
 * token is the whole credential, and it opens one thing, its own submission form. Everything
 * answers with the same 404 when the link is unknown, malformed, expired, revoked or its
 * submission is decided, and nothing here reads any client, candidate or staff record. A
 * response holds only what the client typed or the greeting staff wrote.
 */
@Injectable()
export class OnboardingPublicService {
  private readonly logger = new Logger(OnboardingPublicService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  async link(
    token: string,
    now = new Date(),
  ): Promise<PublicOnboardingLinkResponse> {
    const link = await this.open(token, now);
    const documentCount = link.submission
      ? await this.prisma.clientOnboardingDocument.count({
          where: { submissionId: link.submission.id },
        })
      : 0;
    return {
      agencyName: link.createdBy.agency.name,
      companyHint: link.companyHint,
      expiresAt: link.expiresAt.toISOString(),
      submitted: link.submission !== null,
      documentCount,
      maxDocuments: CLIENT_ONBOARDING_MAX_DOCUMENTS,
    };
  }

  async submit(
    token: string,
    dto: SubmitOnboardingDto,
    now = new Date(),
  ): Promise<PublicOnboardingReceiptResponse> {
    const { id: inviteId } = await this.open(token, now);
    try {
      const code = await this.prisma.$transaction(async (tx) => {
        // The row lock the revoke takes, so a revoke and this submit never both win.
        await tx.$queryRaw`SELECT "id" FROM "client_onboarding_invites" WHERE "id" = ${inviteId} FOR UPDATE`;
        const fresh = await tx.clientOnboardingInvite.findUnique({
          where: { id: inviteId },
          select: {
            revokedAt: true,
            expiresAt: true,
            submission: { select: { id: true } },
          },
        });
        if (!fresh || fresh.revokedAt || fresh.expiresAt <= now) {
          throw new NotFoundException(LINK_NOT_AVAILABLE);
        }
        if (fresh.submission) throw new ConflictException(ALREADY_SENT);
        const created = await tx.clientOnboardingSubmission.create({
          data: {
            inviteId,
            companyName: dto.companyName,
            industry: dto.industry ?? null,
            gstin: dto.gstin ?? null,
            address: dto.address ?? null,
            city: dto.city ?? null,
            state: dto.state ?? null,
            contacts: {
              create: dto.contacts.map((c, i) => ({
                name: c.name,
                designation: c.designation ?? null,
                email: c.email ?? null,
                phone: c.phone ?? null,
                isPrimary: i === 0,
              })),
            },
          },
          select: { code: true },
        });
        return created.code;
      });
      return { reference: clientOnboardingCode(code) };
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ALREADY_SENT);
      throw error;
    }
  }

  async upload(
    token: string,
    kind: ClientOnboardingDocumentKind,
    file: UploadedDocument | undefined,
    now = new Date(),
  ): Promise<PublicOnboardingDocumentResponse> {
    const link = await this.open(token, now);
    if (!link.submission) throw new ConflictException(SEND_DETAILS_FIRST);
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > EMPLOYEE_DOCUMENT_MAX_BYTES) {
      throw new BadRequestException(DOCUMENT_TOO_LARGE);
    }
    const type = documentType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);

    const submissionId = link.submission.id;
    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    const fileName = storedFileName(
      file.originalname,
      type.extension,
      'document',
    );
    try {
      await this.prisma.$transaction(async (tx) => {
        // The invite first (the lock a revoke takes, as submit() does), then the submission.
        await tx.$queryRaw`SELECT "id" FROM "client_onboarding_invites" WHERE "id" = ${link.id} FOR UPDATE`;
        const fresh = await tx.clientOnboardingInvite.findUnique({
          where: { id: link.id },
          select: {
            revokedAt: true,
            expiresAt: true,
            createdBy: { select: { agencyId: true } },
          },
        });
        if (!fresh || fresh.revokedAt || fresh.expiresAt <= now) {
          throw new NotFoundException(LINK_NOT_AVAILABLE);
        }
        // Lock the submission so the count and the insert cannot both pass at the limit.
        await tx.$queryRaw`SELECT "id" FROM "client_onboarding_submissions" WHERE "id" = ${submissionId} FOR UPDATE`;
        const current = await tx.clientOnboardingSubmission.findUniqueOrThrow({
          where: { id: submissionId },
          select: { status: true },
        });
        if (current.status !== 'PENDING') {
          throw new NotFoundException(LINK_NOT_AVAILABLE);
        }
        const count = await tx.clientOnboardingDocument.count({
          where: { submissionId },
        });
        if (count >= CLIENT_ONBOARDING_MAX_DOCUMENTS) {
          throw new BadRequestException(TOO_MANY_DOCUMENTS);
        }
        // The link carries no session: its agency is the one of the staff member who made it.
        await this.limits.assertWithin(
          tx,
          fresh.createdBy.agencyId,
          'STORAGE_BYTES',
          file.size,
        );
        await tx.clientOnboardingDocument.create({
          data: {
            submissionId,
            kind,
            key,
            fileName,
            mimeType: type.mimeType,
            sizeBytes: file.size,
          },
        });
      });
    } catch (error) {
      // No row points at the file, so it would be an orphan.
      await this.removeQuietly(key);
      throw error;
    }
    return { kind, fileName, sizeBytes: file.size };
  }

  /** The link behind a token while it is open, or the one 404 for every other case. */
  private async open(token: string, now: Date): Promise<OpenLink> {
    const row = await this.prisma.clientOnboardingInvite.findUnique({
      where: { tokenHash: hashOnboardingToken(token) },
      select: {
        id: true,
        createdBy: { select: { agency: { select: { name: true } } } },
        companyHint: true,
        expiresAt: true,
        revokedAt: true,
        submission: { select: { id: true, status: true, code: true } },
      },
    });
    if (
      !row ||
      row.revokedAt ||
      row.expiresAt <= now ||
      (row.submission && row.submission.status !== 'PENDING')
    ) {
      throw new NotFoundException(LINK_NOT_AVAILABLE);
    }
    return row;
  }

  /** Best effort: a failed cleanup must never hide the error that caused it. */
  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete onboarding file ${key}: ${(error as Error).message}`,
      );
    }
  }
}
