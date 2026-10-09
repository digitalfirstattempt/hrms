import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { RESUME_MAX_BYTES } from './resume-file.js';

export const RESUME_TOO_LARGE = 'The resume must be 2 MB or smaller.';
export const RESUME_ONE_FILE = 'Send one resume file in the "file" field.';

/**
 * Reads the `file` field of a multipart body into memory (D-023). multer stops reading at
 * `RESUME_MAX_BYTES`, so an oversized upload is refused before it is buffered, and anything
 * but one `file` part is refused. Its English errors become plain 400 sentences.
 * Guards run first, so only a signed-in caller with the right role gets this far.
 */
@Injectable()
export class ResumeUploadInterceptor extends FileInterceptor('file', {
  limits: { fileSize: RESUME_MAX_BYTES, files: 1, fields: 0, parts: 1 },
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
        throw new BadRequestException(RESUME_TOO_LARGE);
      }
      if (error instanceof BadRequestException) {
        throw new BadRequestException(RESUME_ONE_FILE);
      }
      throw error;
    }
  }
}
