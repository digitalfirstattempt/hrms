import {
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
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import {
  EMPLOYEE_DOCUMENT_MIME_TYPES,
  EMPLOYEE_DOCUMENT_ROLES,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { PaginationQuery } from '../common/pagination.query.js';
import type { UploadedDocument } from './document-file.js';
import { DocumentUploadInterceptor } from './document-upload.interceptor.js';
import {
  EmployeeDocumentPage,
  EmployeeDocumentResponse,
} from './dto/employee-document.response.js';
import { EmployeeDocumentsService } from './employee-documents.service.js';

/**
 * Employee documents (T-408, F-050, F-052, D-056). Upload and archive are `EMPLOYEE_DOCUMENT_ROLES`
 * (Owner, Accounts) for any employee. List and download have no `@Roles`: the service lets those
 * roles read anyone's and everyone else only their own (403 for another person's, so a Manager,
 * Team Lead or Recruiter has no way in).
 */
@Controller('employees/:id/documents')
export class EmployeeDocumentsController {
  constructor(private readonly documents: EmployeeDocumentsService) {}

  @Get()
  @ApiOkResponse({ type: EmployeeDocumentPage })
  @ApiForbiddenResponse({
    description: 'Not your own documents, and not the Owner or Accounts.',
  })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<EmployeeDocumentPage> {
    return this.documents.list(user, id, query);
  }

  @Post()
  @Roles(...EMPLOYEE_DOCUMENT_ROLES)
  @UseInterceptors(DocumentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'PDF, JPG or PNG, at most 2 MB.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: EmployeeDocumentResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/JPG/PNG, or larger than 2 MB.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts.' })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  upload(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<EmployeeDocumentResponse> {
    return this.documents.upload(user, id, file);
  }

  @Get(':documentId')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The document, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiForbiddenResponse({
    description: 'Not your own documents, and not the Owner or Accounts.',
  })
  @ApiNotFoundResponse({
    description: 'No such person or document, or it was archived.',
  })
  async download(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ): Promise<StreamableFile> {
    const file = await this.documents.download(user, id, documentId);
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      length: file.sizeBytes,
      disposition: attachmentDisposition(file.fileName),
    });
  }

  @Post(':documentId/archive')
  @Roles(...EMPLOYEE_DOCUMENT_ROLES)
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The document is archived.' })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts.' })
  @ApiNotFoundResponse({
    description: 'No such person or document, or already archived.',
  })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ): Promise<void> {
    return this.documents.archive(user, id, documentId);
  }
}
