import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { MAX_VENDOR_AGREEMENT_BODY } from '@fa/shared';
import type { UploadedResume } from '../candidates/resume-file.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import { AGREEMENT_MIME_TYPES } from './agreement-file.js';
import { AgreementTermsUploadInterceptor } from './agreement-terms-upload.interceptor.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import {
  PublishVendorAgreementTermsDto,
  VendorAgreementTermsResponse,
  VendorAgreementTermsVersionPage,
} from './dto/vendor-agreement-terms.dto.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { VendorAgreementTermsService } from './vendor-agreement-terms.service.js';

/**
 * The vendor agreement wording (T-1652, D-1701). The Owner and Manager who add vendors read the version in force;
 * publishing a new version is `@Roles('BOSS')` and then the service requires a platform admin (403 before any query).
 */
@Controller('vendor-agreement-terms')
export class VendorAgreementTermsController {
  constructor(private readonly terms: VendorAgreementTermsService) {}

  @Get('current')
  @RequirePermission('vendor_agreement_terms', 'view')
  @ApiOkResponse({ type: VendorAgreementTermsResponse })
  current(): Promise<VendorAgreementTermsResponse> {
    return this.terms.current();
  }

  /** Every published version, newest first, with who published it and how many vendors accepted it (T-2106). Platform admin only. */
  @Get('versions')
  @Roles('BOSS')
  @ApiOkResponse({ type: VendorAgreementTermsVersionPage })
  @ApiForbiddenResponse({ description: 'Not a platform admin.' })
  versions(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<VendorAgreementTermsVersionPage> {
    return this.terms.versions(user, query);
  }

  /** The PDF of the version in force, as an attachment (T-2066, D-2202). */
  @Get('current/pdf')
  @RequirePermission('vendor_agreement_terms', 'view')
  @ApiProduces(...AGREEMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'The version in force has no PDF.' })
  async currentPdf(): Promise<StreamableFile> {
    return storedFileDownload(await this.terms.currentPdf());
  }

  /**
   * Publishes the next version: JSON with `body`, or multipart with `body` and an optional PDF in `file` (T-2066,
   * D-2202). Platform admin only.
   */
  @Post()
  @Roles('BOSS')
  @UseInterceptors(AgreementTermsUploadInterceptor)
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['body'],
      properties: {
        body: { type: 'string', maxLength: MAX_VENDOR_AGREEMENT_BODY },
        file: {
          type: 'string',
          format: 'binary',
          description:
            'The PDF of this version, at most 2 MB (multipart only).',
        },
      },
    },
  })
  @ApiCreatedResponse({ type: VendorAgreementTermsResponse })
  @ApiBadRequestResponse({
    description: 'No text, or a file that is empty, not a PDF or over 2 MB.',
  })
  @ApiForbiddenResponse({ description: 'Not a platform admin.' })
  publish(
    @CurrentUser() user: SessionUser,
    @Body() body: PublishVendorAgreementTermsDto,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<VendorAgreementTermsResponse> {
    return this.terms.publish(user, body, file);
  }
}
