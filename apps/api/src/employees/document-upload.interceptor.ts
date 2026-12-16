import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { EMPLOYEE_DOCUMENT_MAX_BYTES } from '@fa/shared';
import type { Observable } from 'rxjs';
import { isOneFileError } from '../common/upload-file-count-error.js';

export const DOCUMENT_TOO_LARGE = 'The document must be 2 MB or smaller.';
export const DOCUMENT_ONE_FILE = 'Send one document in the "file" field.';

/**
 * Reads the `file` field of a multipart body into memory (D-023, D-056). multer stops reading
 * at `EMPLOYEE_DOCUMENT_MAX_BYTES`, so an oversized upload is refused before it is buffered, and
 * anything but one `file` part is refused. Its English errors become plain 400 sentences.
 * Guards run first, so only a signed-in caller with the right role gets this far.
 */
@Injectable()
export class DocumentUploadInterceptor extends FileInterceptor('file', {
  limits: {
    fileSize: EMPLOYEE_DOCUMENT_MAX_BYTES,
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
        throw new BadRequestException(DOCUMENT_TOO_LARGE);
      }
      if (isOneFileError(error)) {
        throw new BadRequestException(DOCUMENT_ONE_FILE);
      }
      throw error;
    }
  }
}
