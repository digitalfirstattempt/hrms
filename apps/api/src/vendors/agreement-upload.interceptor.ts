import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { AGREEMENT_MAX_BYTES } from './agreement-file.js';

export const AGREEMENT_TOO_LARGE = 'The agreement must be 2 MB or smaller.';
export const AGREEMENT_ONE_FILE =
  'Send one agreement file in the "file" field.';

/**
 * Reads the `file` field of a multipart body into memory (D-023, D-050), like
 * `ResumeUploadInterceptor`: multer stops at `AGREEMENT_MAX_BYTES`, anything but one `file` part
 * is refused, and multer's English errors become plain 400 sentences.
 */
@Injectable()
export class AgreementUploadInterceptor extends FileInterceptor('file', {
  limits: { fileSize: AGREEMENT_MAX_BYTES, files: 1, fields: 0, parts: 1 },
  defParamCharset: 'utf8',
}) {
  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    try {
      return await super.intercept(context, next);
    } catch (error) {
      return agreementUploadError(error);
    }
  }
}

/** Multer's errors as the plain 400 sentences above; any other error passes on. */
export function agreementUploadError(error: unknown): never {
  if (error instanceof PayloadTooLargeException) {
    throw new BadRequestException(AGREEMENT_TOO_LARGE);
  }
  if (error instanceof BadRequestException) {
    throw new BadRequestException(AGREEMENT_ONE_FILE);
  }
  throw error;
}
