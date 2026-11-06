import {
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
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { EMPLOYEE_DOCUMENT_MIME_TYPES } from '@fa/shared';
import { VendorMainOnly, VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { DocumentUploadInterceptor } from '../employees/document-upload.interceptor.js';
import { ListVendorDocRequestsQuery } from './dto/vendor-document-request.dto.js';
import {
  PortalDocRequestPage,
  PortalDocRequestResponse,
} from './dto/vendor-document-request.response.js';
import { VendorPortalDocumentRequestsService } from './vendor-portal-document-requests.service.js';

/**
 * The signed-in vendor's own document requests (T-877, D-333 to D-335). `@VendorPortal()` like the other portal
 * controllers: a staff session is 401 here, a vendor session is 401 on every staff route; no roles. The vendor id comes
 * from the session, never from the request.
 */
@Controller('vendor-portal/document-requests')
@VendorPortal()
@VendorMainOnly()
@ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
export class VendorPortalDocumentRequestsController {
  constructor(private readonly requests: VendorPortalDocumentRequestsService) {}

  @Get()
  @ApiOkResponse({ type: PortalDocRequestPage })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListVendorDocRequestsQuery,
  ): Promise<PortalDocRequestPage> {
    return this.requests.list(vendor, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: PortalDocRequestResponse })
  @ApiNotFoundResponse({ description: 'Request not found or not yours.' })
  get(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalDocRequestResponse> {
    return this.requests.get(vendor, id);
  }

  @Post(':id/file')
  @UseInterceptors(DocumentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description:
      'PDF, JPG or PNG, at most 2 MB. A corrected file is sent the same way.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: PortalDocRequestResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/JPG/PNG, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({ description: 'Request not found or not yours.' })
  @ApiConflictResponse({
    description:
      'Already with staff, closed, review rejected, or ten files held.',
  })
  upload(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<PortalDocRequestResponse> {
    return this.requests.upload(vendor, id, file);
  }

  @Get(':id/files/:fileId')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'No such request or file.' })
  async file(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(await this.requests.file(vendor, id, fileId));
  }
}
