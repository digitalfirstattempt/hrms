import type { ReadStream } from 'node:fs';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { candidateScope } from '../common/data-scope.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CandidateResumeResponse } from './dto/candidate-resume.response.js';
import {
  isResumeMimeType,
  RESUME_MAX_BYTES,
  resumeType,
  storedFileName,
  type ResumeMimeType,
  type UploadedResume,
} from './resume-file.js';
import { RESUME_TOO_LARGE } from './resume-upload.interceptor.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

const NOT_FOUND = 'This candidate was not found.';
const NO_RESUME = 'This candidate has no resume yet.';
const NO_FILE = 'Choose a resume file to upload.';
const EMPTY_FILE = 'The resume file is empty.';
const WRONG_TYPE = 'The resume must be a PDF, DOC or DOCX file.';

export type ResumeDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: ResumeMimeType;
  sizeBytes: number;
};

/**
 * Candidates (T-301; the candidate database API is T-302). Every read and write is limited
 * to `candidateScope` and to candidates that are not archived; anything else is 404.
 */
@Injectable()
export class CandidatesService {
  private readonly logger = new Logger(CandidatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
  ) {}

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
    await this.findInScope(caller, id);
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
        const [locked] = await tx.$queryRaw<{ resumeKey: string | null }[]>`
          SELECT "resumeKey" FROM "candidates"
          WHERE "id" = ${id} AND "archivedAt" IS NULL
          FOR UPDATE`;
        if (!locked) throw new NotFoundException(NOT_FOUND);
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
    return {
      stream: file.stream,
      fileName: resumeFileName,
      mimeType: resumeMimeType,
      sizeBytes: file.size,
    };
  }

  private async findInScope(caller: Caller, id: string) {
    const candidate = await this.prisma.candidate.findFirst({
      where: { AND: [{ id }, candidateScope(caller), { archivedAt: null }] },
      select: { resumeKey: true, resumeFileName: true, resumeMimeType: true },
    });
    if (!candidate) throw new NotFoundException(NOT_FOUND);
    return candidate;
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
