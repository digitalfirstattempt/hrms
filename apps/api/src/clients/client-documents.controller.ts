import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  CLIENT_DOCUMENT_KINDS,
  CLIENT_DOCUMENT_LABEL_MAX,
  EMPLOYEE_DOCUMENT_MIME_TYPES,
} from '@fa/shared';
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
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { ClientDocumentUploadInterceptor } from './client-document-upload.interceptor.js';
import { ClientDocumentsService } from './client-documents.service.js';
import {
  CreateClientDocumentDto,
  ListClientDocumentsQuery,
} from './dto/client-document.dto.js';
import {
  ClientDocumentPage,
  ClientDocumentResponse,
} from './dto/client-document.response.js';

/**
 * A client's own papers: PAN, incorporation, address proof, other (T-2346, D-22346). Read: Owner, Manager, TL,
 * Accounts, like agreements. Write: Owner and Manager. The service applies the client scope.
 */
@Controller('clients/:clientId/documents')
export class ClientDocumentsController {
  constructor(private readonly documents: ClientDocumentsService) {}

  @Get()
  @RequirePermission('client_documents', 'view')
  @ApiOkResponse({ type: ClientDocumentPage })
  @ApiForbiddenResponse({
    description: 'Archived documents asked for by a TL or Accounts.',
  })
  @ApiNotFoundResponse({ description: 'Client not found or not yours.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ListClientDocumentsQuery,
  ): Promise<ClientDocumentPage> {
    return this.documents.list(user, clientId, query);
  }

  @Post()
  @RequirePermission('client_documents', 'create')
  @UseInterceptors(ClientDocumentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'A PDF, JPG or PNG, at most 2 MB, with its kind and name.',
    schema: {
      type: 'object',
      required: ['file', 'kind', 'label'],
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: { type: 'string', enum: [...CLIENT_DOCUMENT_KINDS] },
        label: { type: 'string', maxLength: CLIENT_DOCUMENT_LABEL_MAX },
      },
    },
  })
  @ApiCreatedResponse({ type: ClientDocumentResponse })
  @ApiBadRequestResponse({
    description:
      'No file, not a PDF, JPG or PNG, larger than 2 MB, or no kind or name.',
  })
  @ApiNotFoundResponse({
    description: 'Client not found, archived, or not yours.',
  })
  upload(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() dto: CreateClientDocumentDto,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<ClientDocumentResponse> {
    return this.documents.upload(user, clientId, dto, file);
  }

  @Get(':id/file')
  @RequirePermission('client_documents', 'view')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The document file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  async download(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const file = await this.documents.download(user, clientId, id);
    return storedFileDownload(file);
  }

  /** Archives a document (never deletes). */
  @Post(':id/archive')
  @RequirePermission('client_documents', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientDocumentResponse })
  @ApiNotFoundResponse({
    description: 'Not found, already archived, or not yours.',
  })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientDocumentResponse> {
    return this.documents.archive(user, clientId, id);
  }
}
