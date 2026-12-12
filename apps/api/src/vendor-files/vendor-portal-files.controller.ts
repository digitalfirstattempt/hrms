import {
  Body,
  Controller,
  Get,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { EMPLOYEE_DOCUMENT_MIME_TYPES } from '@fa/shared';
import { VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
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
import { VENDOR_FILE_UPLOAD_BODY } from './vendor-files.controller.js';
import { VendorFileUploadInterceptor } from './vendor-file-upload.interceptor.js';
import { VendorFilesService } from './vendor-files.service.js';

/**
 * The signed-in vendor's own files (T-2461, D-22461). `@VendorPortal()`, no roles, and no `@VendorSeatAllowed()`: the
 * main login only, like the document requests. The vendor id comes from the session; the vendor cannot archive.
 */
@Controller('vendor-portal/files')
@VendorPortal()
@ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
@ApiForbiddenResponse({ description: 'Only the main vendor login.' })
export class VendorPortalFilesController {
  constructor(private readonly files: VendorFilesService) {}

  @Get()
  @ApiOkResponse({ type: VendorFilePage })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListVendorFilesQuery,
  ): Promise<VendorFilePage> {
    return this.files.portalList(vendor, query);
  }

  /** Declared before `:fileId/...`: every file the vendor has, from every source it can open. */
  @Get('all')
  @ApiOkResponse({ type: VendorAllDocumentsResponse })
  all(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListVendorFilesQuery,
  ): Promise<VendorAllDocumentsResponse> {
    return this.files.portalAllDocuments(vendor, query);
  }

  @Post()
  @UseInterceptors(VendorFileUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody(VENDOR_FILE_UPLOAD_BODY)
  @ApiCreatedResponse({ type: VendorFileResponse })
  @ApiBadRequestResponse({
    description:
      'No file, not a PDF, JPG or PNG, larger than 2 MB, or a bad kind, title, note or expiry day.',
  })
  upload(
    @CurrentVendor() vendor: VendorSession,
    @Body() dto: CreateVendorFileDto,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<VendorFileResponse> {
    return this.files.portalUpload(vendor, dto, file);
  }

  @Get(':fileId/download')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'Not found, archived, or not yours.' })
  async download(
    @CurrentVendor() vendor: VendorSession,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(await this.files.portalDownload(vendor, fileId));
  }
}
