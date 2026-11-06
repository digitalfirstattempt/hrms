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
import { ListPortalVendorTicketsQuery } from './dto/list-vendor-tickets.query.js';
import { RaiseVendorTicketDto } from './dto/raise-vendor-ticket.dto.js';
import {
  PortalTicketPage,
  PortalTicketResponse,
} from './dto/vendor-ticket.response.js';
import { VendorPortalTicketsService } from './vendor-portal-tickets.service.js';

/**
 * The signed-in vendor's own support tickets (T-884, D-219 to D-221). `@VendorPortal()` as for the
 * other portal controllers: a staff session is 401 here and a vendor session is 401 on every staff
 * route; no roles. The vendor id comes from the session, never from the request.
 */
@Controller('vendor-portal/tickets')
@VendorPortal()
@VendorMainOnly()
@ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
export class VendorPortalTicketsController {
  constructor(private readonly tickets: VendorPortalTicketsService) {}

  @Get()
  @ApiOkResponse({ type: PortalTicketPage })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListPortalVendorTicketsQuery,
  ): Promise<PortalTicketPage> {
    return this.tickets.list(vendor, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: PortalTicketResponse })
  @ApiNotFoundResponse({ description: 'Ticket not found or not yours.' })
  get(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalTicketResponse> {
    return this.tickets.get(vendor, id);
  }

  @Post()
  @ApiCreatedResponse({ type: PortalTicketResponse })
  @ApiNotFoundResponse({ description: 'The candidate or payout is not yours.' })
  @ApiConflictResponse({ description: 'A ticket about it is already open.' })
  raise(
    @CurrentVendor() vendor: VendorSession,
    @Body() body: RaiseVendorTicketDto,
  ): Promise<PortalTicketResponse> {
    return this.tickets.raise(vendor, body);
  }

  @Post(':id/evidence')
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
  @ApiCreatedResponse({ type: PortalTicketResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/JPG/PNG, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({ description: 'Ticket not found or not yours.' })
  @ApiConflictResponse({ description: 'Closed, or already holds five files.' })
  upload(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<PortalTicketResponse> {
    return this.tickets.addEvidence(vendor, id, file);
  }

  @Get(':id/evidence/:evidenceId')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The evidence file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'No such ticket or file.' })
  async evidence(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.tickets.evidence(vendor, id, evidenceId),
    );
  }
}
