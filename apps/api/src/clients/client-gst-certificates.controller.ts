import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MIME_TYPES } from '@fa/shared';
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
import { PaginationQuery } from '../common/pagination.query.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { DocumentUploadInterceptor } from '../employees/document-upload.interceptor.js';
import { ClientGstCertificatesService } from './client-gst-certificates.service.js';
import {
  ClientGstCertificatePage,
  ClientGstCertificateResponse,
} from './dto/client-gst-certificate.response.js';

/**
 * A client's GST certificate files, versioned (T-1701, D-2131). Read: Owner, Manager, TL, Accounts,
 * like agreements. Write: Owner and Manager. The service applies the client scope.
 */
@Controller('clients/:clientId/gst-certificates')
export class ClientGstCertificatesController {
  constructor(private readonly certificates: ClientGstCertificatesService) {}

  @Get()
  @RequirePermission('client_documents', 'view')
  @ApiOkResponse({ type: ClientGstCertificatePage })
  @ApiNotFoundResponse({ description: 'Client not found or not yours.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientGstCertificatePage> {
    return this.certificates.list(user, clientId, query);
  }

  /** Adds a file as the next version; older versions stay. */
  @Post()
  @RequirePermission('client_documents', 'create')
  @UseInterceptors(DocumentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'A PDF, JPG or PNG, at most 2 MB. Becomes the next version.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: ClientGstCertificateResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF, JPG or PNG, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({
    description: 'Client not found, archived, or not yours.',
  })
  upload(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<ClientGstCertificateResponse> {
    return this.certificates.upload(user, clientId, file);
  }

  @Get(':version/file')
  @RequirePermission('client_documents', 'view')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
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
    @Param('version', ParseIntPipe) version: number,
  ): Promise<StreamableFile> {
    const file = await this.certificates.download(user, clientId, version);
    return storedFileDownload(file);
  }
}
