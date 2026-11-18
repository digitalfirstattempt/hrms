import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_VENDOR_AGREEMENT_BODY } from '@fa/shared';
import type { Observable } from 'rxjs';
import { AGREEMENT_MAX_BYTES } from './agreement-file.js';
import { agreementUploadError } from './agreement-upload.interceptor.js';

/**
 * Reads a vendor agreement version sent as multipart (T-2066, D-2202): the `body` text field and an optional PDF in
 * `file`, at most `AGREEMENT_MAX_BYTES`, into memory. multer stops at the limits, so an oversized or extra part is
 * refused before it is buffered. A JSON body (text only) passes through untouched.
 */
@Injectable()
export class AgreementTermsUploadInterceptor extends FileInterceptor('file', {
  limits: {
    fileSize: AGREEMENT_MAX_BYTES,
    files: 1,
    fields: 1,
    parts: 2,
    // UTF-8: up to four bytes a character.
    fieldSize: MAX_VENDOR_AGREEMENT_BODY * 4,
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
      return agreementUploadError(error);
    }
  }
}
