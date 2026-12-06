import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { RESUME_MAX_BYTES } from '../candidates/resume-file.js';
import { RESUME_TOO_LARGE } from '../candidates/resume-upload.interceptor.js';

export const APPLY_ONE_RESUME =
  'Send at most one resume, in the "resume" field.';

/**
 * Reads an optional `resume` file of a multipart apply form into memory (T-1712), with the form's text fields beside
 * it for the DTO. multer stops at `RESUME_MAX_BYTES`, so an oversized file is refused before it is buffered. A JSON
 * body passes through untouched. Its English errors become plain 400 sentences.
 */
@Injectable()
export class ApplyResumeInterceptor extends FileInterceptor('resume', {
  limits: { fileSize: RESUME_MAX_BYTES, files: 1, fields: 20, parts: 21 },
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
        throw new BadRequestException(APPLY_ONE_RESUME);
      }
      throw error;
    }
  }
}
