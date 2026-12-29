import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import type { UploadedResume } from '../candidates/resume-file.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { AgreementRenewalUploadInterceptor } from './agreement-renewal-upload.interceptor.js';
import { ClientAgreementRenewalsService } from './client-agreement-renewals.service.js';
import {
  ListAgreementRenewalsQuery,
  MarkAgreementRenewalDto,
  RenewClientAgreementDto,
} from './dto/agreement-renewal.dto.js';
import {
  AgreementRenewalChangePage,
  AgreementRenewalPage,
} from './dto/agreement-renewal.response.js';
import { ClientAgreementResponse } from './dto/client-agreement.response.js';

/** The renewal worklist across the caller's clients (T-908, D-364). Read: Owner, Manager, TL, Accounts. */
@Controller('agreement-renewals')
export class AgreementRenewalsController {
  constructor(private readonly renewals: ClientAgreementRenewalsService) {}

  @Get()
  @RequirePermission('client_agreements', 'view')
  @ApiOkResponse({ type: AgreementRenewalPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAgreementRenewalsQuery,
  ): Promise<AgreementRenewalPage> {
    return this.renewals.list(user, query);
  }
}

/** Renew an agreement, decide it will not renew, read the trail. Write: Owner and Manager. */
@Controller('clients/:clientId/agreements/:id')
export class ClientAgreementRenewalsController {
  constructor(private readonly renewals: ClientAgreementRenewalsService) {}

  /** Adds the PDF as the next version and sets the new dates in one step. */
  @Post('renew')
  @RequirePermission('client_agreements', 'edit')
  @UseInterceptors(AgreementRenewalUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'expiresOn'],
      properties: {
        file: { type: 'string', format: 'binary' },
        expiresOn: { type: 'string', format: 'date' },
        effectiveOn: { type: 'string', format: 'date' },
        note: { type: 'string' },
        alsoMoveClientContractEnd: { type: 'boolean' },
      },
    },
  })
  @ApiCreatedResponse({ type: ClientAgreementResponse })
  @ApiBadRequestResponse({
    description:
      'No file, not a PDF, over 2 MB, or the new dates do not fit (also a client contract end before its start).',
  })
  @ApiConflictResponse({ description: 'The agreement is terminated.' })
  @ApiNotFoundResponse({
    description: 'Agreement not found, archived, or not yours.',
  })
  renew(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedResume | undefined,
    @Body() body: RenewClientAgreementDto,
  ): Promise<ClientAgreementResponse> {
    return this.renewals.renew(user, clientId, id, file, body);
  }

  @Post('renewal-status')
  @RequirePermission('client_agreements', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientAgreementResponse })
  @ApiConflictResponse({
    description: 'Already so, terminated, or lapsed before the expiry date.',
  })
  @ApiNotFoundResponse({
    description: 'Agreement not found, archived, or not yours.',
  })
  mark(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MarkAgreementRenewalDto,
  ): Promise<ClientAgreementResponse> {
    return this.renewals.mark(user, clientId, id, body);
  }

  @Get('renewal-changes')
  @RequirePermission('client_agreements', 'view')
  @ApiOkResponse({ type: AgreementRenewalChangePage })
  @ApiNotFoundResponse({ description: 'Agreement not found or not yours.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<AgreementRenewalChangePage> {
    return this.renewals.changes(user, clientId, id, query);
  }
}
