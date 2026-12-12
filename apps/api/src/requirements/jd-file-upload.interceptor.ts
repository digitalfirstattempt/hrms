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
import { RESUME_MAX_BYTES } from '../candidates/resume-file.js';

export const JD_FILE_TOO_LARGE = 'The JD file must be 2 MB or smaller.';
export const JD_FILE_ONE_FILE = 'Send one JD file in the "file" field.';

/**
 * Reads the `file` field of a multipart JD upload into memory (T-2151), with the resume's limits (D-023): a JD is the
 * same kind of document (PDF, DOC, DOCX, 2 MB). multer stops reading at the limit, so an oversized upload is refused
 * before it is buffered; its English errors become plain 400 sentences about the JD.
 */
@Injectable()
export class JdFileUploadInterceptor extends FileInterceptor('file', {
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
        throw new BadRequestException(JD_FILE_TOO_LARGE);
      }
      if (isOneFileError(error)) {
        throw new BadRequestException(JD_FILE_ONE_FILE);
      }
      throw error;
    }
  }
}
