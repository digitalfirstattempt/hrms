import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { AGREEMENT_MAX_BYTES } from '../vendors/agreement-file.js';
import { agreementUploadError } from '../vendors/agreement-upload.interceptor.js';

/**
 * `AgreementUploadInterceptor` for a renewal (T-908, D-364): the one `file` part plus the four text
 * fields of `RenewClientAgreementDto` (`expiresOn`, `effectiveOn`, `note`, `alsoMoveClientContractEnd`), and nothing else.
 */
@Injectable()
export class AgreementRenewalUploadInterceptor extends FileInterceptor('file', {
  limits: { fileSize: AGREEMENT_MAX_BYTES, files: 1, fields: 4, parts: 5 },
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
