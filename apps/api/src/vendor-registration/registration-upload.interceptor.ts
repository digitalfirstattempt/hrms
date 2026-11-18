import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  VENDOR_REGISTRATION_DOCUMENT_FIELDS,
} from '@fa/shared';
import type { Observable } from 'rxjs';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';

export const REGISTRATION_FORM_SHAPE =
  'Send the details in the "data" field and each document in its own field.';

/** Most documents one vendor type asks for (a staffing company's four). */
const MOST_FILES = 4;

/**
 * Reads a vendor registration form (T-2065, D-2142): the `data` text field and at most one file per
 * `VENDOR_REGISTRATION_DOCUMENT_FIELDS` name, each at most 2 MB, into memory. multer stops at the limits, so an
 * oversized or extra part is refused before it is buffered; its English errors become plain 400 sentences. Which files a
 * vendor type needs, and the file types, are checked after the link or page is known (`registration-documents.ts`).
 */
@Injectable()
export class RegistrationUploadInterceptor extends FileFieldsInterceptor(
  VENDOR_REGISTRATION_DOCUMENT_FIELDS.map((name) => ({ name, maxCount: 1 })),
  {
    limits: {
      fileSize: EMPLOYEE_DOCUMENT_MAX_BYTES,
      files: MOST_FILES,
      fields: 1,
      parts: MOST_FILES + 1,
      fieldSize: 64 * 1024,
    },
    defParamCharset: 'utf8',
  },
) {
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
      if (error instanceof BadRequestException) {
        throw new BadRequestException(REGISTRATION_FORM_SHAPE);
      }
      throw error;
    }
  }
}
