import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { LOGO_MAX_BYTES } from '@fa/shared';

export const LOGO_TOO_LARGE = `The logo must be ${LOGO_MAX_BYTES / 1024} KB or smaller.`;
export const LOGO_ONE_FILE = 'Send one image in the "file" field.';

/**
 * Reads the `file` field of a multipart body into memory (D-023, D-690), like `ResumeUploadInterceptor`:
 * multer stops at `LOGO_MAX_BYTES`, anything but one `file` part is refused, and multer's English errors
 * become plain 400 sentences.
 */
@Injectable()
export class LogoUploadInterceptor extends FileInterceptor('file', {
  limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0, parts: 1 },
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
        throw new BadRequestException(LOGO_TOO_LARGE);
      }
      if (error instanceof BadRequestException) {
        throw new BadRequestException(LOGO_ONE_FILE);
      }
      throw error;
    }
  }
}
