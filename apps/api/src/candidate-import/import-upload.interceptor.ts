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
 * of the import (`mapping`, `consentSource`) ride in the same body, at most three, so `fields` is 3 here. multer
 * stops at `CANDIDATE_IMPORT_MAX_BYTES`; its errors become plain 400 sentences.
 */
@Injectable()
export class CandidateImportInterceptor extends FileInterceptor('file', {
  limits: {
    fileSize: CANDIDATE_IMPORT_MAX_BYTES,
    files: 1,
    fields: 3,
    fieldSize: 16 * 1024,
    parts: 4,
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
