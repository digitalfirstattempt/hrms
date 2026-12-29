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
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { EMPLOYEE_DOCUMENT_MIME_TYPES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import {
  CreateVendorDocRequestDto,
  ListVendorDocRequestsQuery,
  VendorDocRequestCommentDto,
  VendorDocRequestHistoryQuery,
  VendorDocRequestOptionalCommentDto,
} from './dto/vendor-document-request.dto.js';
import {
  VendorDocRequestEventPage,
  VendorDocRequestPage,
  VendorDocRequestResponse,
} from './dto/vendor-document-request.response.js';
import { VendorDocumentRequestsService } from './vendor-document-requests.service.js';

/**
 * Staff side of a vendor's document requests (T-877, F-144, D-333 to D-335). Reads: Owner, Manager, Accounts; writes: Owner
 * and Manager. The vendor comes from the path and is checked against `vendorScope` (404 outside it).
 */
@Controller('vendors/:vendorId/document-requests')
@ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
export class VendorDocumentRequestsController {
  constructor(private readonly requests: VendorDocumentRequestsService) {}

  @Get()
  @RequirePermission('vendor_documents', 'view')
  @ApiOkResponse({ type: VendorDocRequestPage })
  list(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Query() query: ListVendorDocRequestsQuery,
  ): Promise<VendorDocRequestPage> {
    return this.requests.list(user, vendorId, query);
  }

  /** Declared before `:id/...`: the whole history, newest first. */
  @Get('history')
  @RequirePermission('vendor_documents', 'view')
  @ApiOkResponse({ type: VendorDocRequestEventPage })
  history(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Query() query: VendorDocRequestHistoryQuery,
  ): Promise<VendorDocRequestEventPage> {
    return this.requests.history(user, vendorId, query);
  }

  @Post()
  @RequirePermission('vendor_documents', 'create')
  @ApiCreatedResponse({ type: VendorDocRequestResponse })
  @ApiBadRequestResponse({ description: 'An OTHER request has no name.' })
  @ApiConflictResponse({
    description:
      'Already open for this kind, too many open, or review rejected.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Body() dto: CreateVendorDocRequestDto,
  ): Promise<VendorDocRequestResponse> {
    return this.requests.create(user, vendorId, dto);
  }

  @Post(':id/comment')
  @RequirePermission('vendor_documents', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDocRequestResponse })
  @ApiConflictResponse({ description: 'The request is closed.' })
  comment(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorDocRequestCommentDto,
  ): Promise<VendorDocRequestResponse> {
    return this.requests.comment(user, vendorId, id, dto.comment);
  }

  @Post(':id/request-correction')
  @RequirePermission('vendor_documents', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDocRequestResponse })
  @ApiConflictResponse({ description: 'No submitted file waits for review.' })
  requestCorrection(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorDocRequestCommentDto,
  ): Promise<VendorDocRequestResponse> {
    return this.requests.requestCorrection(user, vendorId, id, dto.comment);
  }

  @Post(':id/accept')
  @RequirePermission('vendor_documents', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDocRequestResponse })
  @ApiConflictResponse({ description: 'No submitted file waits for review.' })
  accept(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorDocRequestOptionalCommentDto,
  ): Promise<VendorDocRequestResponse> {
    return this.requests.accept(user, vendorId, id, dto.comment ?? null);
  }

  @Post(':id/cancel')
  @RequirePermission('vendor_documents', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDocRequestResponse })
  @ApiConflictResponse({ description: 'The request is already closed.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorDocRequestOptionalCommentDto,
  ): Promise<VendorDocRequestResponse> {
    return this.requests.cancel(user, vendorId, id, dto.comment ?? null);
  }

  @Get(':id/files/:fileId')
  @RequirePermission('vendor_documents', 'view')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  async file(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.requests.file(user, vendorId, id, fileId),
    );
  }
}
