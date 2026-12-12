import { LEAD_IMPORT_MAX_BYTES } from '@fa/shared';
import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { isOneFileError } from '../common/upload-file-count-error.js';
import { LEAD_IMPORT_TOO_LARGE } from './lead-csv.js';

export const LEAD_IMPORT_ONE_FILE = 'Send one CSV file in the "file" field.';

/**
 * Reads the `file` field of a multipart body into memory (T-308, copy of the resume interceptor,
 * D-023). multer stops at `LEAD_IMPORT_MAX_BYTES`, so an oversized upload is refused before it is
 * buffered, and anything but one `file` part is refused. Its errors become plain 400 sentences.
 */
@Injectable()
export class LeadImportInterceptor extends FileInterceptor('file', {
  limits: {
    fileSize: LEAD_IMPORT_MAX_BYTES,
    files: 1,
    fields: 0,
    parts: 1,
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
        throw new BadRequestException(LEAD_IMPORT_TOO_LARGE);
      }
      if (isOneFileError(error)) {
        throw new BadRequestException(LEAD_IMPORT_ONE_FILE);
      }
      throw error;
    }
  }
}
