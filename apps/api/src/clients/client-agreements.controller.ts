import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import type { UploadedResume } from '../candidates/resume-file.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import { AGREEMENT_MIME_TYPES } from '../vendors/agreement-file.js';
import { AgreementUploadInterceptor } from '../vendors/agreement-upload.interceptor.js';
import { ClientAgreementsService } from './client-agreements.service.js';
import {
  ClientAgreementPage,
  ClientAgreementResponse,
  ClientAgreementVersionPage,
  ClientAgreementVersionResponse,
} from './dto/client-agreement.response.js';
import { CreateClientAgreementDto } from './dto/create-client-agreement.dto.js';
import { ListClientAgreementsQuery } from './dto/list-client-agreements.query.js';
import { UpdateClientAgreementDto } from './dto/update-client-agreement.dto.js';

/**
 * A client's agreements and their versioned files (T-832, F-099, D-225 to D-227). Read: Owner,
 * Manager, TL, Accounts. Write: Owner and Manager. The service applies the data scope.
 */
@Controller('clients/:clientId/agreements')
export class ClientAgreementsController {
  constructor(private readonly agreements: ClientAgreementsService) {}

  @Get()
  @RequirePermission('client_agreements', 'view')
  @ApiOkResponse({ type: ClientAgreementPage })
  @ApiNotFoundResponse({ description: 'Client not found or not yours.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ListClientAgreementsQuery,
  ): Promise<ClientAgreementPage> {
    return this.agreements.list(user, clientId, query);
  }

  @Post()
  @RequirePermission('client_agreements', 'create')
  @ApiCreatedResponse({ type: ClientAgreementResponse })
  @ApiBadRequestResponse({
    description: 'Invalid body or expiry before effective date.',
  })
  @ApiNotFoundResponse({
    description: 'Client not found, archived, or not yours.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: CreateClientAgreementDto,
  ): Promise<ClientAgreementResponse> {
    return this.agreements.create(user, clientId, body);
  }

  @Patch(':id')
  @RequirePermission('client_agreements', 'edit')
  @ApiOkResponse({ type: ClientAgreementResponse })
  @ApiBadRequestResponse({
    description: 'Invalid body or expiry before effective date.',
  })
  @ApiNotFoundResponse({
    description: 'Agreement not found, archived, or not yours.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateClientAgreementDto,
  ): Promise<ClientAgreementResponse> {
    return this.agreements.update(user, clientId, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('client_agreements', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientAgreementResponse })
  @ApiNotFoundResponse({
    description: 'Agreement not found, archived, or not yours.',
  })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientAgreementResponse> {
    return this.agreements.archive(user, clientId, id);
  }

  @Get(':id/versions')
  @RequirePermission('client_agreements', 'view')
  @ApiOkResponse({ type: ClientAgreementVersionPage })
  @ApiNotFoundResponse({ description: 'Agreement not found or not yours.' })
  versions(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientAgreementVersionPage> {
    return this.agreements.versions(user, clientId, id, query);
  }

  /** Adds a file as the next version; older versions stay. */
  @Post(':id/versions')
  @RequirePermission('client_agreements', 'edit')
  @UseInterceptors(AgreementUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'A PDF, at most 2 MB. Becomes the next version.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: ClientAgreementVersionResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({
    description: 'Agreement not found, archived, or not yours.',
  })
  upload(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<ClientAgreementVersionResponse> {
    return this.agreements.upload(user, clientId, id, file);
  }

  @Get(':id/versions/:version/file')
  @RequirePermission('client_agreements', 'view')
  @ApiProduces(...AGREEMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The version file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'Not found, not yours, or no such version.',
  })
  async download(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
  ): Promise<StreamableFile> {
    const file = await this.agreements.download(user, clientId, id, version);
    return storedFileDownload(file);
  }
}
