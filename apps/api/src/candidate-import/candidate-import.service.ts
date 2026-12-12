import { randomUUID } from 'node:crypto';
import {
  CANDIDATE_IMPORT_FIELD_KEYS,
  CANDIDATE_IMPORT_FIELDS,
  CANDIDATE_IMPORT_SAMPLE_ROWS,
  suggestImportMapping,
  type CandidateImportMapping,
} from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { SessionUser } from '../auth/dto/session-user.response.js';
import {
  CandidatesService,
  EMAIL_TAKEN,
  PHONE_TAKEN,
  fieldsFor,
} from '../candidates/candidates.service.js';
import { requirementScope } from '../common/data-scope.js';
import {
  CLIENT_ARCHIVED,
  NOT_APPROVED,
  NOT_OPEN,
  NO_REQUIREMENT,
  SubmissionsService,
} from '../submissions/submissions.service.js';
import { findVendorInScope } from '../vendors/vendor-access.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  convertCustomCells,
  convertRow,
  type ImportCells,
  type ImportRejectCode,
} from './candidate-import-row.js';
import {
  CandidateImportPreviewResponse,
  CandidateImportRejected,
  CandidateImportResponse,
} from './dto/candidate-import.response.js';
import { ImportCandidatesDto } from './dto/import-candidates.dto.js';
import { readImportFile, type ImportFile } from './import-file.js';
import {
  IMPORT_BAD_MAPPING,
  cellsOf,
  padded,
  parseImportMapping,
} from './import-mapping.js';
import { ImportFileError } from './import-file-error.js';

export type UploadedImport = {
  originalname: string;
  size: number;
  buffer: Buffer;
};

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

export const IMPORT_NO_FILE = 'Choose a CSV or Excel file.';
export { IMPORT_BAD_MAPPING };
export const IMPORT_NEEDS_REQUIRED =
  'Choose a column for the full name and for the phone number.';
export const IMPORT_ROW_FAILED =
  'This row could not be saved. Try it again in a new file.';
export const IMPORT_NEEDS_CONSENT_SOURCE =
  'Choose how the consent in your file was given.';
export const IMPORT_NEEDS_VENDOR_CONSENT =
  'Confirm the candidates agreed to be represented by this vendor.';

/**
 * Bulk candidate import (T-840, F-107, D-288 to D-290). Every row is a normal candidate create: the same DTO rules,
 * the same duplicate check and unique-index guard (`CandidatesService.create`, any scope, archived too) and the
 * caller as owner, so nothing here can add a record `POST /candidates` would refuse. Rows are independent: one bad
 * row never stops the others, and nothing is rolled back when a later row fails.
 */
@Injectable()
export class CandidateImportService {
  private readonly logger = new Logger(CandidateImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly candidates: CandidatesService,
    private readonly submissions: SubmissionsService,
  ) {}

  /** Reads the file and suggests which column fills which field. Writes nothing and keeps nothing. */
  preview(file: UploadedImport | undefined): CandidateImportPreviewResponse {
    const read = this.read(file);
    return {
      format: read.format,
      headers: read.headers,
      sample: read.rows
        .slice(0, CANDIDATE_IMPORT_SAMPLE_ROWS)
        .map((row) => padded(row.fields, read.headers.length)),
      rowCount: read.rows.length,
      suggestedMapping: suggestImportMapping(read.headers),
    };
  }

  async run(
    caller: Caller,
    file: UploadedImport | undefined,
    dto: ImportCandidatesDto,
  ): Promise<CandidateImportResponse> {
    const read = this.read(file);
    const mapping: CandidateImportMapping = parseImportMapping(
      dto.mapping,
      read.headers,
      CANDIDATE_IMPORT_FIELDS,
      IMPORT_NEEDS_REQUIRED,
    );
    const defs = dto.customMapping
      ? await this.prisma.customField.findMany({
          where: fieldsFor(caller.agencyId, caller.role),
          select: { id: true, label: true, type: true, options: true },
        })
      : [];
    const customMapping = dto.customMapping
      ? parseImportMapping(
          dto.customMapping,
          read.headers,
          defs.map((d) => ({ key: d.id, required: false })),
          IMPORT_BAD_MAPPING,
        )
      : {};
    const taken = new Set(Object.values(mapping));
    for (const header of Object.values(customMapping)) {
      if (taken.has(header)) {
        throw new BadRequestException(
          `The column "${header}" is chosen for more than one field.`,
        );
      }
    }
    const customIds = Object.keys(customMapping);
    if (mapping.consent && !dto.consentSource) {
      throw new BadRequestException(IMPORT_NEEDS_CONSENT_SOURCE);
    }
    const validateOnly = dto.validateOnly === true;
    const vendor = await this.checkVendor(caller, dto);
    const vendorId = vendor?.id;
    const requirementId = await this.checkRequirement(caller, dto);

    const rejected: CandidateImportRejected[] = [];
    let valid = 0;
    let imported = 0;
    let consentRecorded = 0;
    let submitted = 0;
    const phoneRow = new Map<string, number>();
    const emailRow = new Map<string, number>();

    for (const row of read.rows) {
      const cells: ImportCells = cellsOf(
        row.fields,
        mapping,
        read.headers,
        CANDIDATE_IMPORT_FIELD_KEYS,
      );
      const reject = (reason: string, code: ImportRejectCode) =>
        rejected.push({
          row: row.line,
          name: cells.name,
          phone: cells.phone,
          reason,
          code,
          cells: padded(row.fields, read.headers.length),
        });

      const converted = await convertRow(cells);
      if ('reason' in converted) {
        reject(converted.reason, converted.code);
        continue;
      }
      const { dto: candidate, consent } = converted;
      if (customIds.length > 0) {
        const custom = convertCustomCells(
          defs,
          cellsOf(row.fields, customMapping, read.headers, customIds),
        );
        if ('reason' in custom) {
          reject(custom.reason, 'INVALID');
          continue;
        }
        if (Object.keys(custom.values).length > 0)
          candidate.customFields = custom.values;
      }
      const phoneAt = phoneRow.get(candidate.phone);
      if (phoneAt !== undefined) {
        reject(
          `This phone number is already on row ${phoneAt} of this file.`,
          'DUPLICATE_IN_FILE',
        );
        continue;
      }
      const emailAt = candidate.email
        ? emailRow.get(candidate.email)
        : undefined;
      if (emailAt !== undefined) {
        reject(
          `This email is already on row ${emailAt} of this file.`,
          'DUPLICATE_IN_FILE',
        );
        continue;
      }
      const progress: { step: 'candidate' | 'submission' } = {
        step: 'candidate',
      };
      try {
        if (validateOnly) {
          await this.candidates.assertUnique(
            caller.agencyId,
            candidate.phone,
            candidate.email,
          );
        } else {
          // One transaction per row: the candidate and its consent record land together or not at all.
          await this.prisma.$transaction(async (tx) => {
            const saved = await this.candidates.create(
              caller,
              candidate,
              tx,
              vendorId
                ? {
                    vendorId,
                    vendorConsentAt: new Date(),
                    submittedByVendorUserId: null,
                    vendorRecruiterId: vendor?.recruiterId ?? null,
                  }
                : undefined,
            );
            if (consent && dto.consentSource) {
              await tx.candidateConsentEvent.create({
                data: {
                  candidateId: saved.id,
                  purpose: 'PROCESSING',
                  status: 'GRANTED',
                  source: dto.consentSource,
                  note: 'Recorded by bulk import.',
                  recordedById: caller.id,
                },
              });
            }
            if (requirementId) {
              progress.step = 'submission';
              await this.submissions.create(
                caller,
                { candidateId: saved.id, requirementId },
                tx,
                'Added by bulk import.',
                false,
                true,
              );
            }
          });
          if (consent) consentRecorded += 1;
          if (requirementId) submitted += 1;
          imported += 1;
        }
        valid += 1;
        // Remembered only once the row is good, so a later repeat is blamed on a row that really is in.
        phoneRow.set(candidate.phone, row.line);
        if (candidate.email) emailRow.set(candidate.email, row.line);
      } catch (error) {
        // The whole row rolled back with the candidate: say why the requirement refused it.
        if (progress.step === 'submission' && error instanceof HttpException) {
          reject(error.message, 'NOT_SUBMITTED');
          continue;
        }
        // A 400 from the candidate create (a date of birth in the future, say) says what to fix: keep its sentence.
        if (error instanceof BadRequestException) {
          reject(error.message, 'INVALID');
          continue;
        }
        if (error instanceof ConflictException) {
          const reason = error.message;
          // Only the two duplicate sentences name a duplicate; any other 409 is a generic row failure.
          if (reason === EMAIL_TAKEN) {
            reject(reason, 'EMAIL_TAKEN');
            continue;
          }
          if (reason === PHONE_TAKEN) {
            reject(reason, 'PHONE_TAKEN');
            continue;
          }
        }
        // Rows before this one are saved: report this row and go on, never a 500 with no report.
        this.logger.error(
          `Import row ${row.line} failed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
        reject(IMPORT_ROW_FAILED, 'FAILED');
      }
    }
    return {
      validateOnly,
      runId: randomUUID(),
      total: read.rows.length,
      imported,
      valid,
      consentRecorded,
      submitted,
      rejected,
    };
  }

  /**
   * The vendor to set on every row, or undefined, with the recruiter it is mapped to now (T-1917, D-2010). Owner and
   * Manager only (the vendor scope), and the candidates' consent must be confirmed.
   */
  private async checkVendor(
    caller: Caller,
    dto: ImportCandidatesDto,
  ): Promise<{ id: string; recruiterId: string | null } | undefined> {
    if (!dto.vendorId) return undefined;
    if (dto.vendorConsent !== true) {
      throw new BadRequestException(IMPORT_NEEDS_VENDOR_CONSENT);
    }
    const vendor = await findVendorInScope(
      this.prisma,
      caller,
      dto.vendorId,
      { id: true, recruiterId: true },
      true,
    );
    return vendor;
  }

  /** The requirement to put every row forward for, or undefined. It must be open, approved and one the caller works on. */
  private async checkRequirement(
    caller: Caller,
    dto: ImportCandidatesDto,
  ): Promise<string | undefined> {
    if (!dto.requirementId) return undefined;
    const requirement = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id: dto.requirementId },
          requirementScope(caller),
          { archivedAt: null },
        ],
      },
      select: {
        id: true,
        status: true,
        approvalStatus: true,
        client: { select: { archivedAt: true } },
      },
    });
    if (!requirement) throw new BadRequestException(NO_REQUIREMENT);
    if (requirement.client.archivedAt) {
      throw new BadRequestException(CLIENT_ARCHIVED);
    }
    if (requirement.status !== 'OPEN') throw new BadRequestException(NOT_OPEN);
    if (requirement.approvalStatus !== 'APPROVED') {
      throw new BadRequestException(NOT_APPROVED);
    }
    return requirement.id;
  }

  private read(file: UploadedImport | undefined): ImportFile {
    if (!file) throw new BadRequestException(IMPORT_NO_FILE);
    try {
      return readImportFile(file.buffer);
    } catch (error) {
      if (error instanceof ImportFileError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
