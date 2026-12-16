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
import {
  DOCUMENT_ONE_FILE,
  DOCUMENT_TOO_LARGE,
} from '../employees/document-upload.interceptor.js';

/**
 * `DocumentUploadInterceptor` for a client document (T-2346, D-22346): the one `file` part (PDF, JPG or PNG, at most
 * `EMPLOYEE_DOCUMENT_MAX_BYTES`) plus the two text fields of `CreateClientDocumentDto` (`kind`, `label`), and nothing else.
 */
@Injectable()
export class ClientDocumentUploadInterceptor extends FileInterceptor('file', {
  limits: {
    fileSize: EMPLOYEE_DOCUMENT_MAX_BYTES,
    files: 1,
    fields: 2,
    parts: 3,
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
