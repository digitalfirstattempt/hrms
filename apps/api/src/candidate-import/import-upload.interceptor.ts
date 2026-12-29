import {
  CANDIDATE_IMPORT_MAX_BYTES,
  CANDIDATE_IMPORT_MAX_MB,
} from '@fa/shared';
import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';

export const IMPORT_TOO_LARGE = `The file must be ${CANDIDATE_IMPORT_MAX_MB} MB or smaller.`;
export const IMPORT_ONE_FILE = 'Send one file in the "file" field.';

/**
 * Reads the `file` field of a multipart body into memory (T-840, copy of `LeadImportInterceptor`). The text fields
 * of the import ride in the same body, at most `fields` of them. multer stops at `CANDIDATE_IMPORT_MAX_BYTES`; its
 * errors become plain 400 sentences.
 */
function importInterceptor(fields: number) {
  @Injectable()
  class ImportInterceptor extends FileInterceptor('file', {
    limits: {
      fileSize: CANDIDATE_IMPORT_MAX_BYTES,
      files: 1,
      fields,
      fieldSize: 16 * 1024,
      parts: fields + 1,
    },
    defParamCharset: 'utf8',
  }) {
    async intercept(
      context: ExecutionContext,
      next: CallHandler,
    ): Promise<Observable<unknown>> {
      try {
        return await super.intercept(context, next);
      } catch (error) {
        if (error instanceof PayloadTooLargeException) {
          throw new BadRequestException(IMPORT_TOO_LARGE);
        }
        if (error instanceof BadRequestException) {
          throw new BadRequestException(IMPORT_ONE_FILE);
        }
        throw error;
      }
    }
  }
  return ImportInterceptor;
}

/** `mapping`, `customMapping`, `consentSource`, `validateOnly`, `vendorId`, `vendorConsent`, `requirementId`: seven text fields. */
export class CandidateImportInterceptor extends importInterceptor(7) {}

/** `entity`, `mapping`, `customMapping`, `consentSource`, `validateOnly`, `updateExisting`: six text fields (T-870, T-2428). */
export class DataMigrationInterceptor extends importInterceptor(6) {}

/** The bank statement import (T-1023) has no text field besides the file. */
export class StatementImportInterceptor extends importInterceptor(1) {}

/** The attendance CSV import (T-1911) has no text field besides the file. */
export class AttendanceImportInterceptor extends importInterceptor(1) {}
