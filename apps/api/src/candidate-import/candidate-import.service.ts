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
  Injectable,
  Logger,
} from '@nestjs/common';
import { SessionUser } from '../auth/dto/session-user.response.js';
import {
  CandidatesService,
  EMAIL_TAKEN,
} from '../candidates/candidates.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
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

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

export const IMPORT_NO_FILE = 'Choose a CSV or Excel file.';
export { IMPORT_BAD_MAPPING };
export const IMPORT_NEEDS_REQUIRED =
  'Choose a column for the full name and for the phone number.';
export const IMPORT_ROW_FAILED =
  'This row could not be saved. Try it again in a new file.';
export const IMPORT_NEEDS_CONSENT_SOURCE =
  'Choose how the consent in your file was given.';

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
    if (mapping.consent && !dto.consentSource) {
      throw new BadRequestException(IMPORT_NEEDS_CONSENT_SOURCE);
    }
    const validateOnly = dto.validateOnly === true;

    const rejected: CandidateImportRejected[] = [];
    let valid = 0;
    let imported = 0;
    let consentRecorded = 0;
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
            const saved = await this.candidates.create(caller, candidate, tx);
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
          });
          if (consent) consentRecorded += 1;
          imported += 1;
        }
        valid += 1;
        // Remembered only once the row is good, so a later repeat is blamed on a row that really is in.
        phoneRow.set(candidate.phone, row.line);
        if (candidate.email) emailRow.set(candidate.email, row.line);
      } catch (error) {
        if (error instanceof ConflictException) {
          const reason = error.message;
          reject(
            reason,
            reason === EMAIL_TAKEN ? 'EMAIL_TAKEN' : 'PHONE_TAKEN',
          );
          continue;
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
      rejected,
    };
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
