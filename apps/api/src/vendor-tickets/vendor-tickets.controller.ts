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
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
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
import type { UploadedDocument } from '../employees/document-file.js';
import { DocumentUploadInterceptor } from '../employees/document-upload.interceptor.js';
import { ListVendorTicketsQuery } from './dto/list-vendor-tickets.query.js';
import {
  ResolveVendorTicketDto,
  ReviewVendorTicketDto,
} from './dto/vendor-ticket-step.dto.js';
import {
  VendorTicketPage,
  VendorTicketResponse,
} from './dto/vendor-ticket.response.js';
import { VendorTicketsService } from './vendor-tickets.service.js';

/**
 * Vendor support tickets, staff side (T-884, F-151, D-219 to D-221). `VENDOR_TICKET_ROLES` (Owner,
 * Manager for their vendors, Accounts for payout tickets) read, take into review, add evidence and
 * decide; `vendorTicketScope` narrows what each sees. A ticket outside it is 404.
 */
@Controller('vendor-tickets')
export class VendorTicketsController {
  constructor(private readonly tickets: VendorTicketsService) {}

  @Get()
  @RequirePermission('vendor_tickets', 'view')
  @ApiOkResponse({ type: VendorTicketPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorTicketsQuery,
  ): Promise<VendorTicketPage> {
    return this.tickets.list(user, query);
  }

  @Get(':id')
  @RequirePermission('vendor_tickets', 'view')
  @ApiOkResponse({ type: VendorTicketResponse })
  @ApiNotFoundResponse({ description: 'Ticket not found or not yours.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorTicketResponse> {
    return this.tickets.get(user, id);
  }

  @Post(':id/review')
  @RequirePermission('vendor_tickets', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorTicketResponse })
  @ApiNotFoundResponse({ description: 'Ticket not found or not yours.' })
  @ApiConflictResponse({ description: 'Not open any more.' })
  review(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewVendorTicketDto,
  ): Promise<VendorTicketResponse> {
    return this.tickets.review(user, id, body);
  }

  @Post(':id/resolve')
  @RequirePermission('vendor_tickets', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorTicketResponse })
  @ApiNotFoundResponse({ description: 'Ticket not found or not yours.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  resolve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResolveVendorTicketDto,
  ): Promise<VendorTicketResponse> {
    return this.tickets.resolve(user, id, body);
  }

  @Post(':id/evidence')
  @RequirePermission('vendor_tickets', 'edit')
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
  @ApiCreatedResponse({ type: VendorTicketResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/JPG/PNG, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({ description: 'Ticket not found or not yours.' })
  @ApiConflictResponse({ description: 'Closed, or already holds five files.' })
  upload(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<VendorTicketResponse> {
    return this.tickets.addEvidence(user, id, file);
  }

  @Get(':id/evidence/:evidenceId')
  @RequirePermission('vendor_tickets', 'view')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The evidence file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'No such ticket or file.' })
  async evidence(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.tickets.evidence(user, id, evidenceId),
    );
  }
}
