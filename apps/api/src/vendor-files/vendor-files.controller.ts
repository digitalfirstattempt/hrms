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
  EMPLOYEE_DOCUMENT_MIME_TYPES,
  VENDOR_DOC_REQUEST_KINDS,
  VENDOR_DOC_REQUEST_READ_ROLES,
  VENDOR_DOC_REQUEST_WRITE_ROLES,
  VENDOR_FILE_NOTE_MAX,
  VENDOR_FILE_TITLE_MAX,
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
import { Roles } from '../auth/roles.decorator.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import type { UploadedDocument } from '../employees/document-file.js';
import {
  CreateVendorFileDto,
  ListVendorFilesQuery,
} from './dto/vendor-file.dto.js';
import {
  VendorAllDocumentsResponse,
  VendorFilePage,
  VendorFileResponse,
} from './dto/vendor-file.response.js';
import { VendorFileUploadInterceptor } from './vendor-file-upload.interceptor.js';
import { VendorFilesService } from './vendor-files.service.js';

/** The multipart body of a vendor file upload, staff and portal alike. */
export const VENDOR_FILE_UPLOAD_BODY = {
  description:
    'A PDF, JPG or PNG, at most 2 MB, with its kind, title and optional note and expiry day.',
  schema: {
    type: 'object' as const,
    required: ['file', 'kind', 'title'],
    properties: {
      file: { type: 'string' as const, format: 'binary' },
      kind: { type: 'string' as const, enum: [...VENDOR_DOC_REQUEST_KINDS] },
      title: { type: 'string' as const, maxLength: VENDOR_FILE_TITLE_MAX },
      note: { type: 'string' as const, maxLength: VENDOR_FILE_NOTE_MAX },
      expiresOn: { type: 'string' as const, format: 'date' },
    },
  },
};

/**
 * Files kept on a vendor (T-2461, D-22461). Read: Owner, Manager, Accounts; write: Owner and Manager, the document
 * requests' roles. The vendor comes from the path and is checked against `vendorScope` (404 outside it).
 */
@Controller('vendors/:vendorId/files')
@ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
export class VendorFilesController {
  constructor(private readonly files: VendorFilesService) {}

  @Get()
  @Roles(...VENDOR_DOC_REQUEST_READ_ROLES)
  @ApiOkResponse({ type: VendorFilePage })
  @ApiForbiddenResponse({
    description: 'Archived files asked for by Accounts.',
  })
  list(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Query() query: ListVendorFilesQuery,
  ): Promise<VendorFilePage> {
    return this.files.list(user, vendorId, query);
  }

  @Post()
  @Roles(...VENDOR_DOC_REQUEST_WRITE_ROLES)
  @UseInterceptors(VendorFileUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody(VENDOR_FILE_UPLOAD_BODY)
  @ApiCreatedResponse({ type: VendorFileResponse })
  @ApiBadRequestResponse({
    description:
      'No file, not a PDF, JPG or PNG, larger than 2 MB, or a bad kind, title, note or expiry day.',
  })
  upload(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Body() dto: CreateVendorFileDto,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<VendorFileResponse> {
    return this.files.upload(user, vendorId, dto, file);
  }

  @Get(':fileId/download')
  @Roles(...VENDOR_DOC_REQUEST_READ_ROLES)
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  async download(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.files.download(user, vendorId, fileId),
    );
  }

  /** Archives a file (never deletes). */
  @Post(':fileId/archive')
  @Roles(...VENDOR_DOC_REQUEST_WRITE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: VendorFileResponse })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ): Promise<VendorFileResponse> {
    return this.files.archive(user, vendorId, fileId);
  }
}

/** Every file a vendor has, from every source (D-22461). Same read roles as the files. */
@Controller('vendors/:vendorId/documents')
@ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
export class VendorAllDocumentsController {
  constructor(private readonly files: VendorFilesService) {}

  @Get('all')
  @Roles(...VENDOR_DOC_REQUEST_READ_ROLES)
  @ApiOkResponse({ type: VendorAllDocumentsResponse })
  @ApiForbiddenResponse({
    description: 'Archived files asked for by Accounts.',
  })
  all(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Query() query: ListVendorFilesQuery,
  ): Promise<VendorAllDocumentsResponse> {
    return this.files.allDocuments(user, vendorId, query);
  }
}
