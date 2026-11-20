import type { ReadStream } from 'node:fs';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  isResumeMimeType,
  RESUME_MAX_BYTES,
  resumeType,
  storedFileName,
  type ResumeMimeType,
  type UploadedResume,
} from '../candidates/resume-file.js';
import { requirementScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RequirementJdFileResponse } from './dto/requirement.response.js';
import { JD_FILE_TOO_LARGE } from './jd-file-upload.interceptor.js';
import { NOT_FOUND } from './requirements.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NO_FILE = 'Choose the JD file to upload.';
const EMPTY_FILE = 'The JD file is empty.';
const WRONG_TYPE = 'The JD file must be a PDF, DOC or DOCX file.';
const NO_JD_FILE = 'This requirement has no JD file.';

export type JdFileDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: ResumeMimeType;
  sizeBytes: number;
};

type LockedRow = {
  jdFileKey: string | null;
  jdFileName: string | null;
  jdFileSizeBytes: number | null;
  status: Prisma.RequirementChangeUncheckedCreateInput['fromStatus'];
  openings: number;
  priority: Prisma.RequirementChangeUncheckedCreateInput['fromPriority'];
  feePaise: number | null;
  replacementDays: number | null;
};

/**
 * The live requirement under its row lock, or 404. Prisma can't express FOR UPDATE; two writes at once would otherwise
 * both read the same old key.
 */
async function lockRow(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedRow> {
  const [locked] = await tx.$queryRaw<LockedRow[]>`
    SELECT "jdFileKey", "jdFileName", "jdFileSizeBytes", "status", "openings", "priority", "feePaise", "replacementDays"
    FROM "requirements"
    WHERE "id" = ${id} AND "archivedAt" IS NULL
    FOR UPDATE`;
  if (!locked) throw new NotFoundException(NOT_FOUND);
  return locked;
}

/**
 * A change row for an added, replaced or removed JD file (T-2151b, D-22151b): the file names before and after (null =
 * none); every other pair is the same on both sides, as for any change that moved one field.
 */
async function logJdChange(
  tx: Prisma.TransactionClient,
  requirementId: string,
  before: LockedRow,
  toJdFileName: string | null,
  changedById: string,
) {
  await tx.requirementChange.create({
    data: {
      requirementId,
      fromStatus: before.status,
      toStatus: before.status,
      fromOpenings: before.openings,
      toOpenings: before.openings,
      fromPriority: before.priority,
      toPriority: before.priority,
      fromFeePaise: before.feePaise,
      toFeePaise: before.feePaise,
      fromReplacementDays: before.replacementDays,
      toReplacementDays: before.replacementDays,
      fromJdFileName: before.jdFileName,
      toJdFileName,
      changedById,
    },
  });
}

/**
 * A requirement's JD file (T-2151, Excel FLOW-012): one PDF, DOC or DOCX per requirement, an upload replaces it, kept in
 * the file storage every document uses and counted in the agency's storage (`LimitsService`, T-1572). The pattern of a
 * candidate's resume (`CandidatesService.storeResume`): the file is written first, the row is swapped under its row
 * lock with the plan's storage checked for the growth, a failed swap deletes the new file and a replaced file is
 * removed after the commit. Writes need the requirement in scope and live; reads follow the requirement's scope.
 */
@Injectable()
export class RequirementJdFileService {
  private readonly logger = new Logger(RequirementJdFileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  async upload(
    caller: Caller,
    id: string,
    file: UploadedResume | undefined,
  ): Promise<RequirementJdFileResponse> {
    await this.visible(caller, id, true);
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > RESUME_MAX_BYTES) {
      throw new BadRequestException(JD_FILE_TOO_LARGE);
    }
    const type = resumeType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);

    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    const jd = {
      jdFileKey: key,
      jdFileName: storedFileName(file.originalname, type.extension, 'jd'),
      jdFileMimeType: type.mimeType,
      jdFileSizeBytes: file.size,
      jdFileUploadedAt: new Date(),
    };
    let oldKey: string | null;
    try {
      oldKey = await this.prisma.$transaction(async (tx) => {
        const locked = await lockRow(tx, id);
        // Only the growth over the file this one replaces counts (T-1572, D-836).
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size - (locked.jdFileSizeBytes ?? 0),
        );
        await tx.requirement.update({ where: { id }, data: jd });
        await logJdChange(tx, id, locked, jd.jdFileName, caller.id);
        return locked.jdFileKey;
      });
    } catch (error) {
      await this.removeQuietly(key);
      throw error;
    }
    if (oldKey) await this.removeQuietly(oldKey);
    return {
      fileName: jd.jdFileName,
      mimeType: jd.jdFileMimeType,
      sizeBytes: jd.jdFileSizeBytes,
      uploadedAt: jd.jdFileUploadedAt.toISOString(),
    };
  }

  /**
   * Removes the JD file without a replacement (T-2151b, D-22151b): the same rule as an upload (`requirements.edit`, in
   * scope, not archived), 404 when there is no file. The row is cleared and a change row written under its lock; the
   * file is deleted after the commit, which frees its bytes from the agency's storage.
   */
  async remove(caller: Caller, id: string): Promise<void> {
    await this.visible(caller, id, true);
    const oldKey = await this.prisma.$transaction(async (tx) => {
      const locked = await lockRow(tx, id);
      if (!locked.jdFileKey) throw new NotFoundException(NO_JD_FILE);
      await tx.requirement.update({
        where: { id },
        data: {
          jdFileKey: null,
          jdFileName: null,
          jdFileMimeType: null,
          jdFileSizeBytes: null,
          jdFileUploadedAt: null,
        },
      });
      await logJdChange(tx, id, locked, null, caller.id);
      return locked.jdFileKey;
    });
    await this.removeQuietly(oldKey);
  }

  /** The JD file, opened for streaming (archived requirements too, so old links keep working). */
  async download(caller: Caller, id: string): Promise<JdFileDownload> {
    const row = await this.visible(caller, id, false);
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

  /** 404 unless the requirement is in scope (and, for writes, not archived). */
  private async visible(caller: Caller, id: string, forWrite: boolean) {
    const row = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id },
          requirementScope(caller),
          forWrite ? { archivedAt: null } : {},
        ],
      },
      select: { jdFileKey: true, jdFileName: true, jdFileMimeType: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete JD file ${key}: ${(error as Error).message}`,
      );
    }
  }
}
